import { describe, expect, it } from "vitest";
import { ORIGIN, PRESET, PRESET_LORA } from "@/test/preset-fixture";
import { presetTakes, presetTwin, publicPath } from "./demo";
import { demoFilmCheck, demoRepair, demoReplayCheck, recordedScenes } from "./demo-check";
import { twinContext } from "./twin";

const ctx = twinContext(presetTwin(PRESET), true, ORIGIN);
const takes = presetTakes(PRESET);
const studio = takes.find((t) => t.engine === "studio")!;
const oneTake = takes.find((t) => t.engine === "one-take")!;
const broll = takes.find((t) => t.engine === "broll")!;
const office = (i: number) => ORIGIN + publicPath(PRESET.stills.find((s) => s.id === "office")!.files[i]);

describe("demoReplayCheck", () => {
  it("replays the takes of the preset's week as they are", () => {
    // Studio stops at your pick, then films the still the run filmed.
    expect(demoReplayCheck(PRESET, studio, ctx)).toEqual({ ok: true });
    expect(demoReplayCheck(PRESET, oneTake, ctx)).toEqual({ ok: true });
    expect(demoReplayCheck(PRESET, broll, ctx)).toEqual({ ok: true });
    expect(demoReplayCheck(PRESET, studio, ctx, { autoFilm: true })).toEqual({ ok: true });
  });

  it("replays LoRA stills and stops at your pick: the run never filmed them", () => {
    const lctx = twinContext(presetTwin(PRESET_LORA), true, ORIGIN);
    const take = { ...presetTakes(PRESET_LORA).find((t) => t.engine === "studio")!, identity: "lora" as const, sceneId: "cafe-terrace", stills: 2 };
    expect(demoReplayCheck(PRESET_LORA, take, lctx)).toEqual({ ok: true, atPick: true });
    // Auto-filmed, the same words reach the voice, but no lip-sync was ever made of a LoRA still.
    expect(demoReplayCheck(PRESET_LORA, take, lctx, { autoFilm: true })).toMatchObject({ ok: false, step: "lipsync" });
  });

  it("at your pick, films only the still the run filmed", () => {
    expect(demoFilmCheck(PRESET, studio, ctx, office(0))).toEqual({ ok: true });
    expect(demoFilmCheck(PRESET, studio, ctx, office(1))).toMatchObject({ ok: false, reason: expect.stringMatching(/home office desk still #1/) });
  });

  it("says before shooting that the kitchen isn't in the preset", () => {
    expect(demoReplayCheck(PRESET, { ...oneTake, sceneId: "kitchen" }, ctx)).toEqual({ ok: false, step: "muse-r2v", reason: "The preset's direct clip is the sofa selfie only." });
  });

  it("catches a mismatch further down the chain (edited words reach the voice step)", () => {
    expect(demoReplayCheck(PRESET, { ...studio, script: "Something else." }, ctx)).toMatchObject({ ok: false, step: "tts" });
  });

  it("lists the scenes the preset has for a take", () => {
    expect(recordedScenes(PRESET, oneTake, ctx)).toEqual(["sofa-selfie"]);
    expect(recordedScenes(PRESET, broll, ctx)).toEqual(["cafe-terrace"]);
    expect(recordedScenes(PRESET, studio, ctx)).toEqual(["home-office"]);
  });
});

describe("demoRepair", () => {
  it("offers the preset's scene when only the scene changed", () => {
    const r = demoRepair(PRESET, { ...oneTake, sceneId: "kitchen" }, ctx);
    expect(r).toEqual({ label: "Back to the preset's scene (Sofa selfie)", patch: { sceneId: "sofa-selfie", customScene: undefined } });
    expect(demoReplayCheck(PRESET, { ...oneTake, sceneId: "kitchen", ...r!.patch }, ctx).ok).toBe(true);
  });

  it("restores the preset's take when more than the scene changed", () => {
    const changed = { ...studio, script: "Something else.", sceneId: "gym" };
    const r = demoRepair(PRESET, changed, ctx);
    expect(r?.label).toBe("Restore the preset's take");
    expect(demoReplayCheck(PRESET, { ...changed, ...r!.patch }, ctx).ok).toBe(true);
  });

  it("has nothing to repair on a replayable take", () => {
    expect(demoRepair(PRESET, oneTake, ctx)).toBeNull();
  });
});
