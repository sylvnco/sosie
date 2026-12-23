import { z } from "zod";
import { MAX_REFERENCE_AUDIO, MAX_REFERENCE_IMAGES, MODEL_LIMITS, MODELS, type ModelId } from "./catalog";
import type { PollKind } from "./poll";

/**
 * What the browser may ask /api/jobs to run. The server builds the prompts from these
 * fields (scene id, script, identity locks), so the shape of every paid request is
 * decided here, validated on both sides.
 */

export const LanguageSchema = z.enum(["fr", "en"]);
export const SubjectSchema = z.enum(["man", "woman"]);
export type Subject = z.infer<typeof SubjectSchema>;

const Url = z.url().max(2048);
const Locks = z.array(z.string().trim().min(1).max(60)).max(6);
const Scene = { sceneId: z.string().max(40), customScene: z.string().trim().max(800).optional() };
const Script = z.string().max(2000);

export const JobInputSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("still"),
    identity: z.enum(["references", "lora"]),
    imageUrls: z.array(Url).max(MAX_REFERENCE_IMAGES),
    loraUrl: Url.nullable(),
    trigger: z.string().regex(/^[a-z][a-z0-9_]{2,30}$/).optional(),
    ...Scene,
    locks: Locks,
    subject: SubjectSchema,
    count: z.number().int().min(1).max(4),
  }),
  z.object({
    kind: z.literal("muse-r2v"),
    imageUrls: z.array(Url).min(1).max(MAX_REFERENCE_IMAGES),
    audioUrls: z.array(Url).max(MAX_REFERENCE_AUDIO),
    ...Scene,
    locks: Locks,
    subject: SubjectSchema,
    script: Script,
    seconds: z.number().int().min(MODEL_LIMITS.museMinSeconds).max(MODEL_LIMITS.museMaxSeconds),
    language: LanguageSchema,
  }),
  z.object({
    kind: z.literal("muse-i2v"),
    imageUrl: Url,
    subject: SubjectSchema,
    script: Script,
    seconds: z.number().int().min(MODEL_LIMITS.museMinSeconds).max(MODEL_LIMITS.museMaxSeconds),
    language: LanguageSchema,
  }),
  z.object({
    kind: z.literal("tts"),
    voice: z.enum(["eleven", "minimax"]),
    voiceId: z.string().trim().min(1).max(120),
    text: z.string().trim().min(1).max(3000),
    language: LanguageSchema,
  }),
  z.object({ kind: z.literal("lipsync"), imageUrl: Url, audioUrl: Url, motion: z.string().trim().max(400) }),
  z.object({ kind: z.literal("broll"), imageUrl: Url, motion: z.string().trim().min(1).max(600), seconds: z.union([z.literal(5), z.literal(10)]) }),
  z.object({ kind: z.literal("stt"), mediaUrl: Url, language: LanguageSchema }),
  z.object({
    kind: z.literal("lora-train"),
    zipUrl: Url,
    trigger: z.string().regex(/^[a-z][a-z0-9_]{2,30}$/),
    steps: z.number().int().min(500).max(4000),
  }),
  z.object({ kind: z.literal("voice-clone"), audioUrl: Url }),
]);

export type JobInput = z.infer<typeof JobInputSchema>;
export type JobKind = JobInput["kind"];

const ENDPOINT_OF: Record<JobKind, ModelId> = {
  still: MODELS.stillRefs, // or stillLora, see endpointFor
  "muse-r2v": MODELS.museReference,
  "muse-i2v": MODELS.museImage,
  tts: MODELS.ttsEleven,
  lipsync: MODELS.lipsync,
  broll: MODELS.broll,
  stt: MODELS.stt,
  "lora-train": MODELS.loraTrainer,
  "voice-clone": MODELS.voiceClone,
};

export function endpointFor(input: JobInput): ModelId {
  if (input.kind === "still") return input.identity === "lora" ? MODELS.stillLora : MODELS.stillRefs;
  if (input.kind === "tts") return input.voice === "minimax" ? MODELS.ttsMinimax : MODELS.ttsEleven;
  return ENDPOINT_OF[input.kind];
}

export const POLL_KIND_OF: Record<JobKind, PollKind> = {
  still: "quick",
  tts: "quick",
  stt: "quick",
  "voice-clone": "quick",
  "muse-r2v": "video",
  "muse-i2v": "video",
  lipsync: "video",
  broll: "video",
  "lora-train": "training",
};

/** Every URL a job sends to a model, so the server can check them all against the allow-list. */
export function urlsOf(input: JobInput): string[] {
  switch (input.kind) {
    case "still":
      return [...input.imageUrls, ...(input.loraUrl ? [input.loraUrl] : [])];
    case "muse-r2v":
      return [...input.imageUrls, ...input.audioUrls];
    case "muse-i2v":
    case "broll":
      return [input.imageUrl];
    case "lipsync":
      return [input.imageUrl, input.audioUrl];
    case "stt":
      return [input.mediaUrl];
    case "lora-train":
      return [input.zipUrl];
    case "voice-clone":
      return [input.audioUrl];
    case "tts":
      return [];
  }
}

const MediaSchema = z.object({ url: z.string(), seconds: z.number().nullable().optional() });
const ImageSchema = z.object({ url: z.string(), width: z.number().nullable().optional(), height: z.number().nullable().optional() });
const WordSchema = z.object({ text: z.string(), start: z.number(), end: z.number() });

export const JobOutputSchema = z.object({
  images: z.array(ImageSchema).optional(),
  video: MediaSchema.optional(),
  audio: MediaSchema.optional(),
  words: z.array(WordSchema).optional(),
  lora: z.object({ url: z.string().nullable() }).optional(),
  voiceId: z.string().optional(),
  /** Anything the visitor should know about this output (demo provenance, for instance). */
  note: z.string().optional(),
  /** Replaying the demo preset: which of the outputs its run went on with. */
  recordedPick: z.number().int().optional(),
});
export type JobOutput = z.infer<typeof JobOutputSchema>;

export type JobStatus =
  | { state: "queued" | "running"; position: number | null; progress?: number | null }
  | { state: "done"; output: JobOutput; cost: number | null };

export type Submitted = {
  endpoint: ModelId;
  requestId: string;
  /** The prompt the model received: built by Sosie, or replayed verbatim from the preset's run. */
  prompt: string | null;
  promptSource: "built" | "recorded" | null;
};
