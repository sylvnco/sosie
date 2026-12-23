import { describe, expect, it } from "vitest";
import { ORIGIN as O, PRESET, PRESET_LORA } from "@/test/preset-fixture";
import { DEMO_DATASET_NAME, PresetRunSchema, matchRecording, presetKey, presetMedia, presetTakes, presetTwin, publicPath } from "./demo";
import type { JobInput } from "./jobs";
import { inputFor } from "./pipeline";
import { buildStillPrompt } from "./prompts";
import { twinContext } from "./twin";

const twin = presetTwin(PRESET);
const ctx = twinContext(twin, true, O);
const abs = (file: string) => O + publicPath(file);
const hit = (input: JobInput, run = PRESET) => {
  const m = matchRecording(run, input);
  return m.ok ? m.recording.id : `miss: ${m.reason}`;
};
const takes = presetTakes(PRESET);
const studio = takes.find((t) => t.engine === "studio")!;
const oneTake = takes.find((t) => t.engine === "one-take")!;
const broll = takes.find((t) => t.engine === "broll")!;
const office = PRESET.stills.find((s) => s.id === "office")!;
const cafe = PRESET.stills.find((s) => s.id === "cafe")!;

describe("the preset run", () => {
  it("is fictional, and every file it names is under public/demo-preset", () => {
    expect(PRESET.fictional).toBe(true);
    const media = presetMedia(PRESET);
    expect(media.length).toBeGreaterThan(10);
    for (const m of media) expect(m).toMatch(/^\/demo-preset\//);
  });

  it("refuses a file outside public/demo-preset", () => {
    const bad = structuredClone(PRESET);
    bad.face.file = "public/demo/photos/01.jpg";
    expect(PresetRunSchema.safeParse(bad).success).toBe(false);
    bad.face.file = "public/demo-preset/../demo/01.jpg";
    expect(PresetRunSchema.safeParse(bad).success).toBe(false);
  });

  it("becomes a twin of the preset's photos and locks, flagged as the demo", () => {
    expect(twin.demo).toBe(true);
    expect(twin.photos).toHaveLength(PRESET.dataset.photos.length);
    expect(twin.referenceIds).toEqual(PRESET.dataset.bestReferences);
    expect(twin.locks).toEqual(PRESET.person.identityLocks);
    expect(twin.voice).toEqual({ kind: "preset", voiceId: PRESET.voice!.voice });
    expect(twin.lora).toBeNull();
    expect(presetTwin(PRESET_LORA).lora).toMatchObject({ url: null, trigger: PRESET_LORA.person.trigger, recorded: true });
  });

  it("its captions are written by hand and labelled so", () => {
    expect(takes.every((t) => t.captionSource === "demo" && t.status === "draft")).toBe(true);
  });

  it("a regenerated preset gets another key (its own stored demo)", () => {
    const other = structuredClone(PRESET);
    other.date = "2027-01-01";
    expect(presetKey(other)).not.toBe(presetKey(PRESET));
    expect(presetKey(structuredClone(PRESET))).toBe(presetKey(PRESET));
  });

  it("Sosie's still prompt rebuilds the recorded one word for word", () => {
    expect(buildStillPrompt({ subject: PRESET.person.subject, locks: PRESET.person.identityLocks, sceneId: "home-office" })).toBe(office.prompt);
  });
});

describe("matchRecording", () => {
  const still = abs(office.files[0]);
  const voice = abs(PRESET.voice!.file);

  it("replays every step of the preset's takes, as the app builds them", () => {
    expect(hit(inputFor("still", studio, ctx, {}))).toBe("still-office");
    expect(hit(inputFor("tts", studio, ctx, {}))).toBe("voice");
    expect(hit(inputFor("lipsync", studio, ctx, { still, audio: voice }))).toBe("video-studio");
    expect(hit(inputFor("muse-r2v", oneTake, ctx, {}))).toBe("video-one-take");
    expect(hit(inputFor("still", broll, ctx, {}))).toBe("still-cafe");
    expect(hit(inputFor("broll", broll, ctx, { still: abs(cafe.files[0]) }))).toBe("video-broll");
  });

  it("replays the training only when the preset has one", () => {
    const train: JobInput = { kind: "lora-train", zipUrl: `https://example.invalid/mock-upload/x/${DEMO_DATASET_NAME}`, trigger: PRESET.person.trigger, steps: 2500 };
    expect(hit(train)).toMatch(/^miss: .*--lora/);
    expect(hit(train, PRESET_LORA)).toBe("lora");
    expect(hit({ ...train, zipUrl: "https://example.invalid/mock-upload/x/mine.zip" }, PRESET_LORA)).toMatch(/^miss/);
  });

  it("matches the script regardless of cues and spacing, but not other words", () => {
    const tts = inputFor("tts", studio, ctx, {}) as Extract<JobInput, { kind: "tts" }>;
    expect(hit({ ...tts, text: `  ${tts.text.replace(/ /g, "  ")} ` })).toBe("voice");
    expect(hit({ ...tts, text: tts.text + " Subscribe." })).toMatch(/^miss: The preset's voice says the preset's script only/);
  });

  it("never invents an output for something the run didn't do", () => {
    expect(hit(inputFor("still", { ...studio, sceneId: "kitchen" }, ctx, {}))).toMatch(/^miss: .*home office desk and café terrace only/);
    expect(hit(inputFor("still", { ...studio, customScene: "On the moon" }, ctx, {}))).toMatch(/^miss: .*scene of your own/);
    expect(hit(inputFor("still", studio, { ...ctx, referenceUrls: ctx.referenceUrls.slice(1) }, {}))).toMatch(/^miss: .*used photos/);
    expect(hit(inputFor("still", { ...studio, stills: 2 }, ctx, {}))).toMatch(/^miss: The preset has 3 stills/);
    expect(hit(inputFor("muse-r2v", { ...oneTake, seconds: 9 }, ctx, {}))).toMatch(/^miss: .*in 6 s/);
    expect(hit(inputFor("tts", studio, { ...ctx, voice: { engine: "minimax", voiceId: "me" } }, {}))).toMatch(/Rachel/);
    expect(hit(inputFor("lipsync", studio, ctx, { still: abs(office.files[1]), audio: voice }))).toMatch(/^miss: .*home office desk still #1/);
    expect(hit({ kind: "voice-clone", audioUrl: "https://example.invalid/a.webm" })).toMatch(/isn't in the preset/);
    expect(hit({ kind: "stt", mediaUrl: voice, language: "en" })).toMatch(/estimated timing/);
    expect(hit(inputFor("still", { ...studio, identity: "lora" }, ctx, {}))).toMatch(/no trained model/);
  });

  it("gives the recorded outputs at the visitor's origin", () => {
    const m = matchRecording(PRESET, inputFor("still", studio, ctx, {}));
    if (!m.ok) throw new Error(m.reason);
    const out = m.recording.output(O);
    expect(out.images?.map((i) => i.url)).toEqual(office.files.map(abs));
    expect(out.recordedPick).toBe(0);
  });
});
