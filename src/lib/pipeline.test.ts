import { describe, expect, it, vi } from "vitest";
import { OLD_PRICES as PRICES_RECORDED } from "@/test/prices";
import { ENGINES } from "./catalog";
import { estimateTake, type Estimate } from "./costs";
import type { JobInput, JobOutput } from "./jobs";
import type { StillCheck } from "./likeness";
import {
  canResume,
  fitUnderCap,
  inputFor,
  isResumable,
  pausesForPick,
  planSteps,
  runBatch,
  runTake,
  type BatchEvent,
  type ResumeJob,
  type RunJob,
  type ScreenStills,
  type StepRecord,
  type TakeDeps,
  type TakeSpec,
  type TwinContext,
} from "./pipeline";

/** A face checker that answers the given scores, one per still. */
const screen =
  (checks: StillCheck[], threshold = 0.55): ScreenStills =>
  async () => ({ checks, threshold });
const passing = screen([
  { faces: 1, similarity: 0.7 },
  { faces: 1, similarity: 0.8 },
]);
const withRun = (run: RunJob, screenStills: ScreenStills | null = passing): TakeDeps => ({ run, screenStills });

const twin: TwinContext = {
  referenceUrls: ["https://v3.fal.media/a.jpg", "https://v3.fal.media/b.jpg", "https://v3.fal.media/c.jpg", "https://v3.fal.media/d.jpg", "https://v3.fal.media/e.jpg"],
  voiceSampleUrl: null,
  loraUrl: "https://v3.fal.media/lora.safetensors",
  loraTrigger: "sosie_twin",
  locks: ["bald shaved head"],
  subject: "man",
  voice: { engine: "eleven", voiceId: "Liam" },
  language: "fr",
  transcribe: true,
};

const take = (over: Partial<TakeSpec> = {}): TakeSpec => ({
  id: "t1",
  engine: "studio",
  sceneId: "home-office",
  script: "Salut [nod] tout le monde.",
  seconds: 8,
  stills: 3,
  identity: "references",
  ...over,
});

/** A fake fal.ai: answers each kind of job, records what it was sent. */
function fakeApi(fail: Partial<Record<JobInput["kind"], Error>> = {}) {
  const calls: JobInput[] = [];
  const run: RunJob = async (input, hooks) => {
    calls.push(input);
    hooks.onSubmitted?.({ endpoint: "x" as never, requestId: `r${calls.length}`, prompt: null, promptSource: null });
    hooks.onTick?.({ state: "running", position: null, progress: 0.5 });
    await Promise.resolve();
    if (hooks.signal?.aborted) throw new Error("aborted");
    const error = fail[input.kind];
    if (error) throw error;
    const outputs: Record<string, JobOutput> = {
      still: { images: [{ url: "https://v3.fal.media/s1.jpg" }, { url: "https://v3.fal.media/s2.jpg" }] },
      tts: { audio: { url: "https://v3.fal.media/voice.mp3", seconds: 4.2 } },
      lipsync: { video: { url: "https://v3.fal.media/talk.mp4", seconds: 4.2 } },
      "muse-r2v": { video: { url: "https://v3.fal.media/muse.mp4", seconds: 8 } },
      "muse-i2v": { video: { url: "https://v3.fal.media/muse-i2v.mp4", seconds: 8 } },
      broll: { video: { url: "https://v3.fal.media/broll.mp4", seconds: 5 } },
      stt: { words: [{ text: "Salut", start: 0, end: 0.4 }] },
    };
    return { output: outputs[input.kind], cost: 0.01 };
  };
  return { run, calls };
}

describe("planSteps", () => {
  it("lists each engine's steps", () => {
    expect(planSteps("one-take", true)).toEqual(["muse-r2v", "stt"]);
    expect(planSteps("one-take-still", false)).toEqual(["still", "muse-i2v"]);
    expect(planSteps("studio", true)).toEqual(["still", "tts", "lipsync", "stt"]);
    expect(planSteps("broll", true)).toEqual(["still", "broll"]);
  });
});

describe("inputFor", () => {
  it("sends at most 4 reference photos and the locks", () => {
    const i = inputFor("still", take(), twin, {}) as Extract<JobInput, { kind: "still" }>;
    expect(i.imageUrls).toHaveLength(4);
    expect(i.locks).toEqual(["bald shaved head"]);
    expect(i.loraUrl).toBeNull();
  });

  it("uses the trained model and trigger for LoRA stills", () => {
    const i = inputFor("still", take({ identity: "lora" }), twin, {}) as Extract<JobInput, { kind: "still" }>;
    expect(i.imageUrls).toEqual([]);
    expect(i.loraUrl).toBe(twin.loraUrl);
    expect(i.trigger).toBe("sosie_twin");
  });

  it("speaks the script without its cues, clamps Muse, rounds b-roll to 5 or 10 s", () => {
    expect((inputFor("tts", take(), twin, {}) as { text: string }).text).toBe("Salut tout le monde.");
    expect((inputFor("muse-r2v", take({ seconds: 45 }), twin, {}) as { seconds: number }).seconds).toBe(30);
    expect((inputFor("muse-r2v", take({ seconds: 2 }), twin, {}) as { seconds: number }).seconds).toBe(4);
    expect((inputFor("broll", take({ seconds: 7 }), twin, { still: "https://v3.fal.media/s.jpg" }) as { seconds: number }).seconds).toBe(10);
  });

  it("passes the voice sample to Muse only when there is speech", () => {
    const withVoice = { ...twin, voiceSampleUrl: "https://v3.fal.media/memo.webm" };
    expect((inputFor("muse-r2v", take(), withVoice, {}) as { audioUrls: string[] }).audioUrls).toEqual([withVoice.voiceSampleUrl]);
    expect((inputFor("muse-r2v", take({ script: "[smile]" }), withVoice, {}) as { audioUrls: string[] }).audioUrls).toEqual([]);
  });

  it("refuses a step whose input doesn't exist yet", () => {
    expect(() => inputFor("lipsync", take(), twin, { still: "https://v3.fal.media/s.jpg" })).toThrow(/No voice/);
  });
});

describe("runTake", () => {
  it("chains still → voice → lip-sync → transcription, feeding each step the last one's output", async () => {
    const api = fakeApi();
    const onStep = vi.fn();
    const result = await runTake(take(), twin, withRun(api.run), { onStep });
    expect(api.calls.map((c) => c.kind)).toEqual(["still", "tts", "lipsync", "stt"]);
    // The closest still to the twin is filmed (0.8 > 0.7).
    expect(api.calls[2]).toMatchObject({ imageUrl: "https://v3.fal.media/s2.jpg", audioUrl: "https://v3.fal.media/voice.mp3" });
    // Captions are transcribed from the clean voice, not from the video.
    expect(api.calls[3]).toMatchObject({ mediaUrl: "https://v3.fal.media/voice.mp3" });
    expect(result).toMatchObject({ pickedStill: 1, threshold: 0.55, video: { url: "https://v3.fal.media/talk.mp4" }, words: [{ text: "Salut" }] });
    const states = onStep.mock.calls.filter(([i]) => i === 0).map(([, s]) => s.state);
    expect(states).toEqual(["queued", "queued", "running", "done", "done"]);
  });

  it("skips the transcription of a silent take", async () => {
    const api = fakeApi();
    await runTake(take({ engine: "one-take", script: "" }), twin, withRun(api.run), { onStep: () => {} });
    expect(api.calls.map((c) => c.kind)).toEqual(["muse-r2v"]);
  });

  it("marks the failed step and skips the rest", async () => {
    const api = fakeApi({ tts: new Error("voice down") });
    const steps: Record<number, string> = {};
    await expect(runTake(take(), twin, withRun(api.run), { onStep: (i, s) => (steps[i] = s.state) })).rejects.toThrow("voice down");
    expect(steps).toEqual({ 0: "done", 1: "failed", 2: "skipped", 3: "skipped" });
  });

  it("keeps the demo preset's recorded pick when it passes the check", async () => {
    const api = fakeApi();
    const run: RunJob = async (i, h) => {
      const r = await api.run(i, h);
      return i.kind === "still" ? { ...r, output: { ...r.output, recordedPick: 0 } } : r;
    };
    const r = await runTake(take({ engine: "broll", script: "" }), twin, withRun(run), { onStep: () => {} });
    expect(r.pickedStill).toBe(0);
  });
});

describe("the likeness check holds the spend", () => {
  it("films nothing when no still is close enough: [0.41, 0.38] → held, no video submitted", async () => {
    const api = fakeApi();
    const events: BatchEvent[] = [];
    const b = take({ id: "b", engine: "broll", script: "", identity: "lora", stills: 2, seconds: 5 });
    const out = await runBatch([b], twin, withRun(api.run, screen([{ faces: 1, similarity: 0.41 }, { faces: 1, similarity: 0.38 }])), (e) => events.push(e), undefined, {
      estimate: (t) => estimateTake({ engine: t.engine, identity: t.identity, seconds: t.seconds, spokenChars: 0, voice: "eleven", stills: t.stills, transcribe: false }, PRICES_RECORDED),
    });
    expect(out).toEqual({ b: "held" });
    expect(api.calls.map((c) => c.kind)).toEqual(["still"]);
    const held = events.find((e) => e.type === "take-held");
    expect(held).toMatchObject({ type: "take-held", takeId: "b", avoided: 0.7, result: { pickedStill: null, stillChecks: [{ similarity: 0.41 }, { similarity: 0.38 }] } });
    expect(events.filter((e) => e.type === "step" && e.index === 1).map((e) => (e as { step: StepRecord }).step.state)).toEqual(["skipped"]);
  });

  it("never films the still with a passer-by: [0.81 (2 faces), 0.62] → still #2", async () => {
    const api = fakeApi();
    const r = await runTake(take(), twin, withRun(api.run, screen([{ faces: 2, similarity: 0.81 }, { faces: 1, similarity: 0.62 }])), { onStep: () => {} });
    expect(r.pickedStill).toBe(1);
    expect(api.calls[2]).toMatchObject({ imageUrl: "https://v3.fal.media/s2.jpg" });
  });

  it("refuses a still-based take with no face reference, before submitting anything", async () => {
    const api = fakeApi();
    const events: BatchEvent[] = [];
    const out = await runBatch([take({ id: "a" }), take({ id: "b", engine: "one-take" })], twin, withRun(api.run, null), (e) => events.push(e));
    expect(out).toEqual({ a: "failed", b: "not-run" });
    expect(api.calls).toHaveLength(0);
    expect(events.at(-1)).toMatchObject({ type: "batch-stopped", code: "fatal", reason: expect.stringMatching(/Stills can't be checked yet/) });
  });

  it("keeps the video when the transcription fails: the take is done, with a note", async () => {
    const api = fakeApi({ stt: new Error("fal.ai: Unsupported audio format.") });
    const steps: StepRecord[] = [];
    const result = await runTake(take({ engine: "one-take" }), twin, withRun(api.run, null), { onStep: (i, s) => (steps[i] = s) });
    expect(result.video?.url).toBe("https://v3.fal.media/muse.mp4");
    expect(result.words).toBeNull();
    expect(result.notes).toEqual([expect.stringMatching(/estimated timing.*Unsupported audio format/)]);
    expect(steps.map((s) => s.state)).toEqual(["done", "failed"]);
  });

  it("runs a take without a still even with no face reference", async () => {
    const api = fakeApi();
    await runTake(take({ engine: "one-take" }), twin, withRun(api.run, null), { onStep: () => {} });
    expect(api.calls.map((c) => c.kind)).toEqual(["muse-r2v", "stt"]);
  });
});

describe("spend cap", () => {
  const fixed =
    (totals: Record<string, number>) =>
    (t: TakeSpec): Estimate => ({ lines: [], total: totals[t.id] });

  it("stops before a take that would go over the cap: $1.50 with $1.09 + $0.79", async () => {
    const api = fakeApi();
    const events: BatchEvent[] = [];
    const out = await runBatch([take({ id: "a" }), take({ id: "b", engine: "one-take" })], twin, withRun(api.run), (e) => events.push(e), undefined, {
      cap: 1.5,
      estimate: fixed({ a: 1.09, b: 0.79 }),
    });
    expect(out).toEqual({ a: "done", b: "not-run" });
    expect(api.calls.some((c) => c.kind === "muse-r2v")).toBe(false);
    expect(events.at(-1)).toMatchObject({ type: "batch-stopped", code: "cap", takeId: "b", reason: expect.stringMatching(/^Over your \$1\.50 cap: .*≈\$1\.88/) });
  });

  it("runs everything under the cap", async () => {
    const api = fakeApi();
    const out = await runBatch([take({ id: "a" }), take({ id: "b", engine: "one-take" })], twin, withRun(api.run), () => {}, undefined, { cap: 2, estimate: fixed({ a: 1.09, b: 0.79 }) });
    expect(out).toEqual({ a: "done", b: "done" });
  });
});

describe("resuming after a reload", () => {
  const submitted = (requestId: string) => ({ endpoint: "x" as never, requestId, prompt: null, promptSource: null });

  it("tells which steps can be picked up again", () => {
    expect(isResumable({ kind: "broll", state: "running", submitted: submitted("r1") })).toBe(true);
    expect(isResumable({ kind: "broll", state: "failed", errorCode: "timeout", submitted: submitted("r1") })).toBe(true);
    expect(isResumable({ kind: "broll", state: "failed", errorCode: "model_error", submitted: submitted("r1") })).toBe(false);
    expect(isResumable({ kind: "broll", state: "queued" })).toBe(false);
    expect(canResume([{ kind: "still", state: "done", output: {} }, { kind: "broll", state: "waiting" }])).toBe(true);
    expect(canResume([{ kind: "still", state: "queued" }, { kind: "broll", state: "waiting" }])).toBe(false);
  });

  it("polls the submitted step again instead of paying for it twice, then goes on", async () => {
    const api = fakeApi();
    const resumed: string[] = [];
    const resume: ResumeJob = async (kind, s) => {
      resumed.push(`${kind}:${s.requestId}`);
      return { output: { video: { url: "https://v3.fal.media/talk.mp4", seconds: 4 } }, cost: null };
    };
    const from: StepRecord[] = [
      { kind: "still", state: "done", output: { images: [{ url: "https://v3.fal.media/s1.jpg" }, { url: "https://v3.fal.media/s2.jpg" }] }, checks: [{ faces: 1, similarity: 0.7 }, { faces: 1, similarity: 0.8 }], threshold: 0.55, pick: 1 },
      { kind: "tts", state: "done", output: { audio: { url: "https://v3.fal.media/voice.mp3", seconds: 4 } } },
      { kind: "lipsync", state: "running", submitted: submitted("heygen-1") },
      { kind: "stt", state: "waiting" },
    ];
    const r = await runTake(take(), twin, { ...withRun(api.run), resume }, { onStep: () => {} }, undefined, from);
    expect(resumed).toEqual(["lipsync:heygen-1"]);
    // Only the step that never left the browser is submitted.
    expect(api.calls.map((c) => c.kind)).toEqual(["stt"]);
    expect(r).toMatchObject({ pickedStill: 1, video: { url: "https://v3.fal.media/talk.mp4" } });
  });

  it("measures the stills again if the reload came before the check finished", async () => {
    const api = fakeApi();
    const from: StepRecord[] = [{ kind: "still", state: "done", output: { images: [{ url: "https://v3.fal.media/s1.jpg" }, { url: "https://v3.fal.media/s2.jpg" }] } }];
    const r = await runTake(take({ engine: "broll", script: "" }), twin, withRun(api.run), { onStep: () => {} }, undefined, from);
    expect(api.calls.map((c) => c.kind)).toEqual(["broll"]);
    expect(r.pickedStill).toBe(1);
  });
});

describe("your pick: a human checkpoint before the video is paid", () => {
  const estimate = (t: TakeSpec) => estimateTake({ engine: t.engine, identity: t.identity, seconds: t.seconds, spokenChars: 40, voice: "eleven", stills: t.stills, transcribe: false }, PRICES_RECORDED);

  it("stops a one-take-from-a-still after the stills: nothing after them is submitted", async () => {
    const api = fakeApi();
    const events: BatchEvent[] = [];
    const t = take({ id: "tue", engine: "one-take-still" });
    const out = await runBatch([t], twin, { ...withRun(api.run), waitForPick: true }, (e) => events.push(e));
    expect(out).toEqual({ tue: "pick" });
    expect(api.calls.map((c) => c.kind)).toEqual(["still"]);
    expect(events.find((e) => e.type === "take-pick")).toMatchObject({ result: { pickedStill: null, stillChecks: [{ similarity: 0.7 }, { similarity: 0.8 }] } });
    // The still step carries the recommendation; the rest is listed, waiting.
    const steps = events.filter((e): e is Extract<BatchEvent, { type: "step" }> => e.type === "step");
    expect(steps.filter((e) => e.index === 0).at(-1)?.step).toMatchObject({ state: "done", pick: 1 });
    expect(steps.filter((e) => e.index === 1).map((e) => e.step.state)).toEqual(["waiting"]);
  });

  it("films the still you chose, reusing the stills (no second still job)", async () => {
    const api = fakeApi();
    const from: StepRecord[] = [
      { kind: "still", state: "done", output: { images: [{ url: "https://v3.fal.media/s1.jpg" }, { url: "https://v3.fal.media/s2.jpg" }] }, checks: [{ faces: 1, similarity: 0.7 }, { faces: 1, similarity: 0.8 }], threshold: 0.55, pick: 1, chosen: 0 },
      { kind: "muse-i2v", state: "waiting" },
    ];
    const r = await runTake(take({ engine: "one-take-still" }), { ...twin, transcribe: false }, { ...withRun(api.run), waitForPick: true }, { onStep: () => {} }, undefined, from);
    expect(api.calls.map((c) => c.kind)).toEqual(["muse-i2v"]);
    expect(api.calls[0]).toMatchObject({ imageUrl: "https://v3.fal.media/s1.jpg" });
    expect(r.pickedStill).toBe(0);
  });

  it("never films a crossed-out still, even when it's the one you chose", async () => {
    const api = fakeApi();
    const from: StepRecord[] = [{ kind: "still", state: "done", output: { images: [{ url: "https://v3.fal.media/s1.jpg" }, { url: "https://v3.fal.media/s2.jpg" }] }, checks: [{ faces: 2, similarity: 0.81 }, { faces: 1, similarity: 0.62 }], threshold: 0.55, pick: 1, chosen: 0 }];
    await expect(runTake(take({ engine: "one-take-still" }), twin, withRun(api.run), { onStep: () => {} }, undefined, from)).rejects.toThrow(/#1 failed the likeness check/);
    expect(api.calls).toHaveLength(0);
  });

  it("auto-film skips the pause when a still passes; b-roll and one take never pause", async () => {
    const api = fakeApi();
    const out = await runBatch([take({ id: "a", engine: "one-take-still" }), take({ id: "b", engine: "broll", script: "" }), take({ id: "c", engine: "one-take" })], twin, withRun(api.run), () => {});
    expect(out).toEqual({ a: "done", b: "done", c: "done" });
    const paused = await runBatch([take({ id: "b", engine: "broll", script: "" }), take({ id: "c", engine: "one-take" })], twin, { ...withRun(fakeApi().run), waitForPick: true }, () => {});
    expect(paused).toEqual({ b: "done", c: "done" });
  });

  it("keeps the take's full estimate reserved under the cap while it waits for you", async () => {
    const api = fakeApi();
    const events: BatchEvent[] = [];
    const a = take({ id: "a", engine: "one-take-still", seconds: 10 });
    const b = take({ id: "b", engine: "one-take", seconds: 10 });
    // a = 3 × $0.13 + 10 s × $0.04 = $0.79; b = $0.40. Cap $1.00: b would cross it once a's video is counted.
    const out = await runBatch([a, b], twin, { ...withRun(api.run), waitForPick: true }, (e) => events.push(e), undefined, { cap: 1, estimate });
    expect(out).toEqual({ a: "pick", b: "not-run" });
    expect(events.at(-1)).toMatchObject({ type: "batch-stopped", code: "cap", takeId: "b" });
  });

  it("only engines that pause say so: an engine summary mentions the pick iff it stops for it", () => {
    for (const e of ENGINES) expect(/\bpick\b|approve/i.test(e.summary), e.id).toBe(pausesForPick(e.id));
  });
});

describe("spend cap on a resume", () => {
  const estimate = (t: TakeSpec) => estimateTake({ engine: t.engine, identity: t.identity, seconds: t.seconds, spokenChars: 40, voice: "eleven", stills: t.stills, transcribe: false }, PRICES_RECORDED);
  const stillDone: StepRecord = { kind: "still", state: "done", output: { images: [{ url: "https://v3.fal.media/s1.jpg" }, { url: "https://v3.fal.media/s2.jpg" }] }, checks: [{ faces: 1, similarity: 0.7 }, { faces: 1, similarity: 0.8 }], threshold: 0.55, pick: 1 };

  it("doesn't submit the video when the take's total would cross the cap, counting the stills already paid", async () => {
    const api = fakeApi();
    const events: BatchEvent[] = [];
    const t = take({ id: "t", engine: "one-take-still", seconds: 10 });
    // Stills $0.39 already paid + video $0.40 = $0.79 > $0.50.
    const out = await runBatch([t], { ...twin, transcribe: false }, withRun(api.run), (e) => events.push(e), undefined, { cap: 0.5, estimate, from: { t: [stillDone, { kind: "muse-i2v", state: "waiting" }] } });
    expect(api.calls).toHaveLength(0);
    expect(out).toEqual({ t: "not-run" });
    expect(events.at(-1)).toMatchObject({ type: "batch-stopped", code: "cap", reason: expect.stringMatching(/the rest of this take \(≈\$0\.40\).*Nothing new was submitted/) });
  });

  it("still polls what fal.ai already has (free), then submits nothing new", async () => {
    const api = fakeApi();
    const resumed: string[] = [];
    const resume: ResumeJob = async (kind, s) => {
      resumed.push(`${kind}:${s.requestId}`);
      return { output: { audio: { url: "https://v3.fal.media/voice.mp3", seconds: 4 } }, cost: null };
    };
    const events: BatchEvent[] = [];
    const t = take({ id: "t", engine: "studio" });
    const from: StepRecord[] = [stillDone, { kind: "tts", state: "running", submitted: { endpoint: "x" as never, requestId: "tts-1", prompt: null, promptSource: null } }, { kind: "lipsync", state: "waiting" }];
    const out = await runBatch([t], { ...twin, transcribe: false }, { ...withRun(api.run), resume }, (e) => events.push(e), undefined, { cap: 0.5, estimate, from: { t: from } });
    expect(resumed).toEqual(["tts:tts-1"]);
    expect(api.calls).toHaveLength(0);
    expect(out).toEqual({ t: "not-run" });
    expect(events.at(-1)).toMatchObject({ type: "batch-stopped", code: "cap" });
  });

  it("fitUnderCap: how many takes, in order, the cap lets through", () => {
    expect(fitUnderCap([1.23, 0.79, 0.78, 0.16], 1.5)).toBe(1);
    expect(fitUnderCap([1.23, 0.79], null)).toBe(2);
    expect(fitUnderCap([0.5, 0.5], 1)).toBe(2);
    expect(fitUnderCap([2], 1)).toBe(0);
  });
});

describe("runBatch", () => {
  const deps = (api: ReturnType<typeof fakeApi>) => withRun(api.run);

  it("runs takes one after another", async () => {
    const api = fakeApi();
    let running = 0;
    let most = 0;
    const run: RunJob = async (i, h) => {
      running++;
      most = Math.max(most, running);
      try {
        return await api.run(i, h);
      } finally {
        running--;
      }
    };
    const out = await runBatch([take({ id: "a" }), take({ id: "b", engine: "one-take" })], twin, withRun(run), () => {});
    expect(out).toEqual({ a: "done", b: "done" });
    expect(most).toBe(1);
  });

  it("goes on after an ordinary failure", async () => {
    const api = fakeApi({ lipsync: Object.assign(new Error("HeyGen failed"), { code: "model_error" }) });
    const events: BatchEvent[] = [];
    const out = await runBatch([take({ id: "a" }), take({ id: "b", engine: "one-take" })], twin, deps(api), (e) => events.push(e));
    expect(out).toEqual({ a: "failed", b: "done" });
    expect(events).toContainEqual({ type: "take-failed", takeId: "a", error: "HeyGen failed" });
  });

  it("stops at a failure every next take would hit too (no credit)", async () => {
    const api = fakeApi({ still: Object.assign(new Error("No credit left on this fal.ai key."), { code: "no_credit" }) });
    const events: BatchEvent[] = [];
    const out = await runBatch([take({ id: "a" }), take({ id: "b" }), take({ id: "c" })], twin, deps(api), (e) => events.push(e));
    expect(out).toEqual({ a: "failed", b: "not-run", c: "not-run" });
    expect(events.at(-1)).toEqual({ type: "batch-stopped", code: "fatal", reason: "No credit left on this fal.ai key." });
    expect(api.calls).toHaveLength(1);
  });

  it("cancels the running take and leaves the rest", async () => {
    const controller = new AbortController();
    const api = fakeApi();
    const run: RunJob = async (i, h) => {
      if (i.kind === "tts") controller.abort();
      return api.run(i, h);
    };
    const events: BatchEvent[] = [];
    const out = await runBatch([take({ id: "a" }), take({ id: "b" })], twin, withRun(run), (e) => events.push(e), controller.signal);
    expect(out).toEqual({ a: "cancelled", b: "not-run" });
    expect(events.at(-1)).toEqual({ type: "batch-stopped", code: "cancelled", reason: "Cancelled." });
  });
});
