import { describe, expect, it } from "vitest";
import type { JobOutput } from "./jobs";
import { DROPPED, committedBefore, ledger, ledgerRow, startWeek } from "./ledger";
import { runBatch, type BatchEvent, type RunJob, type StepRecord, type TwinContext } from "./pipeline";
import { TWIN as twin, week as testWeek } from "@/test/week";
import { batchPlan, byDay, shootable, startShoot, takeEstimate, type Take } from "./takes";

const est = (t: Take) => takeEstimate(t, twin, { demo: true });
/** "$2.39" as a regular expression. */
const usd = (n: number) => `\\$${n.toFixed(2).replace(".", "\\.")}`;
const ctx: TwinContext = {
  referenceUrls: ["https://v3.fal.media/a.jpg"],
  voiceSampleUrl: null,
  loraUrl: null,
  loraTrigger: "sosie_twin",
  locks: [],
  subject: "man",
  voice: { engine: "eleven", voiceId: "Liam" },
  language: "fr",
  transcribe: false,
};

/** A fake fal.ai that reports no cost (like the demo): the ledger falls back to the estimates. */
function fakeApi() {
  const calls: string[] = [];
  const run: RunJob = async (input, hooks) => {
    calls.push(input.kind);
    hooks.onSubmitted?.({ endpoint: "x" as never, requestId: `r${calls.length}`, prompt: null, promptSource: null });
    const out: Record<string, JobOutput> = {
      still: { images: [{ url: "https://v3.fal.media/s1.jpg" }, { url: "https://v3.fal.media/s2.jpg" }, { url: "https://v3.fal.media/s3.jpg" }] },
      tts: { audio: { url: "https://v3.fal.media/v.mp3", seconds: 10 } },
    };
    return { output: out[input.kind] ?? { video: { url: "https://v3.fal.media/v.mp4", seconds: 5 } }, cost: null };
  };
  return { run, calls };
}

/**
 * What the studio does around runBatch (useBatch.run), in plain code: the cap counts
 * from the week's ledger, the takes are queued, and each event lands on its take.
 */
async function shoot(week: { takes: Take[] }, list: Take[], cap: number | null, api: ReturnType<typeof fakeApi>, mode: { resume: boolean } = { resume: false }) {
  const ids = new Set(list.map((t) => t.id));
  const committed = committedBefore(ledger(week.takes, est, cap), ids);
  week.takes = startShoot(week.takes, list, mode, twin, est);
  const from = mode.resume ? Object.fromEntries(list.map((t) => [t.id, t.steps])) : {};
  const events: BatchEvent[] = [];
  const patch = (id: string, fn: (t: Take) => Take) => (week.takes = week.takes.map((t) => (t.id === id ? fn(t) : t)));
  const out = await runBatch(
    byDay(list),
    ctx,
    { run: api.run, screenStills: async () => ({ checks: [0.7, 0.8, 0.6].map((similarity) => ({ faces: 1, similarity })), threshold: 0.55 }), waitForPick: true },
    (e) => {
      events.push(e);
      if (e.type === "step")
        patch(e.takeId, (t) => {
          const steps = [...t.steps];
          steps[e.index] = e.step;
          return { ...t, steps };
        });
      if (e.type === "take-done") patch(e.takeId, (t) => ({ ...t, status: "done", result: e.result }));
      if (e.type === "take-pick") patch(e.takeId, (t) => ({ ...t, status: "pick", result: e.result }));
    },
    undefined,
    { cap, committed, estimate: (s) => est(week.takes.find((t) => t.id === s.id)!), from },
  );
  // A take that didn't run goes back where it was (useBatch's `settled`).
  const before = new Map(list.map((t) => [t.id, t.status]));
  week.takes = week.takes.map((t) => (out[t.id] === "not-run" ? { ...t, status: before.get(t.id) === "pick" ? "pick" : "draft" } : t));
  return { out, events };
}

const filmChoice = (t: Take, still: number): Take => ({ ...t, steps: t.steps.map((s): StepRecord => (s.kind === "still" ? { ...s, chosen: still } : s)) });
const byId = (week: { takes: Take[] }, id: string) => week.takes.find((t) => t.id === id)!;

describe("the ledger", () => {
  it("counts what fal.ai has, at its reported cost or the estimate; a pick holds what filming costs", () => {
    const [mon] = testWeek();
    const e = est(mon);
    const stills = e.lines.find((l) => l.step === "still")!.usd;
    const atPick: Take = { ...mon, status: "pick", steps: [{ kind: "still", state: "done", output: {} }, { kind: "tts", state: "waiting" }, { kind: "lipsync", state: "waiting" }] };
    expect(ledgerRow(atPick, e)).toMatchObject({ spent: stills, reserved: Math.round((e.total - stills) * 10_000) / 10_000, notSpent: 0 });
    const reported: Take = { ...atPick, steps: [{ kind: "still", state: "done", output: {}, cost: 0.5 }, ...atPick.steps.slice(1)] };
    expect(ledgerRow(reported, e)).toMatchObject({ spent: 0.5, steps: [{ kind: "still", usd: 0.5, reported: true }] });
    // A submitted step is paid even before it finishes; a waiting one isn't.
    const running: Take = { ...mon, status: "shooting", steps: [{ kind: "still", state: "running", submitted: { endpoint: "x" as never, requestId: "r", prompt: null, promptSource: null } }] };
    expect(ledgerRow(running, e).spent).toBe(stills);
  });

  it("calls a dropped take dropped and a held one held, with what each didn't spend", () => {
    const [, tue] = testWeek();
    const steps: StepRecord[] = [{ kind: "still", state: "done", output: {} }, { kind: "muse-i2v", state: "skipped" }];
    const video = est(tue).lines.find((l) => l.step === "muse-i2v")!.usd;
    expect(ledgerRow({ ...tue, status: "held", steps, error: DROPPED }, est(tue))).toMatchObject({ notSpent: video, why: "dropped" });
    expect(ledgerRow({ ...tue, status: "held", steps, error: "None of the 3 stills…" }, est(tue))).toMatchObject({ notSpent: video, why: "held" });
  });

  it("left = cap − spent − reserved; a removed take's spend stays in the week", () => {
    const [mon] = testWeek();
    const atPick: Take = { ...mon, status: "pick", steps: [{ kind: "still", state: "done", output: {} }, { kind: "tts", state: "waiting" }, { kind: "lipsync", state: "waiting" }] };
    const l = ledger([atPick], est, 3, 0.16);
    expect(l.spent).toBeCloseTo(0.39 + 0.16, 4);
    expect(l.left).toBeCloseTo(3 - l.spent - l.reserved, 4);
    expect(ledger([atPick], est, null).left).toBeNull();
  });
});

describe("the cap is a budget for the week, not a limit per click", () => {
  it("$1.60: Shoot stops Mon at your pick, Film #2 fits, then the next Shoot refuses Tue", async () => {
    const week = { takes: testWeek() };
    const api = fakeApi();
    const mon = est(byId(week, "office-studio")).total;
    const tue = est(byId(week, "office-one-take")).total;
    expect(mon).toBeLessThan(1.6);
    expect(mon + tue).toBeGreaterThan(1.6);

    // 1. "Shoot 1 of 5": Mon (Studio) stops at its pick; Tue would cross $1.60.
    const first = await shoot(week, byDay(shootable(week.takes)), 1.6, api);
    expect(first.out).toMatchObject({ "office-studio": "pick", "office-one-take": "not-run" });
    expect(api.calls).toEqual(["still"]);

    // 2. Film #2 on Mon: the stills are spent, the rest was reserved: Mon ≤ $1.60.
    const filmed = await shoot(week, [filmChoice(byId(week, "office-studio"), 1)], 1.6, api, { resume: true });
    expect(filmed.out).toEqual({ "office-studio": "done" });
    expect(api.calls).toEqual(["still", "tts", "lipsync"]);
    expect(ledger(week.takes, est, 1.6).spent).toBeCloseTo(mon, 4);

    // 3. "Shoot 4 remaining" starts from what Mon spent: Tue would take the week over.
    const plan = batchPlan(week.takes, (t) => est(t).total, 1.6, { committed: committedBefore(ledger(week.takes, est, 1.6), new Set()) });
    expect(plan.run).toEqual([]);
    const second = await shoot(week, byDay(shootable(week.takes)), 1.6, api);
    expect(second.out["office-one-take"]).toBe("not-run");
    expect(second.events.at(-1)).toMatchObject({ type: "batch-stopped", code: "cap", takeId: "office-one-take", reason: expect.stringMatching(new RegExp(`^Over your \\$1\\.60 cap: .*week to ≈${usd(mon + tue)}`)) });
    expect(api.calls).toEqual(["still", "tts", "lipsync"]);
  });

  it("Film after a pick is refused when the week has spent the rest since", async () => {
    const week = { takes: testWeek() };
    const api = fakeApi();
    // Tue stops at its pick ($0.39 of stills spent); Sun is shot ($0.32); then the cap is set to $1.30.
    await shoot(week, [byId(week, "office-one-take")], null, api);
    await shoot(week, [byId(week, "sofa")], null, api);
    expect(byId(week, "office-one-take").status).toBe("pick");
    const film = await shoot(week, [filmChoice(byId(week, "office-one-take"), 1)], 1.3, api, { resume: true });
    // $0.39 + $0.32 spent, + $0.80 of video = $1.51 > $1.30. Per click it would have been $1.19.
    expect(film.out).toEqual({ "office-one-take": "not-run" });
    expect(film.events.at(-1)).toMatchObject({ type: "batch-stopped", code: "cap", reason: expect.stringMatching(/this take \(≈\$0\.80\) would bring the week to ≈\$1\.51/) });
    expect(api.calls).toEqual(["still", "muse-r2v"]);
  });

  it("a reshoot pays again and the ledger keeps both; New week starts it from zero", async () => {
    const week = { takes: testWeek() };
    const api = fakeApi();
    await shoot(week, [byId(week, "sofa")], null, api);
    await shoot(week, [byId(week, "sofa")], null, api);
    expect(byId(week, "sofa").spentEarlier).toBeCloseTo(0.32, 4);
    expect(ledger(week.takes, est, null).spent).toBeCloseTo(0.64, 4);
    const next = startWeek(week.takes, est);
    expect(ledger(next, est, 1).spent).toBe(0);
    expect(ledger(next, est, 1).left).toBe(1);
  });
});
