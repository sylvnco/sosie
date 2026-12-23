import { describe, expect, it } from "vitest";
import { MODELS } from "./catalog";
import { falRequest, readOutput } from "./fal-inputs";
import { JobInputSchema, urlsOf, type JobInput } from "./jobs";

const img = "https://v3.fal.media/files/a.jpg";

describe("falRequest", () => {
  it("still from references: Nano Banana edit, 9:16, the photos as image_urls", () => {
    const r = falRequest({ kind: "still", identity: "references", imageUrls: [img], loraUrl: null, sceneId: "kitchen", locks: [], subject: "woman", count: 2 });
    expect(r.endpoint).toBe(MODELS.stillRefs);
    expect(r.input).toMatchObject({ image_urls: [img], num_images: 2, aspect_ratio: "9:16" });
    expect(r.prompt).toMatch(/^The woman shown in the reference images/);
    expect(r.prompt).not.toMatch(/\bhis\b|\bHe\b/);
  });

  it("still from the trained model: flux-lora with the weights and trigger", () => {
    const r = falRequest({ kind: "still", identity: "lora", imageUrls: [], loraUrl: "https://v3.fal.media/l.safetensors", trigger: "sosie_twin", sceneId: "gym", locks: ["bald shaved head"], subject: "man", count: 1 });
    expect(r.endpoint).toBe(MODELS.stillLora);
    expect(r.input).toMatchObject({ loras: [{ path: "https://v3.fal.media/l.safetensors", scale: 1 }], image_size: "portrait_16_9" });
    expect(r.prompt).toMatch(/^photo of sosie_twin man, bald shaved head, /);
    expect(() => falRequest({ kind: "still", identity: "lora", imageUrls: [], loraUrl: null, sceneId: "gym", locks: [], subject: "man", count: 1 })).toThrow(/Train your model first/);
  });

  it("Muse from references names each photo and the voice sample", () => {
    const r = falRequest({ kind: "muse-r2v", imageUrls: [img, img], audioUrls: ["https://v3.fal.media/v.webm"], sceneId: "kitchen", locks: [], subject: "man", script: "Salut [nod] !", seconds: 6, language: "fr" });
    expect(r.input).toMatchObject({ reference_image_urls: [img, img], reference_audio_urls: ["https://v3.fal.media/v.webm"], duration: 6, aspect_ratio: "9:16" });
    expect(r.prompt).toMatch(/@Image1 and @Image2 show the same man/);
    expect(r.prompt).toMatch(/with the voice of @Audio1:\n"Salut \[nod\] !"$/);
    expect(r.prompt).toMatch(/gestures, not speech/);
  });

  it("silent Muse take asks for no speech and sends no audio", () => {
    const r = falRequest({ kind: "muse-r2v", imageUrls: [img], audioUrls: [], sceneId: "sofa-selfie", locks: [], subject: "man", script: "", seconds: 4, language: "fr" });
    expect(r.input).not.toHaveProperty("reference_audio_urls");
    expect(r.prompt).toMatch(/doesn't speak/);
  });

  it("maps voices, lip-sync, b-roll, transcription, training and cloning to their fields", () => {
    expect(falRequest({ kind: "tts", voice: "eleven", voiceId: "Liam", text: "Salut", language: "fr" }).input).toEqual({ text: "Salut", voice: "Liam", language_code: "fr", stability: 0.4 });
    const mm = falRequest({ kind: "tts", voice: "minimax", voiceId: "v1", text: "Salut", language: "fr" });
    expect(mm.endpoint).toBe(MODELS.ttsMinimax);
    expect(mm.input).toMatchObject({ prompt: "Salut", voice_setting: { voice_id: "v1" }, language_boost: "French" });
    expect(falRequest({ kind: "lipsync", imageUrl: img, audioUrl: "https://v3.fal.media/a.mp3", motion: "calm" }).input).toMatchObject({ image_url: img, audio_url: "https://v3.fal.media/a.mp3" });
    expect(falRequest({ kind: "broll", imageUrl: img, motion: "sips coffee", seconds: 10 }).input).toMatchObject({ start_image_url: img, duration: "10", generate_audio: false });
    expect(falRequest({ kind: "stt", mediaUrl: img, language: "fr" }).input).toMatchObject({ language_code: "fra", diarize: false });
    expect(falRequest({ kind: "lora-train", zipUrl: img, trigger: "sosie_twin", steps: 2500 }).input).toEqual({ images_data_url: img, trigger_phrase: "sosie_twin", steps: 2500 });
    expect(falRequest({ kind: "voice-clone", audioUrl: img }).input).toEqual({ audio_url: img });
  });
});

describe("readOutput", () => {
  it("reads each model's answer into one shape", () => {
    expect(readOutput(MODELS.stillRefs, { images: [{ url: img, width: 1, height: 2 }] }).output.images).toEqual([{ url: img, width: 1, height: 2 }]);
    expect(readOutput(MODELS.museReference, { video: { url: "v.mp4", duration: 8 } }).output.video).toEqual({ url: "v.mp4", seconds: 8 });
    expect(readOutput(MODELS.ttsEleven, { audio: { url: "a.mp3" } }).output.audio).toEqual({ url: "a.mp3", seconds: null });
    expect(readOutput(MODELS.ttsMinimax, { audio: "a.mp3", duration_ms: 4200 }).output.audio).toEqual({ url: "a.mp3", seconds: 4.2 });
    expect(readOutput(MODELS.stt, { words: [{ text: "Hi", start: 0, end: 1, type: "word" }, { text: " ", start: 1, end: 1, type: "spacing" }] }).output.words).toHaveLength(1);
    expect(readOutput(MODELS.loraTrainer, { diffusers_lora_file: { url: "l.safetensors" } }).output.lora).toEqual({ url: "l.safetensors" });
    expect(readOutput(MODELS.voiceClone, { custom_voice_id: "v9" }).output.voiceId).toBe("v9");
    expect(readOutput(MODELS.museReference, { video: { url: "v.mp4" }, usage: { cost: 0.32 } }).cost).toBe(0.32);
  });

  it("fails loudly when the answer lacks the one thing it should have", () => {
    expect(() => readOutput(MODELS.lipsync, {})).toThrow(/without a video/);
    expect(() => readOutput(MODELS.ttsEleven, {})).toThrow(/without audio/);
    expect(() => readOutput(MODELS.voiceClone, {})).toThrow(/without a voice id/);
  });
});

describe("job input validation", () => {
  it("rejects bad input before anything is sent", () => {
    const ok: JobInput = { kind: "broll", imageUrl: img, motion: "x", seconds: 5 };
    expect(JobInputSchema.safeParse(ok).success).toBe(true);
    expect(JobInputSchema.safeParse({ ...ok, seconds: 7 }).success).toBe(false);
    expect(JobInputSchema.safeParse({ kind: "lora-train", zipUrl: img, trigger: "Bad Trigger", steps: 2500 }).success).toBe(false);
    expect(JobInputSchema.safeParse({ kind: "muse-i2v", imageUrl: img, subject: "man", script: "", seconds: 31, language: "fr" }).success).toBe(false);
    expect(JobInputSchema.safeParse({ kind: "nope" }).success).toBe(false);
  });

  it("lists every URL a job would send, for the allow-list", () => {
    expect(urlsOf({ kind: "lipsync", imageUrl: "a", audioUrl: "b", motion: "" })).toEqual(["a", "b"]);
    expect(urlsOf({ kind: "still", identity: "lora", imageUrls: [], loraUrl: "l", sceneId: "gym", locks: [], subject: "man", count: 1 })).toEqual(["l"]);
    expect(urlsOf({ kind: "tts", voice: "eleven", voiceId: "Liam", text: "x", language: "fr" })).toEqual([]);
  });
});
