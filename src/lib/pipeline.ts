import { MODEL_LIMITS, REFERENCES_PER_GENERATION, type EngineId, type VoiceEngine } from "./catalog";
import { costOfSteps, type Estimate } from "./costs";
import { stripCues, type Language } from "./duration";
import type { JobInput, JobKind, JobOutput, Subject, Submitted } from "./jobs";
import { chooseStill, type StillCheck } from "./likeness";
import { DEFAULT_LIPSYNC_MOTION } from "./prompts";

/**
 * How a take is shot, step by step, and how a batch of takes runs: one after another,
 * so a week of posts can be queued in the evening and left to run. Plain async code
 * with the API injected, tested with a fake one (pipeline.test.ts).
 *
 * Policy:
 * - A take that fails doesn't stop the batch: the next one runs, the failure stays on
 *   its card with the reason.
 * - Except when every next take would fail the same way and cost a request each: no
 *   key, a refused key, an empty balance, no face reference to check stills against.
 *   Then the batch stops and says why.
 * - A still that isn't the twin is never filmed: stills with several faces, no face or
 *   a face under the twin's line are excluded, and if none is left the take is *held*
 *   before the paid video step, which is skipped.
 * - Talking takes made from a still (one take from a still, Studio) stop after the
 *   stills, at "your pick": the person sees each still's verdict and chooses the one to
 *   film, or drops the take, before the video is paid for. "Auto-film" skips the pause
 *   when a still passes.
 * - A spend cap is a budget for the week: the batch starts from what the week already
 *   spent (the ledger) and stops before a take that would go over it. A resume over the
 *   cap only polls what fal.ai already has: nothing new is submitted.
 * - Steps already submitted survive a reload: the take resumes polling them instead of
 *   paying for them again.
 * - Cancel stops the running step (fal.ai drops it if it's still queued) and the rest.
 */

export type StepKind = Exclude<JobKind, "lora-train" | "voice-clone">;

/** Engines that stop at the stills for the person's pick before paying for the video. */
const PICK_ENGINES: readonly EngineId[] = ["one-take-still", "studio"];
export const pausesForPick = (engine: EngineId) => PICK_ENGINES.includes(engine);

export function planSteps(engine: EngineId, transcribe: boolean): StepKind[] {
  const tail: StepKind[] = transcribe ? ["stt"] : [];
  switch (engine) {
    case "one-take":
      return ["muse-r2v", ...tail];
    case "one-take-still":
      return ["still", "muse-i2v", ...tail];
    case "studio":
      return ["still", "tts", "lipsync", ...tail];
    case "broll":
      return ["still", "broll"];
  }
}

export type TakeSpec = {
  id: string;
  engine: EngineId;
  sceneId: string;
  customScene?: string;
  script: string;
  /** Video length asked from Muse or Kling. */
  seconds: number;
  /** Motion prompt for the b-roll or the lip-sync. */
  motion?: string;
  /** Stills generated to pick from. */
  stills: number;
  /** Use the trained model for the still instead of the reference photos. */
  identity: "references" | "lora";
};

export type TwinContext = {
  referenceUrls: string[];
  /** The voice sample given to Muse as @Audio1, if any. */
  voiceSampleUrl: string | null;
  loraUrl: string | null;
  loraTrigger: string;
  locks: string[];
  subject: Subject;
  voice: { engine: VoiceEngine; voiceId: string };
  language: Language;
  transcribe: boolean;
};

type StepState = "waiting" | "queued" | "running" | "done" | "failed" | "cancelled" | "skipped";

export type StepRecord = {
  kind: StepKind;
  state: StepState;
  position?: number | null;
  progress?: number | null;
  submitted?: Submitted;
  output?: JobOutput;
  cost?: number | null;
  error?: string;
  /** Machine-readable failure ("timeout" keeps the job resumable). */
  errorCode?: string;
  /** Still steps: how each still was judged against the twin, and which one was filmed. */
  checks?: StillCheck[];
  threshold?: number;
  /** The still the check recommends (the closest passing one, or the run's pick in the demo). */
  pick?: number | null;
  /** The still the person chose at "your pick". */
  chosen?: number | null;
};

export type TakeResult = {
  video: { url: string; seconds: number | null } | null;
  audio: { url: string; seconds: number | null } | null;
  stills: string[];
  pickedStill: number | null;
  /** Each still's faces and likeness, and the line it was judged against. */
  stillChecks?: StillCheck[] | null;
  threshold?: number | null;
  words: { text: string; start: number; end: number }[] | null;
  notes: string[];
};

type Hooks = { signal?: AbortSignal; onSubmitted?: (s: Submitted) => void; onTick?: (t: { state: "queued" | "running"; position: number | null; progress?: number | null }) => void };

export type RunJob = (input: JobInput, hooks: Hooks) => Promise<{ output: JobOutput; cost: number | null }>;

/** Polls a job that was already submitted (after a reload, or after a timeout): no new request. */
export type ResumeJob = (kind: StepKind, submitted: Submitted, hooks: Omit<Hooks, "onSubmitted">) => Promise<{ output: JobOutput; cost: number | null }>;

/** Measures every generated still against the twin. */
export type ScreenStills = (output: JobOutput) => Promise<{ checks: StillCheck[]; threshold: number }>;

export type TakeDeps = {
  run: RunJob;
  resume?: ResumeJob;
  /** Null when there's no face reference to check against: still-based takes are refused. */
  screenStills: ScreenStills | null;
  /** Stop after the stills of a PICK_ENGINES take until the person picks one. */
  waitForPick?: boolean;
  /** Set when a new submission would cross the spend cap: poll what was submitted, submit nothing. */
  pollOnly?: string | null;
};

export class FatalBatchError extends Error {
  constructor(
    message: string,
    public code: string,
  ) {
    super(message);
  }
}

/** No still passed the likeness check: the take stops before the video is paid for. */
class HeldError extends Error {
  code = "held" as const;
  constructor(
    message: string,
    public result: TakeResult,
    /** The steps not run because of it. */
    public skipped: StepKind[],
  ) {
    super(message);
  }
}

/** The stills are checked and the take waits for the person's pick before the video. */
class PickError extends Error {
  code = "pick" as const;
  constructor(
    message: string,
    public result: TakeResult,
  ) {
    super(message);
  }
}

/** A resumed take would have to submit a new step over the spend cap: it stops there. */
class CapError extends Error {
  code = "cap" as const;
}

/** Errors that would hit every following take the same way. */
const FATAL_CODES = new Set(["missing_key", "bad_key", "no_credit", "no_reference", "no_preset"]);

function isFatal(error: unknown): boolean {
  const code = (error as { code?: unknown })?.code;
  return typeof code === "string" && FATAL_CODES.has(code);
}

/** A step submitted to fal.ai and not finished from Sosie's side: polling it again costs nothing. */
export function isResumable(step: StepRecord): boolean {
  return !!step.submitted && (step.state === "queued" || step.state === "running" || (step.state === "failed" && step.errorCode === "timeout"));
}

/** Whether a take has paid-for work to pick up (a submitted job, or finished steps). */
export function canResume(steps: readonly StepRecord[]): boolean {
  return steps.some(isResumable) || (steps.some((s) => s.state === "done") && steps.some((s) => s.state !== "done" && s.state !== "skipped"));
}

export function inputFor(kind: StepKind, take: TakeSpec, twin: TwinContext, prev: { still?: string; audio?: string; media?: string }): JobInput {
  const refs = twin.referenceUrls.slice(0, REFERENCES_PER_GENERATION);
  const scene = { sceneId: take.sceneId, ...(take.customScene ? { customScene: take.customScene } : {}) };
  switch (kind) {
    case "still":
      return {
        kind,
        identity: take.identity,
        imageUrls: take.identity === "lora" ? [] : refs,
        loraUrl: take.identity === "lora" ? twin.loraUrl : null,
        ...(take.identity === "lora" ? { trigger: twin.loraTrigger } : {}),
        ...scene,
        locks: twin.locks,
        subject: twin.subject,
        count: take.stills,
      };
    case "muse-r2v":
      return {
        kind,
        imageUrls: refs,
        audioUrls: twin.voiceSampleUrl && stripCues(take.script) ? [twin.voiceSampleUrl] : [],
        ...scene,
        locks: twin.locks,
        subject: twin.subject,
        script: take.script,
        seconds: clampMuse(take.seconds),
        language: twin.language,
      };
    case "muse-i2v":
      return { kind, imageUrl: need(prev.still, "still"), subject: twin.subject, script: take.script, seconds: clampMuse(take.seconds), language: twin.language };
    case "tts":
      return { kind, voice: twin.voice.engine, voiceId: twin.voice.voiceId, text: stripCues(take.script), language: twin.language };
    case "lipsync":
      return { kind, imageUrl: need(prev.still, "still"), audioUrl: need(prev.audio, "voice"), motion: take.motion?.trim() || DEFAULT_LIPSYNC_MOTION };
    case "broll":
      return { kind, imageUrl: need(prev.still, "still"), motion: take.motion?.trim() || "subtle natural motion, handheld camera", seconds: take.seconds > 5 ? 10 : 5 };
    case "stt":
      return { kind, mediaUrl: need(prev.media, "audio"), language: twin.language };
  }
}

const clampMuse = (s: number) => Math.min(MODEL_LIMITS.museMaxSeconds, Math.max(MODEL_LIMITS.museMinSeconds, Math.round(s)));

function need(value: string | undefined, what: string): string {
  if (!value) throw new Error(`No ${what} to work from.`);
  return value;
}

export type TakeEvents = { onStep: (index: number, step: StepRecord) => void };

export const NO_REFERENCE =
  "Stills can't be checked yet: let the photo check finish (Twin), then shoot.";

/**
 * Runs one take's steps in order, feeding each step what the previous ones produced.
 * `from` resumes an interrupted take: finished steps are reused, submitted ones are
 * polled again, and only what never left the browser is submitted.
 */
export async function runTake(take: TakeSpec, twin: TwinContext, deps: TakeDeps, events: TakeEvents, signal?: AbortSignal, from?: readonly StepRecord[]): Promise<TakeResult> {
  const kinds = planSteps(take.engine, twin.transcribe && stripCues(take.script) !== "");
  if (kinds.includes("still") && !deps.screenStills) throw new FatalBatchError(NO_REFERENCE, "no_reference");
  const steps: StepRecord[] = kinds.map((kind, i) => (from?.[i]?.kind === kind ? { ...from[i] } : { kind, state: "waiting" }));
  const result: TakeResult = { video: null, audio: null, stills: [], pickedStill: null, words: null, notes: [] };
  const prev: { still?: string; audio?: string; media?: string } = {};
  const update = (i: number, patch: Partial<StepRecord>) => {
    steps[i] = { ...steps[i], ...patch };
    events.onStep(i, steps[i]);
  };
  const skipRest = (i: number) => {
    for (let j = i + 1; j < kinds.length; j++) update(j, { state: "skipped" });
  };

  for (const [i, kind] of kinds.entries()) {
    if (signal?.aborted) throw signal.reason ?? new Error("Cancelled.");
    const done = steps[i].state === "done" && steps[i].output ? { output: steps[i].output!, cost: steps[i].cost ?? null } : null;
    let out: { output: JobOutput; cost: number | null };
    if (done) {
      out = done;
    } else {
      const resumable = isResumable(steps[i]) && deps.resume ? steps[i].submitted! : null;
      // Over the cap: what fal.ai already has is polled, nothing new is paid for.
      if (!resumable && deps.pollOnly) throw new CapError(deps.pollOnly);
      let input: JobInput | null = null;
      if (!resumable) {
        try {
          input = inputFor(kind, take, twin, prev);
        } catch (error) {
          update(i, { state: "failed", error: (error as Error).message });
          throw error;
        }
      }
      update(i, { state: "queued", error: undefined, errorCode: undefined });
      try {
        const hooks = {
          signal,
          onSubmitted: (submitted: Submitted) => update(i, { submitted }),
          onTick: (t: { state: "queued" | "running"; position: number | null; progress?: number | null }) => update(i, { state: t.state, position: t.position, progress: t.progress ?? null }),
        };
        out = resumable ? await deps.resume!(kind, resumable, hooks) : await deps.run(input!, hooks);
      } catch (error) {
        const cancelled = signal?.aborted;
        const code = (error as { code?: unknown })?.code;
        update(i, {
          state: cancelled ? "cancelled" : "failed",
          error: cancelled ? "Cancelled." : (error as Error).message,
          errorCode: typeof code === "string" ? code : undefined,
        });
        // Captions never cost the take its video: without word timings they are estimated from the script.
        if (kind === "stt" && !cancelled && result.video) {
          result.notes.push(`Captions use estimated timing: the transcription failed (${(error as Error).message})`);
          continue;
        }
        skipRest(i);
        throw error;
      }
      update(i, { state: "done", output: out.output, cost: out.cost });
    }
    if (out.output.note) result.notes.push(out.output.note);

    const o = out.output;
    if (kind === "still") {
      result.stills = (o.images ?? []).map((im) => im.url);
      if (result.stills.length === 0) throw new Error("The still model returned no image.");
      let { checks, threshold, pick } = steps[i];
      if (!checks || threshold == null || pick === undefined) {
        ({ checks, threshold } = await deps.screenStills!(o));
        pick = chooseStill(checks, threshold, o.recordedPick).pick;
        update(i, { checks, threshold, pick });
      }
      result.stillChecks = checks;
      result.threshold = threshold;
      if (pick == null) {
        skipRest(i);
        throw new HeldError(
          `No still is clearly you (line ${threshold.toFixed(2)}): none filmed.`,
          { ...result },
          kinds.slice(i + 1),
        );
      }
      const chosen = steps[i].chosen;
      if (chosen != null) {
        // The person's pick, held to the same check: a crossed-out still is never filmed.
        if (!chooseStill(checks, threshold).verdicts[chosen]?.ok) throw new Error(`Still #${chosen + 1} failed the likeness check: not filmed.`);
        pick = chosen;
      } else if (deps.waitForPick && pausesForPick(take.engine) && i < kinds.length - 1) {
        // The steps after the pick are listed, waiting, so their cost shows before you choose.
        for (let j = i + 1; j < kinds.length; j++) update(j, { state: "waiting" });
        throw new PickError(`Your pick: #${pick + 1} recommended.`, { ...result });
      }
      result.pickedStill = Math.min(Math.max(0, pick), result.stills.length - 1);
      prev.still = result.stills[result.pickedStill];
    }
    if (kind === "tts" && o.audio) {
      result.audio = { url: o.audio.url, seconds: o.audio.seconds ?? null };
      prev.audio = o.audio.url;
      prev.media = o.audio.url;
    }
    if ((kind === "muse-r2v" || kind === "muse-i2v" || kind === "lipsync" || kind === "broll") && o.video) {
      result.video = { url: o.video.url, seconds: o.video.seconds ?? null };
      prev.media ??= o.video.url;
    }
    if (kind === "stt" && o.words) result.words = o.words;
  }
  if (!result.video) throw new Error("The video model returned no video.");
  return result;
}

export type BatchEvent =
  | { type: "take-start"; takeId: string }
  | { type: "step"; takeId: string; index: number; step: StepRecord }
  | { type: "take-done"; takeId: string; result: TakeResult }
  | { type: "take-held"; takeId: string; result: TakeResult; reason: string; avoided: number | null }
  | { type: "take-pick"; takeId: string; result: TakeResult; reason: string }
  | { type: "take-failed"; takeId: string; error: string }
  | { type: "batch-stopped"; reason: string; code?: "cap" | "cancelled" | "fatal"; takeId?: string };

export type BatchOutcome = "done" | "held" | "pick" | "failed" | "cancelled" | "not-run";

/**
 * How many takes, in order, fit under a spend cap, counting from what the week already
 * spent (`start`): the batch stops before the first one that would cross it, so this is
 * what a "Shoot" button can honestly promise.
 */
export function fitUnderCap(totals: readonly number[], cap: number | null | undefined, start = 0): number {
  if (cap == null) return totals.length;
  let sum = start;
  for (const [i, t] of totals.entries()) {
    if (sum + t > cap + 1e-9) return i;
    sum += t;
  }
  return totals.length;
}

/** The steps of a take that were already paid for: finished, or submitted to fal.ai. */
const paidKinds = (steps: readonly StepRecord[] | undefined): StepKind[] => (steps ?? []).filter((s) => s.state === "done" || !!s.submitted).map((s) => s.kind);

export type BatchOptions = {
  /** Don't submit anything that would take the week's spend over this, in USD. */
  cap?: number | null;
  /**
   * What the week has already spent or reserved before this batch (the ledger,
   * `committedBefore`), including what this batch's own takes already paid. Without it,
   * only what this batch's takes already paid is counted.
   */
  committed?: number;
  /** Each take's estimate, for the cap and for what a held take didn't spend. */
  estimate?: (take: TakeSpec) => Estimate;
  /** Steps to resume from, by take id (after a reload). */
  from?: Record<string, readonly StepRecord[]>;
};

/**
 * Runs takes one after another. Returns how each ended. Fatal errors (key, credit, no
 * face reference) stop the batch; so does the spend cap, before the take that would
 * cross it. The cap counts from what the week already spent (`opts.committed`), so two
 * batches, or a pick filmed later, can't each spend up to it. Other failures are
 * recorded and the next take runs. A take waiting for the person's pick keeps the rest
 * of its estimate reserved under the cap.
 */
export async function runBatch(
  takes: TakeSpec[],
  twin: TwinContext,
  deps: TakeDeps,
  onEvent: (e: BatchEvent) => void,
  signal?: AbortSignal,
  opts: BatchOptions = {},
): Promise<Record<string, BatchOutcome>> {
  const outcome: Record<string, BatchOutcome> = Object.fromEntries(takes.map((t) => [t.id, "not-run" as const]));
  const paidOf = (t: TakeSpec) => {
    const est = opts.estimate?.(t);
    return est ? costOfSteps(est, paidKinds(opts.from?.[t.id])) : 0;
  };
  // What's spent is spent: the cap counts from the week's spend, and each take adds only
  // the money it hasn't paid yet.
  let committed = opts.committed ?? takes.reduce((a, t) => a + paidOf(t), 0);
  for (const take of takes) {
    if (signal?.aborted) {
      onEvent({ type: "batch-stopped", reason: "Cancelled.", code: "cancelled" });
      break;
    }
    const est = opts.estimate?.(take) ?? null;
    const from = opts.from?.[take.id];
    const paid = paidOf(take);
    const rest = (est?.total ?? 0) - paid;
    let pollOnly: string | null = null;
    if (opts.cap != null && est && rest > 1e-9 && committed + rest > opts.cap + 1e-9) {
      const reason = `Over your $${opts.cap.toFixed(2)} cap: ${paid > 0 ? "the rest of " : ""}${take.id === takes[0]?.id && takes.length === 1 ? "this take" : "the next take"} (≈$${rest.toFixed(2)}) would bring the week to ≈$${(committed + rest).toFixed(2)}. ${paid > 0 ? "Nothing new was submitted." : "Not started."}`;
      if (!from?.some(isResumable)) {
        onEvent({ type: "batch-stopped", code: "cap", takeId: take.id, reason });
        break;
      }
      pollOnly = reason;
    }
    committed += rest;
    onEvent({ type: "take-start", takeId: take.id });
    try {
      const result = await runTake(take, twin, pollOnly ? { ...deps, pollOnly } : deps, { onStep: (index, step) => onEvent({ type: "step", takeId: take.id, index, step }) }, signal, from);
      outcome[take.id] = "done";
      onEvent({ type: "take-done", takeId: take.id, result });
    } catch (error) {
      if (signal?.aborted) {
        outcome[take.id] = "cancelled";
        onEvent({ type: "take-failed", takeId: take.id, error: "Cancelled." });
        onEvent({ type: "batch-stopped", reason: "Cancelled.", code: "cancelled" });
        break;
      }
      if (error instanceof CapError) {
        outcome[take.id] = "not-run";
        onEvent({ type: "batch-stopped", code: "cap", takeId: take.id, reason: error.message });
        break;
      }
      if (error instanceof PickError) {
        outcome[take.id] = "pick";
        onEvent({ type: "take-pick", takeId: take.id, result: error.result, reason: error.message });
        continue;
      }
      if (error instanceof HeldError) {
        const avoided = est ? costOfSteps(est, error.skipped) : null;
        committed -= avoided ?? 0;
        outcome[take.id] = "held";
        onEvent({ type: "take-held", takeId: take.id, result: error.result, reason: error.message, avoided });
        continue;
      }
      const message = error instanceof Error ? error.message : String(error);
      outcome[take.id] = "failed";
      onEvent({ type: "take-failed", takeId: take.id, error: message });
      if (isFatal(error)) {
        onEvent({ type: "batch-stopped", reason: message, code: "fatal" });
        break;
      }
    }
  }
  return outcome;
}
