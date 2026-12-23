/**
 * A demo preset for tests, made the way pnpm demo:make makes one: the generator's own
 * executePlan, run against a fake fal.ai that answers with placeholder URLs and a few
 * bytes. No image of anyone: the "files" are tiny arrays that never leave memory.
 */
import { MODELS, PRICES, LORA_STEPS } from "@/lib/catalog";
import { stillLine, trainingEstimate, voiceLine } from "@/lib/costs";
import { DEMO_DATASET_NAME, PresetRunSchema, type PresetRun } from "@/lib/demo";
import { estimateSpeech, stripCues } from "@/lib/duration";
import { falRequest, readOutput } from "@/lib/fal-inputs";
import { inputFor } from "@/lib/pipeline";
import { DEFAULT_LIPSYNC_MOTION } from "@/lib/prompts";
import { trainingCaption } from "@/lib/twin";
import { zipStore } from "@/lib/zip";
import { executePlan, planPreset } from "../../tools/make-demo-preset.mjs";

export const LIB = {
  MODELS,
  PRICES,
  LORA_STEPS,
  stillLine,
  voiceLine,
  trainingEstimate,
  estimateSpeech,
  stripCues,
  falRequest,
  readOutput,
  inputFor,
  DEFAULT_LIPSYNC_MOTION,
  trainingCaption,
  zipStore,
  PresetRunSchema,
  DEMO_DATASET_NAME,
};

type FakeCall = { endpoint: string; input: Record<string, unknown> };

/**
 * A fake fal.ai: one answer per endpoint, shaped like the real one. `costs` sets what it
 * reports as usage.cost per endpoint (absent: no usage, as most queue endpoints do).
 */
export function fakeApi(costs: Partial<Record<string, number>> = {}) {
  const calls: FakeCall[] = [];
  const saved = new Map<string, Uint8Array | string>();
  const uploads: string[] = [];
  let n = 0;
  let clock = Date.UTC(2026, 11, 23, 9, 0, 0);
  const cdn = (ext: string) => `https://v3.fal.media/files/fake/${++n}${ext}`;
  const api = {
    now: () => (clock += 1000),
    run: async (endpoint: string, input: Record<string, unknown>) => {
      calls.push({ endpoint, input });
      const usage = costs[endpoint] != null ? { usage: { cost: costs[endpoint] } } : {};
      let data: Record<string, unknown>;
      if (endpoint.startsWith("google/nano-banana-3") || endpoint === MODELS.stillLora) {
        data = { images: Array.from({ length: Number(input.num_images ?? 1) }, () => ({ url: cdn(".jpg"), width: 768, height: 1365 })) };
      } else if (endpoint === MODELS.ttsEleven) {
        data = { audio: { url: cdn(".mp3"), duration: 11.6 } };
      } else if (endpoint === MODELS.loraTrainer) {
        data = { diffusers_lora_file: { url: cdn(".safetensors") } };
      } else {
        data = { video: { url: cdn(".mp4"), duration: Number(input.duration ?? 11.6) } };
      }
      return { data: { ...data, ...usage }, requestId: `req-${calls.length}` };
    },
    upload: async (_bytes: Uint8Array, name: string) => {
      uploads.push(name);
      return `https://v3.fal.media/files/fake/${name}`;
    },
    download: async (url: string) => ({ bytes: new Uint8Array([1, 2, 3]), type: url.endsWith(".mp4") ? "video/mp4" : url.endsWith(".mp3") ? "audio/mpeg" : "image/jpeg" }),
    save: async (file: string, bytes: Uint8Array | string) => {
      saved.set(file, bytes);
    },
  };
  return { api, calls, saved, uploads };
}

export async function makePreset(opts: { lora?: boolean; broll?: boolean } = {}, costs?: Partial<Record<string, number>>) {
  const plan = planPreset({ lora: opts.lora ?? false, broll: opts.broll ?? true }, LIB);
  const fake = fakeApi(costs);
  const run = (await executePlan(plan, fake.api, LIB)) as PresetRun;
  return { plan, run, ...fake };
}

/** The default preset (no LoRA, with the b-roll), as the app reads it. */
export const PRESET: PresetRun = PresetRunSchema.parse((await makePreset()).run);
/** The same with --lora. */
export const PRESET_LORA: PresetRun = PresetRunSchema.parse((await makePreset({ lora: true })).run);
export const ORIGIN = "http://localhost:3000";
