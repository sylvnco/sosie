import { z } from "zod";
import { DAYS, PRICES, QUEUE_ENDPOINTS, type EngineId, type ModelId } from "./catalog";
import { costOfSteps, estimateTake, type Estimate, type TakeCostInput } from "./costs";
import { presetTakes, type PresetRun } from "./demo";
import { estimateSpeech, stripCues } from "./duration";
import { JobOutputSchema } from "./jobs";
import { stepsSpend } from "./ledger";
import { canResume, fitUnderCap, type StepRecord, type TakeResult, type TakeSpec } from "./pipeline";
import type { Twin } from "./twin";
import { isAllowedMediaUrl } from "./urls";

/** A take in the batch: what to say, where, filmed how, and how its shoot went. */
export type Take = TakeSpec & {
  title: string;
  day: string;
  caption: string;
  hashtags: string[];
  /** Where the post caption came from: written for the demo, by the LLM, or by you. */
  captionSource: "demo" | "llm" | "you";
  /**
   * held: the likeness check (or you, at your pick) stopped it before the video was paid for.
   * pick: the stills are checked and wait for your choice before the video.
   * interrupted: a reload cut it while fal.ai had work for it; it resumes by polling.
   */
  status: "draft" | "queued" | "shooting" | "pick" | "done" | "held" | "interrupted" | "failed" | "cancelled";
  steps: StepRecord[];
  result: TakeResult | null;
  error: string | null;
  /** Fingerprint of what drove the generation when it was shot (see `fingerprint`). */
  shotWith?: string;
  /** What earlier shots of this take spent (a reshoot or a re-roll replaced their steps). See ledger.ts. */
  spentEarlier?: number;
  /** What it had spent when "New week" was pressed: that money belongs to an earlier week. */
  spentBeforeWeek?: number;
};

const EngineSchema = z.enum(["one-take", "one-take-still", "studio", "broll"]);
const StepKindSchema = z.enum(["still", "tts", "lipsync", "muse-r2v", "muse-i2v", "broll", "stt"]);
const StatusSchema = z.enum(["draft", "queued", "shooting", "pick", "done", "held", "interrupted", "failed", "cancelled"]);

const browserOrigin = () => (typeof window === "undefined" ? undefined : window.location.origin);

/**
 * Validation of stored takes (localStorage). Every media URL that will end up in an
 * <img> or <video> is checked against the allow-list again on the way in: a result
 * pointing anywhere else falls back to null rather than being shown.
 */
export function takesSchema(origin: () => string | undefined = browserOrigin) {
  const MediaUrl = z
    .string()
    .max(2048)
    .refine((u) => isAllowedMediaUrl(u, { origin: origin(), demo: true }), "Not an allowed media URL.");
  const Media = z.object({ url: MediaUrl, seconds: z.number().nullable() });
  const StillCheck = z.object({ faces: z.number().int().min(0), similarity: z.number().nullable() });

  const Output = JobOutputSchema.superRefine((o, ctx) => {
    const urls = [...(o.images ?? []).map((i) => i.url), o.video?.url, o.audio?.url].filter((u): u is string => !!u);
    if (!urls.every((u) => isAllowedMediaUrl(u, { origin: origin(), demo: true }))) ctx.addIssue({ code: "custom", message: "Not an allowed media URL." });
  });

  const Submitted = z.object({
    endpoint: z.enum(QUEUE_ENDPOINTS as [ModelId, ...ModelId[]]),
    requestId: z.string().regex(/^[\w.-]{1,128}$/),
    prompt: z.string().max(8000).nullable(),
    promptSource: z.enum(["built", "recorded"]).nullable(),
  });

  const Step = z.object({
    kind: StepKindSchema,
    state: z.enum(["waiting", "queued", "running", "done", "failed", "cancelled", "skipped"]),
    position: z.number().nullable().optional(),
    progress: z.number().nullable().optional(),
    submitted: Submitted.optional().catch(undefined),
    output: Output.optional().catch(undefined),
    cost: z.number().nullable().optional(),
    error: z.string().max(2000).optional(),
    errorCode: z.string().max(40).optional(),
    checks: z.array(StillCheck).max(8).optional(),
    threshold: z.number().optional(),
    pick: z.number().int().nullable().optional(),
    chosen: z.number().int().min(0).max(7).nullable().optional(),
  });

  const Result = z.object({
    video: Media.nullable(),
    audio: Media.nullable(),
    stills: z.array(MediaUrl).max(8),
    pickedStill: z.number().int().nullable(),
    stillChecks: z.array(StillCheck).max(8).nullable().optional(),
    threshold: z.number().nullable().optional(),
    words: z.array(z.object({ text: z.string(), start: z.number(), end: z.number() })).nullable(),
    notes: z.array(z.string().max(2000)).max(20),
  });

  return z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      day: z.string(),
      engine: EngineSchema,
      identity: z.enum(["references", "lora"]),
      sceneId: z.string(),
      customScene: z.string().optional(),
      script: z.string(),
      seconds: z.number(),
      motion: z.string().optional(),
      stills: z.number(),
      caption: z.string(),
      hashtags: z.array(z.string()),
      captionSource: z.enum(["demo", "llm", "you"]),
      status: StatusSchema,
      steps: z.array(Step),
      result: Result.nullable().catch(null),
      error: z.string().nullable(),
      shotWith: z.string().max(64).optional(),
      spentEarlier: z.number().min(0).max(100_000).optional(),
      spentBeforeWeek: z.number().min(0).max(100_000).optional(),
    }),
  ) satisfies z.ZodType<Take[]>;
}

export const TakesSchema = takesSchema();

/** The demo preset's week, every take a draft. */
export const presetWeek = (run: PresetRun): Take[] => presetTakes(run);

export function newTake(existing: Take[], identity: "references" | "lora"): Take {
  const used = new Set(existing.map((t) => t.day));
  return {
    id: `take-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
    title: "New take",
    day: DAYS.find((d) => !used.has(d)) ?? "Mon",
    engine: "one-take",
    identity,
    sceneId: "home-office",
    script: "",
    seconds: 8,
    stills: 3,
    caption: "",
    hashtags: [],
    captionSource: "you",
    status: "draft",
    steps: [],
    result: null,
    error: null,
  };
}

/** The week in order, Monday first; takes on the same day keep their order. */
export function byDay<T extends { day: string }>(takes: readonly T[]): T[] {
  const rank = (d: string) => {
    const i = (DAYS as readonly string[]).indexOf(d);
    return i < 0 ? DAYS.length : i;
  };
  return takes
    .map((t, i) => ({ t, i }))
    .sort((a, b) => rank(a.t.day) - rank(b.t.day) || a.i - b.i)
    .map(({ t }) => t);
}

/**
 * After a reload, a take that was mid-shoot either has paid-for work at fal.ai (a
 * submitted request, or finished steps): it becomes "interrupted" and keeps its steps,
 * so the studio can resume polling them instead of paying again. Or it hadn't sent
 * anything yet: back to draft.
 */
export function settleAfterReload(takes: Take[]): Take[] {
  return takes.map((t) => {
    if (t.status !== "queued" && t.status !== "shooting") return t;
    if (canResume(t.steps)) return { ...t, status: "interrupted", error: null };
    return { ...t, status: "draft", steps: [], result: null, error: null };
  });
}

/** Whether a take can be picked up without paying again for what was already submitted. */
export const isRecoverable = (t: Take) => (t.status === "interrupted" || t.status === "failed") && canResume(t.steps);

export function costInput(take: Take, twin: Twin, transcribe: boolean): TakeCostInput {
  const est = estimateSpeech(take.script, twin.language);
  const engine: EngineId = take.engine;
  return {
    engine,
    identity: take.identity,
    // Studio pays the lip-sync by the second of voice: estimate on the slow end, so the
    // number on the button is a ceiling, not a hope.
    seconds: engine === "studio" ? Math.round(est.max * 10) / 10 : take.seconds,
    spokenChars: stripCues(take.script).length,
    voice: twin.voice.kind === "clone" ? "minimax" : "eleven",
    stills: take.stills,
    transcribe: transcribe && stripCues(take.script) !== "",
  };
}

/** A take's estimate at fal.ai's list prices; the demo doesn't transcribe (the preset has no transcription). */
export function takeEstimate(take: Take, twin: Twin, mode: { demo: boolean }): Estimate {
  return estimateTake(costInput(take, twin, !mode.demo), PRICES);
}

// ---------------------------------------------------------------------------------------
// What a take was shot with, and what is left to shoot

/**
 * The fields that drive a take's generation (engine, scene, words, length, motion,
 * stills, and the twin's references, locks, voice), hashed. Stored when the take is
 * shot: if it changes afterwards, the video on screen is of an older version.
 */
export function fingerprint(take: TakeSpec, twin: Pick<Twin, "referenceIds" | "locks" | "subject" | "language" | "voice" | "lora">): string {
  const voice = twin.voice.kind === "preset" ? `preset:${twin.voice.voiceId}` : `sample:${twin.voice.sampleUrl}`;
  const parts = [
    take.engine,
    take.identity,
    take.customScene?.trim() ? `custom:${take.customScene.trim()}` : take.sceneId,
    take.script.trim(),
    take.seconds,
    take.motion?.trim() ?? "",
    take.stills,
    twin.referenceIds.join(","),
    twin.locks.join(","),
    twin.subject,
    twin.language,
    voice,
    take.identity === "lora" ? (twin.lora?.url ?? twin.lora?.trigger ?? "") : "",
  ];
  return fnv1a(JSON.stringify(parts));
}

/** FNV-1a, 32 bits, hex: a short, stable digest (not a security boundary). */
function fnv1a(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/** Shot (or stopped at the stills), then edited: what's on screen no longer matches the take. */
export function isStale(take: Take, twin: Twin): boolean {
  return (take.status === "done" || take.status === "pick" || take.status === "held") && !!take.shotWith && take.shotWith !== fingerprint(take, twin);
}

/**
 * Takes a "Shoot" button may start without paying twice for anything: drafts, and
 * failed or cancelled takes with nothing to pick up. Not done, held, waiting for a
 * pick, interrupted (they resume) or already running. Re-shooting a finished take is a
 * separate, confirmed action.
 */
export function shootable<T extends Take>(takes: readonly T[]): T[] {
  return takes.filter((t) => (t.status === "draft" || t.status === "failed" || t.status === "cancelled") && !isRecoverable(t));
}

export type BatchPlan<T> = {
  /** Takes the batch will start, in order. */
  run: T[];
  /** Takes the cap leaves out (the batch stops before the first of them). */
  over: T[];
  /** Estimated spend of `run`. */
  total: number;
  /** All the takes in the batch, done or not. */
  all: number;
  /** How many could be shot without the cap. */
  candidates: number;
  cap: number | null;
  /** Already spent or reserved this week (the ledger): the cap counts from there. */
  committed: number;
  /** Takes no batch starts, that still want you: waiting at your pick, or edited since shot. */
  awaitingPick: T[];
  stale: T[];
};

/**
 * What a "Shoot" button will really start: the shootable takes, in order, cut where the
 * week's spend (`committed`, from the ledger) plus theirs would cross the cap.
 */
export function batchPlan<T extends Take>(
  takes: readonly T[],
  estimate: (t: T) => number,
  cap: number | null,
  opts: { committed?: number; isStale?: (t: T) => boolean } = {},
): BatchPlan<T> {
  const committed = opts.committed ?? 0;
  const candidates = byDay(shootable(takes));
  const totals = candidates.map(estimate);
  const n = fitUnderCap(totals, cap, committed);
  const week = byDay(takes);
  return {
    run: candidates.slice(0, n),
    over: candidates.slice(n),
    total: Math.round(totals.slice(0, n).reduce((a, b) => a + b, 0) * 10_000) / 10_000,
    all: takes.length,
    candidates: candidates.length,
    cap,
    committed,
    awaitingPick: week.filter((t) => t.status === "pick" && !opts.isStale?.(t)),
    stale: week.filter((t) => !!opts.isStale?.(t)),
  };
}

/** The words on the batch button: what leaves, and what it costs. */
export function shootLabel(plan: BatchPlan<unknown>): string {
  const money = `≈$${plan.total.toFixed(2)}`;
  if (plan.candidates === 0) return "Nothing left to shoot";
  if (plan.run.length === 0)
    return plan.committed > 0 ? `Over your cap: ≈$${Math.max(0, plan.cap! - plan.committed).toFixed(2)} left of $${plan.cap!.toFixed(2)}` : `Over your cap ($${plan.cap!.toFixed(2)})`;
  if (plan.run.length < plan.candidates) return `Shoot ${plan.run.length} of ${plan.candidates} · ${money} (cap $${plan.cap!.toFixed(2)})`;
  if (plan.candidates < plan.all) return `Shoot ${plan.candidates} remaining · ${money}`;
  return `Shoot all ${plan.candidates} · ${money}`;
}

/**
 * Why a take the cap leaves out won't start. The batch stops before the first take that
 * would cross the cap, in order, so the takes after it are not reached, even one that
 * would fit on its own: saying "over your cap" of those would be false.
 */
export function capNote(plan: BatchPlan<{ id: string; day: string }>, id: string): string | null {
  const i = plan.over.findIndex((t) => t.id === id);
  if (i < 0) return null;
  if (i === 0) return "would go over your cap: not started";
  return `not reached: the batch stops before ${plan.over[0].day}`;
}

/** What still needs you this week, in words: "1 waiting for your pick · 1 edited since shot". */
export function pendingParts(plan: Pick<BatchPlan<unknown>, "awaitingPick" | "stale">): { kind: "pick" | "stale"; text: string }[] {
  const parts: { kind: "pick" | "stale"; text: string }[] = [];
  if (plan.awaitingPick.length) parts.push({ kind: "pick", text: `${plan.awaitingPick.length} waiting for your pick` });
  if (plan.stale.length) parts.push({ kind: "stale", text: `${plan.stale.length} edited since shot` });
  return parts;
}

/**
 * The still step's label on Shoot. "1 kept" is said once a still is really kept (filmed);
 * at your pick it is "#2 recommended", since nothing is kept until you choose.
 */
export function stillStepLabel(base: string, take: Pick<Take, "status" | "steps" | "result">): string {
  const step = take.steps.find((s) => s.kind === "still");
  const head = base.replace(/, 1 kept$/, "");
  if (take.status === "pick") return step?.pick != null ? `${head} · #${step.pick + 1} recommended` : head;
  const kept = take.result?.pickedStill;
  if (kept != null && take.result?.video) return `${head} · #${kept + 1} kept`;
  return base;
}

/**
 * The takes as a shoot starts. Each take in `list` is queued. A fresh shoot (not a
 * resume) clears its old steps, so what they spent moves into `spentEarlier` (the ledger
 * keeps it: a reshoot pays again, it doesn't refund), and records what it is shot with.
 * A resume keeps the steps given in `list` (a pick carries its chosen still there).
 */
export function startShoot(prev: readonly Take[], list: readonly Take[], mode: { resume: boolean }, twin: Twin, estimate: (t: Take) => Estimate): Take[] {
  const byId = new Map(list.map((t) => [t.id, t]));
  return prev.map((t) => {
    const next = byId.get(t.id);
    if (!next) return t;
    if (mode.resume) return { ...t, steps: next.steps, status: "queued", error: null };
    const earlier = Math.round(((t.spentEarlier ?? 0) + stepsSpend(t.steps, estimate(t))) * 10_000) / 10_000;
    return { ...t, status: "queued", steps: [], result: null, error: null, shotWith: fingerprint(t, twin), ...(earlier > 0 ? { spentEarlier: earlier } : {}) };
  });
}

/** What a held take didn't spend: the steps the likeness check stopped. */
export function avoidedCost(take: Take, twin: Twin, mode: { demo: boolean }): number {
  if (take.status !== "held") return 0;
  return costOfSteps(
    takeEstimate(take, twin, mode),
    take.steps.filter((s) => s.state === "skipped").map((s) => s.kind),
  );
}
