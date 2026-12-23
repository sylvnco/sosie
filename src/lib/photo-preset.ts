import { z } from "zod";
import { REFERENCES_PER_GENERATION } from "./catalog";
import { PersonSchema, draftTakes, type PresetTake, type PresetTakeDraft } from "./demo";
import { TWIN_VERSION, type Twin } from "./twin";

/**
 * The demo preset with its photos only: demo/preset/photos.json and the photos in
 * public/demo-preset/photos, the first step of `pnpm demo:make` (a fictional woman,
 * generated, no real person). Nothing of it is replayed: the twin is checked in the
 * browser like yours, and shoots for real on fal.ai once a key is there.
 *
 * Read at request time by src/lib/preset-server.ts, never imported.
 */

export const PresetPhotosSchema = z.object({
  person: PersonSchema,
  settings: z.record(z.string(), z.unknown()).optional(),
  photos: z
    .array(
      z.object({
        id: z.string().regex(/^\d{2}$/),
        endpoint: z.string().min(3).max(120),
        prompt: z.string(),
        /** Where fal.ai put it when it was made; not used to film (its lifetime isn't promised). */
        url: z.string().max(2048),
        requestId: z.string().max(200).nullable(),
        costUsd: z.number().nonnegative().nullable(),
      }),
    )
    .min(1)
    .max(40),
});
export type PresetPhotos = z.infer<typeof PresetPhotosSchema>;

/** "01" → "/demo-preset/photos/01.jpg", as the app serves it. */
const presetPhotoPath = (id: string) => `/demo-preset/photos/${id}.jpg`;

export const photoPresetMedia = (p: PresetPhotos) => p.photos.map((x) => presetPhotoPath(x.id));

/** The four photos sent with every generation (BEST_REFERENCES in tools/make-demo-preset.mjs): frontal close-up, frontal, three-quarter, waist-up. */
export const PHOTO_PRESET_REFERENCES = ["01", "03", "04", "07"];

/** The ElevenLabs preset voice the generator gives her. */
const PHOTO_PRESET_VOICE = "Rachel";

export function photoPresetTwin(p: PresetPhotos): Twin {
  const ids = new Set(p.photos.map((x) => x.id));
  return {
    version: TWIN_VERSION,
    name: p.person.name,
    subject: p.person.subject,
    language: p.person.language,
    photos: p.photos.map((x) => ({ id: x.id, url: presetPhotoPath(x.id) })),
    referenceIds: PHOTO_PRESET_REFERENCES.filter((id) => ids.has(id)).slice(0, REFERENCES_PER_GENERATION),
    locks: [...p.person.identityLocks],
    engine: "references",
    lora: null,
    voice: { kind: "preset", voiceId: PHOTO_PRESET_VOICE },
    demo: false,
  };
}

/** A short id of the photos: other photos get their own stored twin. */
export function photoPresetKey(p: PresetPhotos): string {
  const s = JSON.stringify([p.person, p.photos.map((x) => [x.id, x.requestId])]);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `photos-${(h >>> 0).toString(16).padStart(8, "0")}`;
}

/** What making the photos cost, as fal.ai reported it. */

const STUDIO_SCRIPT =
  "[smiles] Okay, it's finally here. New laptop, day one. First thing I noticed: it's silent, completely silent. Battery after a full workday? Still at forty percent. Full review on Friday.";

/** Her week: the one tools/make-demo-preset.mjs writes into run.json (presetTakes, with the b-roll). */
export const DEMO_WEEK: PresetTake[] = [
  {
    id: "mon-studio",
    title: "Laptop unboxing",
    day: "Mon",
    engine: "studio",
    identity: "references",
    sceneId: "home-office",
    script: STUDIO_SCRIPT,
    seconds: 12,
    stills: 3,
    caption: "Day one with the new laptop: silent, and the battery won't quit.",
    hashtags: ["#unboxing", "#tech", "#dayone"],
  },
  {
    id: "wed-one-take",
    title: "Sunday reset",
    day: "Wed",
    engine: "one-take",
    identity: "references",
    sceneId: "sofa-selfie",
    script: "My Sunday reset: phone on airplane mode, one chapter of a book, then a long walk.",
    seconds: 6,
    caption: "The only Sunday routine I keep.",
    hashtags: ["#sundayreset", "#slowliving"],
  },
  {
    id: "sat-broll",
    title: "Café b-roll",
    day: "Sat",
    engine: "broll",
    identity: "references",
    sceneId: "cafe-terrace",
    script: "",
    seconds: 5,
    motion: "she lifts the espresso cup, takes a sip and smiles at the street, slight handheld drift",
    stills: 2,
    caption: "Saturday, espresso, nowhere to be.",
    hashtags: ["#cafe", "#weekend"],
  },
];

/** Every take of her week, as drafts (the generator's week, for tests and the full preset). */
export const photoPresetDrafts = (): PresetTakeDraft[] => draftTakes(DEMO_WEEK);

/** What the preset opens with: one take, the cheapest to shoot (6 s, one call). Add or remove from there. */
export const photoPresetWeek = (): PresetTakeDraft[] => photoPresetDrafts().filter((t) => t.id === "wed-one-take");
