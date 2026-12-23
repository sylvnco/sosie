import { z } from "zod";
import { NEW_TWIN_TRIGGER } from "./catalog";
import { LanguageSchema, SubjectSchema } from "./jobs";
import type { TwinContext } from "./pipeline";

/**
 * The twin profile: everything Sosie needs to film you, kept in this browser
 * (localStorage) and exportable as a JSON file. No account, no database: the photos
 * themselves live on fal.ai's CDN (or in public/demo-preset for the demo preset).
 */

export const TWIN_VERSION = 1;

const PhotoSchema = z.object({
  id: z.string().min(1).max(40),
  url: z.string().max(2048),
  caption: z.string().max(400).optional(),
  /** A photo shipped with the app (the demo preset's): its copy on fal.ai's storage, once uploaded. */
  remote: z.string().max(2048).optional(),
});

const VoiceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("preset"), voiceId: z.string().min(1).max(60) }),
  /** A recorded memo: used as @Audio1 by Muse; can be cloned for the Studio path. */
  z.object({ kind: z.literal("sample"), sampleUrl: z.string().max(2048), seconds: z.number().min(0).max(600) }),
  z.object({ kind: z.literal("clone"), sampleUrl: z.string().max(2048), seconds: z.number().min(0).max(600), voiceId: z.string().min(1).max(120) }),
]);
type Voice = z.infer<typeof VoiceSchema>;

export const TwinSchema = z.object({
  version: z.literal(TWIN_VERSION),
  name: z.string().trim().min(1).max(60),
  subject: SubjectSchema,
  language: LanguageSchema,
  photos: z.array(PhotoSchema).max(40),
  /** Photos sent with each "reference photos" generation, best first. */
  referenceIds: z.array(z.string()).max(20),
  locks: z.array(z.string().trim().min(1).max(60)).max(6),
  engine: z.enum(["references", "lora"]),
  lora: z.object({ url: z.string().nullable(), trigger: z.string(), steps: z.number(), recorded: z.boolean().optional() }).nullable(),
  voice: VoiceSchema,
  demo: z.boolean(),
});
export type Twin = z.infer<typeof TwinSchema>;

/** What the app starts with: no photos, nothing preloaded. */
export function emptyTwin(): Twin {
  return {
    version: TWIN_VERSION,
    name: "Me",
    subject: "man",
    language: "fr",
    photos: [],
    referenceIds: [],
    locks: [],
    engine: "references",
    lora: null,
    voice: { kind: "preset", voiceId: "Liam" },
    demo: false,
  };
}

/**
 * Removes what pointed at files in this tab only (blob: URLs die with the page):
 * photos never uploaded, and a voice memo never uploaded.
 */
export function dropLocalFiles(twin: Twin): Twin {
  const photos = twin.photos.filter((p) => !p.url.startsWith("blob:"));
  const ids = new Set(photos.map((p) => p.id));
  const voice: Voice = twin.voice.kind !== "preset" && twin.voice.sampleUrl.startsWith("blob:") ? { kind: "preset", voiceId: "Liam" } : twin.voice;
  return { ...twin, photos, voice, referenceIds: twin.referenceIds.filter((id) => ids.has(id)) };
}

/** What the browser keeps between visits: the profile minus this tab's local files. */
export const StoredTwin = TwinSchema.transform(dropLocalFiles);

/**
 * What the pipeline needs from a twin, with the app's own files made absolute (`origin`).
 * A photo copied to fal.ai's storage is sent as that copy.
 */
export function twinContext(twin: Twin, demo: boolean, origin: string): TwinContext {
  const absolute = (url: string) => (url.startsWith("/") ? new URL(url, origin).href : url);
  const url = (id: string) => {
    const p = twin.photos.find((x) => x.id === id);
    return p ? (p.remote ?? p.url) : undefined;
  };
  return {
    referenceUrls: twin.referenceIds.map(url).filter((u): u is string => !!u).map(absolute),
    voiceSampleUrl: twin.voice.kind !== "preset" ? absolute(twin.voice.sampleUrl) : null,
    loraUrl: twin.lora?.url ?? null,
    loraTrigger: twin.lora?.trigger ?? NEW_TWIN_TRIGGER,
    locks: twin.locks,
    subject: twin.subject,
    voice: twin.voice.kind === "clone" ? { engine: "minimax", voiceId: twin.voice.voiceId } : { engine: "eleven", voiceId: twin.voice.kind === "preset" ? twin.voice.voiceId : "Liam" },
    language: twin.language,
    // No transcription in the demo: none was recorded, captions use estimated timing.
    transcribe: !demo,
  };
}

/** Caption for a training image: trigger word, subject, then what the photo shows. */
export function trainingCaption(trigger: string, subject: "man" | "woman", details: string[]): string {
  return [`photo of ${trigger} ${subject}`, ...details.filter(Boolean)].join(", ");
}
