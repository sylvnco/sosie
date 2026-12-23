import { MODELS, NEW_TWIN_TRIGGER, type ModelId } from "./catalog";
import { fromTranscription } from "./captions";
import { endpointFor, type JobInput, type JobOutput } from "./jobs";
import {
  buildLoraStillPrompt,
  buildMuseReferencePrompt,
  buildMuseStillPrompt,
  buildStillPrompt,
} from "./prompts";

/**
 * What each job sends to fal.ai, and how each answer is read back. Pure functions:
 * the route handler only adds the key and the queue. Field names follow fal.ai's model
 * pages, as checked by the first real runs; pnpm demo:make sends exactly these.
 */

const LANGUAGE_BOOST = { fr: "French", en: "English" } as const;
const ISO3 = { fr: "fra", en: "eng" } as const;

export function falRequest(input: JobInput): { endpoint: ModelId; input: Record<string, unknown>; prompt: string | null } {
  const endpoint = endpointFor(input);
  switch (input.kind) {
    case "still": {
      if (input.identity === "lora") {
        if (!input.loraUrl) throw new Error("Train your model first: there are no LoRA weights yet.");
        const prompt = buildLoraStillPrompt({ ...input, trigger: input.trigger ?? NEW_TWIN_TRIGGER });
        return {
          endpoint,
          prompt,
          input: {
            prompt,
            loras: [{ path: input.loraUrl, scale: 1 }],
            image_size: "portrait_16_9",
            num_inference_steps: 28,
            guidance_scale: 3.5,
            num_images: input.count,
            output_format: "jpeg",
          },
        };
      }
      if (input.imageUrls.length === 0) throw new Error("Choose reference photos first.");
      const prompt = buildStillPrompt(input);
      return { endpoint, prompt, input: { prompt, image_urls: input.imageUrls, num_images: input.count, aspect_ratio: "9:16", resolution: "2K", output_format: "jpeg" } };
    }
    case "muse-r2v": {
      const prompt = buildMuseReferencePrompt({ ...input, refs: input.imageUrls.length, voiceRef: input.audioUrls.length > 0 });
      return {
        endpoint,
        prompt,
        input: {
          prompt,
          reference_image_urls: input.imageUrls,
          ...(input.audioUrls.length ? { reference_audio_urls: input.audioUrls } : {}),
          duration: input.seconds,
          resolution: "720p",
          aspect_ratio: "9:16",
        },
      };
    }
    case "muse-i2v": {
      const prompt = buildMuseStillPrompt(input);
      return { endpoint, prompt, input: { prompt, image_url: input.imageUrl, duration: input.seconds, resolution: "720p", aspect_ratio: "9:16" } };
    }
    case "tts":
      if (input.voice === "minimax") {
        return {
          endpoint,
          prompt: null,
          input: { prompt: input.text, voice_setting: { voice_id: input.voiceId }, language_boost: LANGUAGE_BOOST[input.language], output_format: "url" },
        };
      }
      return { endpoint, prompt: null, input: { text: input.text, voice: input.voiceId, language_code: input.language, stability: 0.4 } };
    case "lipsync":
      return { endpoint, prompt: input.motion, input: { image_url: input.imageUrl, audio_url: input.audioUrl, resolution: "1080p", motion_prompt: input.motion } };
    case "broll":
      return {
        endpoint,
        prompt: input.motion,
        input: {
          prompt: input.motion,
          start_image_url: input.imageUrl,
          duration: String(input.seconds),
          generate_audio: false,
          negative_prompt: "blur, distort, low quality, morphing face, extra fingers",
        },
      };
    case "stt":
      // Scribe takes ISO 639-3 codes ("fra"); diarization is off: one speaker, the twin.
      return { endpoint, prompt: null, input: { audio_url: input.mediaUrl, language_code: ISO3[input.language], diarize: false, tag_audio_events: false } };
    case "lora-train":
      return { endpoint, prompt: null, input: { images_data_url: input.zipUrl, trigger_phrase: input.trigger, steps: input.steps } };
    case "voice-clone":
      return { endpoint, prompt: null, input: { audio_url: input.audioUrl } };
  }
}

type AnyData = Record<string, unknown> & {
  images?: { url: string; width?: number; height?: number }[];
  video?: { url: string; duration?: number };
  audio?: { url: string; duration?: number } | string;
  audio_url?: string;
  words?: { text: string; start: number; end: number; type?: string }[];
  diffusers_lora_file?: { url: string };
  custom_voice_id?: string;
  usage?: { cost?: number };
  duration_ms?: number;
};

/** Reads a model's answer into Sosie's one output shape. */
export function readOutput(endpoint: ModelId, raw: unknown): { output: JobOutput; cost: number | null } {
  const d = (raw ?? {}) as AnyData;
  const cost = typeof d.usage?.cost === "number" ? d.usage.cost : null;
  switch (endpoint) {
    case MODELS.stillRefs:
    case MODELS.stillLora:
      return { output: { images: (d.images ?? []).map((i) => ({ url: i.url, width: i.width ?? null, height: i.height ?? null })) }, cost };
    case MODELS.museReference:
    case MODELS.museImage:
    case MODELS.lipsync:
    case MODELS.broll:
      if (!d.video?.url) throw new Error("The video model answered without a video.");
      return { output: { video: { url: d.video.url, seconds: d.video.duration ?? null } }, cost };
    case MODELS.ttsEleven:
    case MODELS.ttsMinimax: {
      const url = typeof d.audio === "string" ? d.audio : (d.audio?.url ?? d.audio_url);
      if (!url) throw new Error("The voice model answered without audio.");
      const seconds = typeof d.audio === "object" && d.audio?.duration ? d.audio.duration : d.duration_ms ? d.duration_ms / 1000 : null;
      return { output: { audio: { url, seconds } }, cost };
    }
    case MODELS.stt:
      return { output: { words: fromTranscription(d.words ?? []) }, cost };
    case MODELS.loraTrainer:
      return { output: { lora: { url: d.diffusers_lora_file?.url ?? null } }, cost };
    case MODELS.voiceClone:
      if (!d.custom_voice_id) throw new Error("Voice cloning answered without a voice id.");
      return { output: { voiceId: d.custom_voice_id }, cost };
    default:
      throw new Error(`No reader for ${endpoint}.`);
  }
}
