import { z } from "zod";
import { DAYS, REFERENCES_PER_GENERATION, sceneById } from "./catalog";
import { stripCues } from "./duration";
import { LanguageSchema, SubjectSchema, type JobInput, type JobOutput } from "./jobs";
import { TWIN_VERSION, type Twin } from "./twin";
import { pathOf } from "./urls";

/**
 * The demo preset: a fictional twin (a generated face, no real person) and the run that
 * made it, written by tools/make-demo-preset.mjs into demo/preset/run.json, with its
 * files in public/demo-preset. Demo replays it: a request is answered only if it is
 * exactly a request the run made, with the file the run got back. Nothing else is made up.
 *
 * The file is read at runtime (src/lib/preset-server.ts), never imported: the app works,
 * empty, without it.
 */

const Id = z.string().regex(/^[a-z0-9][a-z0-9-]{0,40}$/);
const PhotoId = z.string().regex(/^[\w-]{1,40}$/);
/** A file of the preset, relative to the repo: "public/demo-preset/photos/01.jpg". */
const PresetFile = z
  .string()
  .regex(/^public\/demo-preset\/[\w./-]+$/)
  .refine((f) => !f.split("/").includes(".."), "No '..' in a preset path.");
const Endpoint = z.string().min(3).max(120);
const Input = z.record(z.string(), z.unknown());
/** Provenance of one call: its request id, the cost fal.ai reported (usage.cost) if it did, and the estimate. */
const Call = {
  requestId: z.string().max(200).nullable(),
  costUsd: z.number().nonnegative().nullable(),
  estimatedCostUsd: z.number().nonnegative(),
};

/** The fictional person of the preset (PERSON in tools/make-demo-preset.mjs). */
export const PersonSchema = z.object({
  name: z.string().trim().min(1).max(60),
  subject: SubjectSchema,
  language: LanguageSchema,
  trigger: z.string().regex(/^[a-z][a-z0-9_]{2,30}$/),
  description: z.string(),
  identityLocks: z.array(z.string().trim().min(1).max(60)).max(6),
  identityLockWhy: z.string(),
});

const TakeDraftSchema = z.object({
  id: Id,
  title: z.string().min(1).max(60),
  day: z.enum(DAYS),
  engine: z.enum(["one-take", "one-take-still", "studio", "broll"]),
  identity: z.enum(["references", "lora"]),
  sceneId: z.string(),
  script: z.string(),
  seconds: z.number(),
  motion: z.string().optional(),
  stills: z.number().int().min(1).max(4).optional(),
  caption: z.string(),
  hashtags: z.array(z.string()),
});

export const PresetRunSchema = z.object({
  note: z.string(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  generator: z.string(),
  /** The fal.ai price book (src/lib/catalog.ts) the estimates were made with. */
  pricesAsOf: z.string(),
  fictional: z.literal(true),
  person: PersonSchema,
  face: z.object({ endpoint: Endpoint, prompt: z.string(), input: Input, file: PresetFile, ...Call }),
  dataset: z.object({
    endpoint: Endpoint,
    photos: z.array(z.object({ id: PhotoId, file: PresetFile, prompt: z.string(), ...Call })).min(1).max(40),
    kept: z.array(PhotoId),
    rejected: z.array(PhotoId),
    rejectedWhy: z.string().nullable(),
    bestReferences: z.array(PhotoId).min(1).max(REFERENCES_PER_GENERATION),
  }),
  lora: z
    .object({
      endpoint: Endpoint,
      input: z.object({ trigger_phrase: z.string(), steps: z.number().int() }),
      queuedToCompletedMinutes: z.number().nullable(),
      weightsShipped: z.literal(false),
      ...Call,
    })
    .nullable(),
  stills: z.array(
    z.object({
      id: Id,
      sceneId: z.string(),
      identity: z.enum(["references", "lora"]),
      endpoint: Endpoint,
      prompt: z.string(),
      input: Input,
      references: z.array(PhotoId),
      files: z.array(PresetFile).min(1).max(4),
      /** The still the run went on with (filmed from), if any. */
      recordedPick: z.number().int().min(0).nullable(),
      ...Call,
    }),
  ),
  voice: z
    .object({
      endpoint: Endpoint,
      voice: z.string().min(1).max(120),
      language_code: z.string(),
      script: z.string(),
      input: Input,
      file: PresetFile,
      durationS: z.number().nullable(),
      ...Call,
    })
    .nullable(),
  talkingVideos: z.array(
    z.object({
      id: Id,
      kind: z.enum(["lipsync", "muse-i2v", "muse-r2v", "broll"]),
      endpoint: Endpoint,
      pipeline: z.string(),
      sceneId: z.string().nullable(),
      /** The still it was filmed from: a still set of the run, and which of its files. */
      from: z.object({ still: Id, index: z.number().int().min(0) }).nullable(),
      references: z.array(PhotoId).nullable(),
      prompt: z.string().nullable(),
      script: z.string().nullable(),
      motion: z.string().nullable(),
      /** Length asked for. */
      seconds: z.number(),
      /** Length of what came back, when the model said. */
      durationS: z.number().nullable(),
      file: PresetFile,
      input: Input,
      ...Call,
    }),
  ),
  takes: z.array(TakeDraftSchema).min(1).max(7),
  totals: z.object({ estimatedUsd: z.number(), reportedUsd: z.number(), reportedCalls: z.number().int(), calls: z.number().int() }),
  findings: z.array(z.string()),
  notRecorded: z.array(z.string()),
});

export type PresetRun = z.infer<typeof PresetRunSchema>;
export type PresetTake = PresetRun["takes"][number];

/** "public/demo-preset/media/talk.mp4" → "/demo-preset/media/talk.mp4" */
export const publicPath = (file: string) => "/" + file.replace(/^public\//, "");

/** Every file the preset needs, as served by the app. */
export function presetMedia(run: PresetRun): string[] {
  return [
    run.face.file,
    ...run.dataset.photos.map((p) => p.file),
    ...run.stills.flatMap((s) => s.files),
    ...(run.voice ? [run.voice.file] : []),
    ...run.talkingVideos.map((v) => v.file),
  ].map(publicPath);
}

/** A short id of a preset's content: a regenerated preset gets its own stored demo. */
export function presetKey(run: PresetRun): string {
  const s = JSON.stringify([run.date, run.person, presetMedia(run), run.takes.map((t) => t.id)]);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

export const DEMO_DATASET_NAME = "sosie-dataset-demo.zip";
export const DEMO_UNRECORDED = "The demo preset only replays what it recorded.";
export const NO_PRESET = "Demo preset not generated yet: run pnpm demo:make.";
/** A replay asked of a preset that has its photos only (demo/preset/photos.json, no run.json). */
export const PHOTOS_ONLY = "The demo preset has its photos only, nothing to replay: pnpm demo:make --yes records the rest.";

// ---------------------------------------------------------------------------------------
// The preset as a twin and a week of takes

const photoPath = (run: PresetRun, id: string) => {
  const p = run.dataset.photos.find((x) => x.id === id);
  return p ? publicPath(p.file) : `/missing/${id}`;
};

export function presetTwin(run: PresetRun): Twin {
  return {
    version: TWIN_VERSION,
    name: run.person.name,
    subject: run.person.subject,
    language: run.person.language,
    photos: run.dataset.photos.map((p) => ({ id: p.id, url: publicPath(p.file) })),
    referenceIds: run.dataset.bestReferences.slice(0, REFERENCES_PER_GENERATION),
    locks: [...run.person.identityLocks],
    engine: "references",
    // Trained in the run when it was made with --lora; its weights aren't shipped.
    lora: run.lora ? { url: null, trigger: run.person.trigger, steps: run.lora.input.steps, recorded: true } : null,
    voice: { kind: "preset", voiceId: run.voice?.voice ?? "Liam" },
    demo: true,
  };
}

/** The shape of a take without the shoot state (kept here so this module doesn't import takes.ts). */
export type PresetTakeDraft = PresetTake & { stills: number; captionSource: "demo"; status: "draft"; steps: []; result: null; error: null };

export function presetTakes(run: PresetRun): PresetTakeDraft[] {
  return draftTakes(run.takes);
}

/** A week written for the preset, every take a draft. */
export function draftTakes(takes: readonly PresetTake[]): PresetTakeDraft[] {
  return takes.map((t) => ({
    ...t,
    stills: t.stills ?? (t.identity === "lora" ? 2 : 3),
    captionSource: "demo" as const,
    status: "draft" as const,
    steps: [] as [],
    result: null,
    error: null,
  }));
}

// ---------------------------------------------------------------------------------------
// Matching a request against the recording

export type Recording = {
  id: string;
  endpoint: string;
  output: (origin: string) => JobOutput;
  prompt: string | null;
  /** What fal.ai reported for the call (usage.cost), when it did. */
  cost: number | null;
  /** Replay length in ms, so the demo has the rhythm of the real thing (training is sped up). */
  takesMs: number;
};

const TAKES_MS = { still: 6000, tts: 2500, lipsync: 10_000, "muse-i2v": 10_000, "muse-r2v": 8000, broll: 8000, lora: 21_000 } as const;

function recordings(run: PresetRun): Recording[] {
  const out: Recording[] = [];
  for (const s of run.stills) {
    out.push({
      id: `still-${s.id}`,
      endpoint: s.endpoint,
      prompt: s.prompt,
      cost: s.costUsd,
      takesMs: TAKES_MS.still,
      output: (o) => ({ images: s.files.map((f) => ({ url: o + publicPath(f) })), ...(s.recordedPick != null ? { recordedPick: s.recordedPick } : {}) }),
    });
  }
  const voice = run.voice;
  if (voice) {
    out.push({
      id: "voice",
      endpoint: voice.endpoint,
      prompt: null,
      cost: voice.costUsd,
      takesMs: TAKES_MS.tts,
      output: (o) => ({ audio: { url: o + publicPath(voice.file), seconds: voice.durationS }, note: `Preset voice “${voice.voice}”.` }),
    });
  }
  for (const v of run.talkingVideos) {
    const ownVoice = (v.kind === "muse-i2v" || v.kind === "muse-r2v") && !!v.script && stripCues(v.script) !== "";
    out.push({
      id: `video-${v.id}`,
      endpoint: v.endpoint,
      prompt: v.prompt,
      cost: v.costUsd,
      takesMs: TAKES_MS[v.kind],
      output: (o) => ({ video: { url: o + publicPath(v.file), seconds: v.durationS ?? v.seconds }, ...(ownVoice ? { note: "Muse's own voice: no voice sample given." } : {}) }),
    });
  }
  if (run.lora) {
    out.push({ id: "lora", endpoint: run.lora.endpoint, prompt: null, cost: run.lora.costUsd, takesMs: TAKES_MS.lora, output: () => ({ lora: { url: null }, note: "Weights not shipped." }) });
  }
  return out;
}

export const recordingById = (run: PresetRun, id: string): Recording | null => recordings(run).find((r) => r.id === id) ?? null;

const norm = (s: string) => s.replace(/\.\.\./g, "…").replace(/\s+/g, " ").trim();
const sameSpeech = (a: string, b: string) => norm(stripCues(a)) === norm(stripCues(b));
const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
const samePhotos = (run: PresetRun, urls: readonly string[], ids: readonly string[]) =>
  urls.map(pathOf).sort().join("|") === ids.map((id) => photoPath(run, id)).sort().join("|");
const sceneName = (id: string | null) => (id ? (sceneById(id)?.name ?? id).toLowerCase() : "scene");
const names = (xs: string[]) => (xs.length <= 1 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

const describeStill = (run: PresetRun, from: { still: string; index: number } | null) => {
  const set = run.stills.find((s) => s.id === from?.still);
  return set && from ? `${sceneName(set.sceneId)} still #${from.index + 1}` : "a still";
};

const fromPath = (run: PresetRun, from: { still: string; index: number } | null) => {
  const set = run.stills.find((s) => s.id === from?.still);
  return set && from ? publicPath(set.files[from.index] ?? "") : null;
};

/** The recording this exact request replays, or why there's none. */
export function matchRecording(run: PresetRun, input: JobInput): { ok: true; recording: Recording } | { ok: false; reason: string } {
  const hit = (id: string) => {
    const recording = recordingById(run, id);
    return recording ? { ok: true as const, recording } : { ok: false as const, reason: "The preset has no file for this." };
  };
  const miss = (reason: string) => ({ ok: false as const, reason });
  const p = run.person;
  const videos = (kind: PresetRun["talkingVideos"][number]["kind"]) => run.talkingVideos.filter((v) => v.kind === kind);

  switch (input.kind) {
    case "still": {
      if (input.customScene) return miss("The preset has no still for a scene of your own.");
      const sets = run.stills.filter((s) => s.identity === input.identity);
      if (!sets.length) return miss(input.identity === "lora" ? "The preset has no trained model." : "The preset has no stills from reference photos.");
      const set = sets.find((s) => s.sceneId === input.sceneId);
      if (!set) return miss(`The preset has ${input.identity === "lora" ? "LoRA " : ""}stills of the ${names(sets.map((s) => sceneName(s.sceneId)))} only.`);
      if (input.identity === "references" && !samePhotos(run, input.imageUrls, set.references)) return miss(`The preset's stills used photos ${names(set.references)} as references.`);
      if (input.identity === "lora" && input.trigger !== p.trigger) return miss("The preset's LoRA stills use its own trigger word.");
      if (!sameList(input.locks, p.identityLocks) || input.subject !== p.subject) return miss("The preset's stills were made with its own identity locks.");
      if (input.count !== set.files.length) return miss(`The preset has ${set.files.length} stills of the ${sceneName(set.sceneId)}.`);
      return hit(`still-${set.id}`);
    }
    case "tts": {
      const v = run.voice;
      if (!v) return miss("The preset has no voice.");
      if (input.voice !== "eleven" || input.voiceId !== v.voice) return miss(`The preset's voice is the ElevenLabs preset “${v.voice}”.`);
      if (input.language !== p.language || !sameSpeech(input.text, v.script)) return miss("The preset's voice says the preset's script only.");
      return hit("voice");
    }
    case "lipsync": {
      const list = videos("lipsync");
      if (!list.length || !run.voice) return miss("The preset has no lip-sync.");
      const v = list.find((x) => fromPath(run, x.from) === pathOf(input.imageUrl));
      if (!v || pathOf(input.audioUrl) !== publicPath(run.voice.file)) return miss(`The preset's lip-sync is of ${describeStill(run, list[0].from)} with its voice.`);
      if (input.motion !== (v.motion ?? "")) return miss("The preset's lip-sync used its own motion prompt.");
      return hit(`video-${v.id}`);
    }
    case "muse-i2v": {
      const list = videos("muse-i2v");
      const v = list.find((x) => fromPath(run, x.from) === pathOf(input.imageUrl));
      if (!v) {
        if (!list.length) return miss("The preset's stills were never animated by Muse.");
        return miss(`Only ${names(list.map((x) => describeStill(run, x.from)))} was animated.`);
      }
      if (input.subject !== p.subject || input.language !== p.language || !sameSpeech(input.script, v.script ?? "") || input.seconds !== v.seconds) {
        return miss(`The preset's clip from a picked image says its own script, in ${v.seconds} s.`);
      }
      return hit(`video-${v.id}`);
    }
    case "muse-r2v": {
      const list = videos("muse-r2v");
      if (!list.length) return miss("The preset has no direct clip from photos.");
      const v = list.find((x) => !input.customScene && x.sceneId === input.sceneId);
      if (!v) return miss(`The preset's direct clip is the ${names(list.map((x) => sceneName(x.sceneId)))} only.`);
      if (!samePhotos(run, input.imageUrls, v.references ?? [])) return miss(`The preset's direct clip used photos ${names(v.references ?? [])}.`);
      if (input.audioUrls.length) return miss("The preset's direct clip had no voice sample.");
      if (!sameList(input.locks, p.identityLocks) || input.subject !== p.subject || input.language !== p.language) return miss("The preset's direct clip was made with its own identity locks.");
      if (!sameSpeech(input.script, v.script ?? "") || input.seconds !== v.seconds) return miss(`The preset's ${sceneName(v.sceneId)} take says its own script, in ${v.seconds} s.`);
      return hit(`video-${v.id}`);
    }
    case "broll": {
      const list = videos("broll");
      if (!list.length) return miss("The preset has no silent clip.");
      const v = list.find((x) => fromPath(run, x.from) === pathOf(input.imageUrl));
      if (!v) return miss(`The preset's silent clip was animated from ${describeStill(run, list[0].from)}.`);
      if (input.motion !== (v.motion ?? "") || input.seconds !== v.seconds) return miss(`The preset's silent clip used its own motion prompt, ${v.seconds} s.`);
      return hit(`video-${v.id}`);
    }
    case "lora-train":
      if (!run.lora) return miss("The preset has no training: make it with pnpm demo:make --lora.");
      return pathOf(input.zipUrl).endsWith(`/${DEMO_DATASET_NAME}`) && input.trigger === p.trigger && input.steps === run.lora.input.steps
        ? hit("lora")
        : miss("The preset's training used the preset's photos only.");
    case "voice-clone":
      return miss("Voice cloning isn't in the preset: its voice is a preset voice.");
    case "stt":
      return miss("No transcription in the preset: captions use estimated timing.");
  }
}
