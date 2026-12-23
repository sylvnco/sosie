import { describe, expect, it, vi } from "vitest";
import { LIB, fakeApi, makePreset } from "@/test/preset-fixture";
import { OUT_RUN, formatPlan, main, parseArgs, planPreset } from "../../tools/make-demo-preset.mjs";
import { MODELS, PRICES } from "./catalog";
import { PresetRunSchema, presetMedia, presetTakes, presetTwin } from "./demo";
import { demoReplayCheck } from "./demo-check";
import { twinContext } from "./twin";

describe("pnpm demo:make: the plan", () => {
  const plan = planPreset({ lora: false, broll: true }, LIB);

  it("lists every paid call with its estimate, and the total is their sum", () => {
    expect(plan.calls).toHaveLength(18);
    expect(plan.calls.filter((c) => c.endpoint === MODELS.stillRefs)).toHaveLength(13);
    expect(plan.totalUsd).toBeCloseTo(plan.calls.reduce((a, c) => a + c.usd, 0), 4);
    // 12 photos and 5 stills at $0.13, the voice, ~11.5 s of HeyGen, 6 s of Muse, 5 s of Kling.
    expect(plan.totalUsd).toBeGreaterThan(4);
    expect(plan.totalUsd).toBeLessThan(5);
    expect(plan.pricesAsOf).toBe(PRICES.asOf);
  });

  it("--lora adds the training ($6.00) and two LoRA stills; --no-broll drops Kling and the café stills", () => {
    const lora = planPreset({ lora: true, broll: true }, LIB);
    expect(lora.calls.find((c) => c.id === "lora")).toMatchObject({ endpoint: MODELS.loraTrainer, usd: 6 });
    expect(lora.totalUsd).toBeCloseTo(plan.totalUsd + 6 + 2 * 1.1 * 0.035, 4);
    const noBroll = planPreset({ lora: false, broll: false }, LIB);
    expect(noBroll.calls.map((c) => c.id)).not.toContain("video-broll");
    expect(noBroll.calls.map((c) => c.id)).not.toContain("still-cafe");
    expect(noBroll.takes.map((t) => t.engine)).toEqual(["studio", "one-take"]);
  });

  it("prints the plan and the estimated total before anything runs", () => {
    const text = formatPlan(plan);
    expect(text).toMatch(/18 calls to fal\.ai/);
    expect(text).toContain(`Estimated total: $${plan.totalUsd.toFixed(2)}`);
    expect(text).toContain(MODELS.lipsync);
  });
});

describe("pnpm demo:make: the run", () => {
  it("writes a run.json the app accepts, last, after every file", async () => {
    const { run, saved, calls } = await makePreset();
    expect(PresetRunSchema.safeParse(run).success).toBe(true);
    const files = [...saved.keys()];
    expect(files.at(-1)).toBe(OUT_RUN);
    // Every file the preset names was saved, under public/demo-preset.
    for (const m of presetMedia(run)) expect(saved.has(`public${m}`), m).toBe(true);
    expect(files.slice(0, -1).every((f) => f.startsWith("public/demo-preset/"))).toBe(true);
    expect(calls).toHaveLength(18);
    expect(run.totals.calls).toBe(18);
    expect(JSON.parse(saved.get(OUT_RUN) as string)).toEqual(run);
  });

  it("records the exact request of each call: endpoint, input, prompt", async () => {
    const { run, calls } = await makePreset();
    const lipsync = run.talkingVideos.find((v) => v.kind === "lipsync")!;
    const sent = calls.find((c) => c.endpoint === MODELS.lipsync)!;
    expect(lipsync.input).toEqual(sent.input);
    expect(lipsync.prompt).toBe(sent.input.motion_prompt);
    const office = run.stills.find((s) => s.id === "office")!;
    expect(calls.find((c) => c.input.prompt === office.prompt)?.input.num_images).toBe(3);
    // Photo 02 onwards are edits of the face.
    const face = calls[0];
    expect(face.endpoint).toBe("google/nano-banana-3");
    expect(calls[1].input.image_urls).toHaveLength(1);
  });

  it("records the cost fal.ai reported (usage.cost) when it did, and null otherwise; the estimate always", async () => {
    const { run } = await makePreset({}, { [MODELS.lipsync]: 1.18, [MODELS.stillRefs]: 0.13 });
    expect(run.talkingVideos.find((v) => v.kind === "lipsync")!.costUsd).toBe(1.18);
    expect(run.talkingVideos.find((v) => v.kind === "muse-r2v")!.costUsd).toBeNull();
    expect(run.voice!.costUsd).toBeNull();
    expect(run.dataset.photos[1].costUsd).toBe(0.13);
    // Photo 01 is the face, from the text-to-image endpoint, which reported nothing here.
    expect(run.dataset.photos[0].costUsd).toBeNull();
    for (const p of run.dataset.photos) expect(p.estimatedCostUsd).toBeCloseTo(0.13, 4);
    expect(run.totals.reportedCalls).toBe(1 + 11 + 2);
    expect(run.totals.reportedUsd).toBeCloseTo(1.18 + 13 * 0.13, 4);
    expect(run.totals.estimatedUsd).toBeCloseTo(planPreset({ lora: false, broll: true }, LIB).totalUsd, 4);
  });

  it("every take of the preset replays as the app shoots it", async () => {
    for (const opts of [{}, { lora: true }, { broll: false }]) {
      const { run } = await makePreset(opts);
      const ctx = twinContext(presetTwin(run), true, "http://localhost:3000");
      for (const t of presetTakes(run)) expect(demoReplayCheck(run, t, ctx), `${JSON.stringify(opts)} ${t.id}`).toEqual({ ok: true });
    }
  });

  it("with --lora, uploads the dataset under the name the demo recognises and records the training", async () => {
    const { run, uploads } = await makePreset({ lora: true });
    expect(uploads).toEqual([LIB.DEMO_DATASET_NAME]);
    expect(run.lora).toMatchObject({ endpoint: MODELS.loraTrainer, input: { trigger_phrase: "sosie_demo", steps: 2500 }, weightsShipped: false });
    expect(run.stills.find((s) => s.identity === "lora")).toMatchObject({ endpoint: MODELS.stillLora, files: [expect.any(String), expect.any(String)], recordedPick: null });
  });

  it("stops without a run.json when a call fails half-way", async () => {
    const fake = fakeApi();
    const run = fake.api.run;
    fake.api.run = async (endpoint, input) => {
      if (endpoint === MODELS.museReference) throw new Error("Muse is down");
      return run(endpoint, input);
    };
    const { executePlan } = await import("../../tools/make-demo-preset.mjs");
    await expect(executePlan(planPreset({ lora: false, broll: true }, LIB), fake.api, LIB)).rejects.toThrow("Muse is down");
    expect(fake.saved.has(OUT_RUN)).toBe(false);
  });
});

describe("pnpm demo:make: the command line", () => {
  it("reads its options and refuses unknown ones", () => {
    expect(parseArgs([])).toEqual({ dryRun: false, yes: false, lora: false, broll: true, help: false });
    expect(parseArgs(["--dry-run", "--lora", "--no-broll"])).toMatchObject({ dryRun: true, lora: true, broll: false });
    expect(() => parseArgs(["--yess"])).toThrow(/Unknown option --yess/);
  });

  it("--dry-run prints the plan and calls nothing", async () => {
    const out: string[] = [];
    const fake = fakeApi();
    const spy = vi.spyOn(fake.api, "run");
    expect(await main(["--dry-run"], { lib: LIB, api: fake.api, env: {}, out: (s) => out.push(s) })).toBe(0);
    expect(out.join("\n")).toMatch(/Estimated total: \$\d+\.\d\d/);
    expect(out.join("\n")).toMatch(/Dry run: nothing was called/);
    expect(spy).not.toHaveBeenCalled();
  });

  it("without --yes, prints the plan and stops (exit 1) without calling fal.ai", async () => {
    const out: string[] = [];
    const fake = fakeApi();
    const spy = vi.spyOn(fake.api, "run");
    expect(await main([], { lib: LIB, api: fake.api, env: { FAL_KEY: "x" }, out: (s) => out.push(s) })).toBe(1);
    expect(out.join("\n")).toMatch(/Run again with --yes/);
    expect(spy).not.toHaveBeenCalled();
  });

  it("with --yes but no FAL_KEY, says so and calls nothing", async () => {
    const out: string[] = [];
    expect(await main(["--yes"], { lib: LIB, env: {}, root: "/nonexistent", out: (s) => out.push(s) })).toBe(2);
    expect(out.at(-1)).toMatch(/FAL_KEY is not set/);
  });

  it("with --yes, runs the plan against the API it is given", async () => {
    const fake = fakeApi();
    expect(await main(["--yes", "--no-broll"], { lib: LIB, api: fake.api, env: { FAL_KEY: "x" }, out: () => {} })).toBe(0);
    expect(fake.calls).toHaveLength(16);
    expect(fake.saved.has(OUT_RUN)).toBe(true);
  });
});
