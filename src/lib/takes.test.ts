import { describe, expect, it } from "vitest";
import { PRICES } from "./catalog";
import { estimateTake } from "./costs";
import {
  avoidedCost,
  batchPlan,
  byDay,
  capNote,
  costInput,
  fingerprint,
  isRecoverable,
  isStale,
  pendingParts,
  settleAfterReload,
  shootable,
  shootLabel,
  startShoot,
  stillStepLabel,
  takeEstimate,
  takesSchema,
  type Take,
} from "./takes";
import { FRI as fri, MON as mon, SAT as sat, SUN as sun, TUE as tue, TWIN as twin, week as makeWeek } from "@/test/week";

const ORIGIN = "http://localhost:3000";
const schema = takesSchema(() => ORIGIN);
const submitted = { endpoint: "fal-ai/kling-video/v3/pro/image-to-video" as const, requestId: "mock.video-broll.1766440000000", prompt: null, promptSource: null };
const week = makeWeek();

const shot = (over: Partial<Take> = {}): Take => ({
  ...sat,
  status: "done",
  steps: [{ kind: "still", state: "done", output: { images: [{ url: `${ORIGIN}/demo-preset/stills/a.jpg` }] }, checks: [{ faces: 1, similarity: 0.82 }], threshold: 0.55, pick: 0 }],
  result: { video: { url: `${ORIGIN}/demo-preset/videos/broll.mp4`, seconds: 5 }, audio: null, stills: [`${ORIGIN}/demo-preset/stills/a.jpg`], pickedStill: 0, words: null, notes: [] },
  ...over,
});

describe("stored takes", () => {
  it("reads back what it wrote", () => {
    const takes = [shot()];
    expect(schema.parse(JSON.parse(JSON.stringify(takes)))).toEqual(takes);
  });

  it("drops a result whose video isn't on fal.ai or this app, instead of showing it", () => {
    const parsed = schema.parse([shot({ result: { ...shot().result!, video: { url: "https://evil.example/x.mp4", seconds: 5 } } })]);
    expect(parsed[0].result).toBeNull();
    expect(schema.parse([shot({ result: { ...shot().result!, video: { url: "javascript:alert(1)", seconds: 5 } } })])[0].result).toBeNull();
  });

  it("keeps fal.ai CDN results", () => {
    const parsed = schema.parse([shot({ result: { ...shot().result!, video: { url: "https://v3.fal.media/files/x.mp4", seconds: 5 } } })]);
    expect(parsed[0].result?.video?.url).toBe("https://v3.fal.media/files/x.mp4");
  });

  it("drops a step's output pointing elsewhere, and rejects a list that isn't takes", () => {
    const bad = shot({ steps: [{ kind: "still", state: "done", output: { images: [{ url: "https://evil.example/a.jpg" }] } }] });
    expect(schema.parse([bad])[0].steps[0].output).toBeUndefined();
    expect(schema.safeParse([{ id: 1 }]).success).toBe(false);
    expect(schema.safeParse([shot({ steps: [{ kind: "rm -rf" as never, state: "done" }] })]).success).toBe(false);
  });
});

describe("settleAfterReload", () => {
  it("keeps a take with a submitted step, as interrupted, so it can resume without paying twice", () => {
    const running = shot({ status: "shooting", result: null, steps: [shot().steps[0], { kind: "broll", state: "running", submitted }] });
    const [t] = settleAfterReload([running]);
    expect(t.status).toBe("interrupted");
    expect(t.steps[1].submitted).toEqual(submitted);
    expect(isRecoverable(t)).toBe(true);
  });

  it("sends a take that hadn't sent anything back to draft", () => {
    const [t] = settleAfterReload([shot({ status: "queued", result: null, steps: [] })]);
    expect(t).toMatchObject({ status: "draft", steps: [], result: null });
    const [u] = settleAfterReload([shot({ status: "shooting", result: null, steps: [{ kind: "still", state: "queued" }, { kind: "broll", state: "waiting" }] })]);
    expect(u.status).toBe("draft");
  });

  it("leaves finished takes alone", () => {
    const done = shot();
    expect(settleAfterReload([done])[0]).toBe(done);
  });

  it("keeps a take waiting for your pick, with its checked stills, through a reload and a storage round-trip", () => {
    const waiting = shot({ status: "pick", result: null, steps: [shot().steps[0], { kind: "broll", state: "waiting" }] });
    const [t] = settleAfterReload(schema.parse(JSON.parse(JSON.stringify([waiting]))));
    expect(t).toEqual(waiting);
    expect(shootable([t])).toEqual([]);
  });

  it("offers to pick up a take that timed out while fal.ai kept working", () => {
    const t = shot({ status: "failed", steps: [shot().steps[0], { kind: "broll", state: "failed", errorCode: "timeout", submitted }] });
    expect(isRecoverable(t)).toBe(true);
    expect(isRecoverable(shot({ status: "failed", steps: [{ kind: "still", state: "failed", errorCode: "model_error" }] }))).toBe(false);
  });
});

describe("estimates", () => {
  it("prices Studio on the slow end of the speech estimate (a ceiling)", () => {
    // 20 words at 2.5 words/s.
    expect(costInput(mon, twin, false).seconds).toBeCloseTo(8, 1);
  });

  it("uses the same list prices in the demo and in real mode; the demo only skips transcription", () => {
    expect(takeEstimate(tue, twin, { demo: true }).total).toBeCloseTo(estimateTake(costInput(tue, twin, false), PRICES).total);
    expect(takeEstimate(tue, twin, { demo: false }).total).toBeCloseTo(estimateTake(costInput(tue, twin, true), PRICES).total);
    expect(takeEstimate(tue, twin, { demo: false }).total).toBeGreaterThan(takeEstimate(tue, twin, { demo: true }).total);
  });

  it("counts what a held take didn't spend", () => {
    const held = shot({ status: "held", steps: [shot().steps[0], { kind: "broll", state: "skipped" }] });
    // 5 s of Kling at $0.112/s.
    expect(avoidedCost(held, twin, { demo: true })).toBeCloseTo(0.56);
    expect(avoidedCost(shot(), twin, { demo: true })).toBe(0);
  });
});

describe("what a Shoot button may start", () => {
  const est = (t: Take) => takeEstimate(t, twin, { demo: true }).total;
  const usd = (n: number) => `$${n.toFixed(2)}`;

  it("the week's numbers the cap tests rest on", () => {
    // Mon ≈ $1.20 and Tue ≈ $1.19 each fit $1.60 alone, not together; Sun ($0.32) fits after Mon.
    expect(est(mon)).toBeCloseTo(0.39 + 0.0081 + 0.8, 2);
    expect(est(tue)).toBeCloseTo(1.19, 4);
    expect(est(sun)).toBeCloseTo(0.32, 4);
    expect(est(mon) + est(sun)).toBeLessThan(1.6);
    expect(est(mon) + est(tue)).toBeGreaterThan(1.6);
  });

  it("shootable: drafts and dead ends only, never a take that is done, held, at your pick, running or resumable", () => {
    const withStatus = (status: Take["status"], over: Partial<Take> = {}) => ({ ...shot(), status, ...over });
    const list = [
      withStatus("draft", { id: "draft", steps: [], result: null }),
      withStatus("done", { id: "done" }),
      withStatus("held", { id: "held" }),
      withStatus("pick", { id: "pick" }),
      withStatus("shooting", { id: "shooting" }),
      withStatus("queued", { id: "queued" }),
      withStatus("interrupted", { id: "interrupted", steps: [shot().steps[0], { kind: "broll", state: "running", submitted }] }),
      withStatus("failed", { id: "failed-dead", steps: [{ kind: "still", state: "failed", errorCode: "model_error" }] }),
      withStatus("failed", { id: "failed-resumable", steps: [shot().steps[0], { kind: "broll", state: "failed", errorCode: "timeout", submitted }] }),
      withStatus("cancelled", { id: "cancelled", steps: [] }),
    ];
    expect(shootable(list).map((t) => t.id)).toEqual(["draft", "failed-dead", "cancelled"]);
  });

  it("all four shot: nothing to start", () => {
    const done = [mon, tue, sat, sun].map((t) => ({ ...t, status: "done" as const }));
    const plan = batchPlan(done, est, null);
    expect(plan.run).toEqual([]);
    expect(shootLabel(plan)).toBe("Nothing left to shoot");
  });

  it("says what leaves when some are shot: 'Shoot 2 remaining'", () => {
    const plan = batchPlan([{ ...mon, status: "done" }, { ...tue, status: "done" }, sat, sun], est, null);
    expect(plan.run.map((t) => t.id)).toEqual(["cafe-broll", "sofa"]);
    expect(shootLabel(plan)).toBe(`Shoot 2 remaining · ≈${usd(est(sat) + est(sun))}`);
  });

  it("with a $1.60 cap, announces 1 take of 4, at its real price", () => {
    const four = [mon, tue, sat, sun];
    const plan = batchPlan(four, est, 1.6);
    expect(plan.run.map((t) => t.id)).toEqual(["office-studio"]);
    expect(plan.over).toHaveLength(3);
    expect(shootLabel(plan)).toBe(`Shoot 1 of 4 · ≈${usd(est(mon))} (cap $1.60)`);
    expect(shootLabel(batchPlan(four, est, 0.5))).toBe("Over your cap ($0.50)");
    expect(shootLabel(batchPlan(four, est, null))).toMatch(/^Shoot all 4 · ≈\$/);
  });

  it("$1.60 with Mon first: Tue would cross it; Sun fits on its own but is 'not reached', never 'over your cap'", () => {
    const plan = batchPlan(week, est, 1.6);
    expect(plan.over.map((t) => t.day)).toEqual(["Tue", "Fri", "Sat", "Sun"]);
    expect(capNote(plan, "office-one-take")).toBe("would go over your cap: not started");
    expect(capNote(plan, "sofa")).toBe("not reached: the batch stops before Tue");
    expect(capNote(plan, "sofa")).not.toMatch(/over your cap/);
    expect(capNote(plan, "office-studio")).toBeNull();
  });

  it("counts from the week's spend: Mon already spent leaves the rest of $1.60, so Sun is the next to fit", () => {
    const plan = batchPlan([sun], est, 1.6, { committed: est(mon) });
    expect(plan.run.map((t) => t.id)).toEqual(["sofa"]);
    expect(shootLabel(batchPlan([tue], est, 1.6, { committed: est(mon) }))).toBe(`Over your cap: ≈${usd(1.6 - est(mon))} left of $1.60`);
  });

  it("says what still waits for you: Fri at your pick, Sun edited since shot", () => {
    const takes: Take[] = [
      { ...mon, status: "done", shotWith: fingerprint(mon, twin) },
      { ...tue, status: "done", shotWith: fingerprint(tue, twin) },
      { ...sun, status: "done", shotWith: fingerprint(sun, twin), sceneId: "kitchen" },
      { ...sat, status: "done", shotWith: fingerprint(sat, twin) },
      { ...fri, status: "pick", shotWith: fingerprint(fri, twin) },
    ];
    const plan = batchPlan(takes, est, null, { isStale: (t) => isStale(t, twin) });
    expect(plan.candidates).toBe(0);
    expect(plan.awaitingPick.map((t) => t.id)).toEqual(["cafe-still"]);
    expect(plan.stale.map((t) => t.id)).toEqual(["sofa"]);
    expect(pendingParts(plan).map((p) => p.text)).toEqual(["1 waiting for your pick", "1 edited since shot"]);
  });
});

describe("the still step's label on Shoot", () => {
  const base = "3 stills from your photos, 1 kept";
  const step = { kind: "still" as const, state: "done" as const, pick: 1 };
  it("says '#2 recommended' at your pick and '1 kept' only once a still is filmed", () => {
    expect(stillStepLabel(base, { status: "pick", steps: [step], result: null })).toBe("3 stills from your photos · #2 recommended");
    const filmed = { video: { url: "x", seconds: 5 }, audio: null, stills: [], pickedStill: 0, words: null, notes: [] };
    expect(stillStepLabel(base, { status: "done", steps: [step], result: filmed })).toBe("3 stills from your photos · #1 kept");
    expect(stillStepLabel(base, { status: "held", steps: [step], result: { ...filmed, video: null, pickedStill: null } })).toBe(base);
  });
});

describe("startShoot", () => {
  it("a fresh shoot carries what the old steps spent; a resume keeps the steps it's given", () => {
    const est = (t: Take) => takeEstimate(t, twin, { demo: true });
    const s = shot();
    const [fresh] = startShoot([s], [s], { resume: false }, twin, est);
    expect(fresh).toMatchObject({ status: "queued", steps: [], result: null, shotWith: fingerprint(s, twin) });
    expect(fresh.spentEarlier).toBeCloseTo(est(s).lines.find((l) => l.step === "still")!.usd, 4);
    const [resumed] = startShoot([s], [{ ...s, steps: [] }], { resume: true }, twin, est);
    expect(resumed).toMatchObject({ status: "queued", steps: [] });
    expect(resumed.spentEarlier).toBeUndefined();
  });
});

describe("edited since shot", () => {
  const shotSun: Take = { ...sun, status: "done", shotWith: fingerprint(sun, twin) };

  it("a shot take is current until something that drives the generation changes", () => {
    expect(isStale(shotSun, twin)).toBe(false);
    expect(isStale({ ...shotSun, sceneId: "kitchen" }, twin)).toBe(true);
    expect(isStale({ ...shotSun, script: "Hello" }, twin)).toBe(true);
    expect(isStale({ ...shotSun, seconds: 6 }, twin)).toBe(true);
    expect(isStale(shotSun, { ...twin, locks: [] })).toBe(true);
    expect(isStale(shotSun, { ...twin, referenceIds: ["01", "02", "03"] })).toBe(true);
  });

  it("the post caption and title don't change the video", () => {
    expect(isStale({ ...shotSun, caption: "Other", title: "Sunday" }, twin)).toBe(false);
  });

  it("a draft is never stale, and a take shot before fingerprints existed isn't flagged", () => {
    expect(isStale({ ...sun, sceneId: "kitchen", shotWith: fingerprint(sun, twin) }, twin)).toBe(false);
    expect(isStale({ ...shotSun, shotWith: undefined, sceneId: "kitchen" }, twin)).toBe(false);
  });

  it("is stored and read back", () => {
    expect(schema.parse(JSON.parse(JSON.stringify([shotSun])))[0].shotWith).toBe(shotSun.shotWith);
  });
});

describe("byDay", () => {
  it("lays a week out Monday first", () => {
    expect(byDay([sun, sat, mon, fri, tue]).map((t) => t.day)).toEqual(["Mon", "Tue", "Fri", "Sat", "Sun"]);
    expect(byDay([{ day: "Sun" }, { day: "?" }, { day: "Mon" }]).map((t) => t.day)).toEqual(["Mon", "Sun", "?"]);
  });
});
