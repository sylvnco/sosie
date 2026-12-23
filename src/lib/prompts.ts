import { z } from "zod";
import { sceneById } from "./catalog";
import { extractCues, stripCues, type Language } from "./duration";
import type { Subject } from "./jobs";

/**
 * Prompts, built from structured choices. Patterns come from the first runs:
 * name every reference (@Image1…), restate the identity locks in every
 * prompt ("bald shaved head" stopped the LoRA adding hair), put the spoken words in
 * quotes inside the video prompt with gesture cues in brackets, and ask for phone
 * footage rather than cinema.
 */

const PRONOUNS: Record<Subject, Record<string, string>> = {
  man: {},
  woman: { He: "She", he: "she", His: "Her", his: "her", him: "her", himself: "herself" },
};

/** Scenes are written about "he"; this rewrites them for the twin's subject. */
export function adaptPronouns(text: string, subject: Subject): string {
  const map = PRONOUNS[subject];
  if (Object.keys(map).length === 0) return text;
  return text.replace(/\b(He|he|His|his|him|himself)\b/g, (w) => map[w] ?? w);
}

const noun = (s: Subject) => (s === "woman" ? "woman" : "man");
const LANGUAGE_NAME: Record<Language, string> = { fr: "French", en: "English" };

export function sceneText(sceneId: string, customScene: string | undefined, subject: Subject): string {
  const text = customScene?.trim() || sceneById(sceneId)?.prompt;
  if (!text) throw new Error("Unknown scene.");
  return adaptPronouns(text, subject);
}

export function imageRefs(count: number): string {
  const tags = Array.from({ length: count }, (_, i) => `@Image${i + 1}`);
  return tags.length === 1 ? tags[0] : `${tags.slice(0, -1).join(", ")} and ${tags[tags.length - 1]}`;
}

export function identityLine(subject: Subject, locks: string[], refs: number): string {
  const keep = ["his face", ...locks].map((s) => adaptPronouns(s, subject));
  const who = refs > 1 ? `${imageRefs(refs)} show the same ${noun(subject)}` : `${imageRefs(1)} shows the ${noun(subject)}`;
  return `${who}: keep exactly ${adaptPronouns(keep.join(", "), subject)}.`;
}

/** Still from reference photos (Nano Banana 3 edit). The demo preset's stills were made with it (demo.test.ts). */
export function buildStillPrompt(o: { subject: Subject; locks: string[]; sceneId: string; customScene?: string }): string {
  const locks = o.locks.length ? `, same ${o.locks.join(", same ")}` : "";
  const prefix = adaptPronouns(`The ${noun(o.subject)} shown in the reference images: keep exactly the same face${locks}, same ears and eyes. `, o.subject);
  return prefix + sceneText(o.sceneId, o.customScene, o.subject);
}

/** Still from the trained model (FLUX LoRA): trigger word first, then the locks. */
export function buildLoraStillPrompt(o: { trigger: string; subject: Subject; locks: string[]; sceneId: string; customScene?: string }): string {
  const locks = o.locks.length ? `, ${o.locks.join(", ")}` : "";
  return `photo of ${o.trigger} ${noun(o.subject)}${locks}, ${sceneText(o.sceneId, o.customScene, o.subject)}`;
}

function spokenBlock(script: string, language: Language, subject: Subject, voiceRef: boolean): string {
  const words = script.replace(/\s+/g, " ").trim();
  if (!stripCues(words)) {
    return "He doesn't speak. Quiet room ambience only, no music, no text on screen.".replace(/^He/, subject === "woman" ? "She" : "He");
  }
  const voice = voiceRef ? "with the voice of @Audio1" : `with a casual, natural ${subject === "woman" ? "female" : "male"} voice`;
  const lang = LANGUAGE_NAME[language];
  const cues = extractCues(words).length ? " The words in [brackets] are gestures, not speech." : "";
  return (
    `${adaptPronouns("He talks directly to the camera in", subject)} ${lang.toUpperCase()}, like a real content creator filming ${adaptPronouns("himself", subject)} with an iPhone. ` +
    `One single take, talks fast and natural, small nod on the capitalized words. Only the free hand gestures, 3 gestures max, the hand never touches the face.${cues} ` +
    `Dry iPhone microphone sound, only the voice, no music, zero text on screen.\n` +
    `${adaptPronouns("He", subject)} says, in ${lang}, ${voice}:\n"${words}"`
  );
}

/** One take from the reference photos (Muse Video 2 reference-to-video). */
export function buildMuseReferencePrompt(o: {
  refs: number;
  subject: Subject;
  locks: string[];
  sceneId: string;
  customScene?: string;
  script: string;
  language: Language;
  voiceRef: boolean;
}): string {
  return [
    identityLine(o.subject, o.locks, o.refs),
    "Vertical selfie video, real handheld phone footage, realistic skin texture, not cinematic.",
    sceneText(o.sceneId, o.customScene, o.subject),
    spokenBlock(o.script, o.language, o.subject, o.voiceRef),
  ].join(" ");
}

/** One take from a still (Muse Video 2 image-to-video): the still is the first frame. */
export function buildMuseStillPrompt(o: { subject: Subject; script: string; language: Language }): string {
  return (
    `Image 1 is the first frame: same ${noun(o.subject)}, same room, same light for the whole clip. Handheld feel with a tiny shake. ` +
    spokenBlock(o.script, o.language, o.subject, false)
  );
}

export const DEFAULT_LIPSYNC_MOTION = "natural, enthusiastic talking to the camera, small hand gestures, relaxed head movements";

// ---------------------------------------------------------------------------------------
// Script writing (LLM)

const ScriptDraftSchema = z.object({
  hook: z.string().trim().min(3).max(240),
  body: z.string().trim().min(3).max(1500),
  cta: z.string().trim().min(2).max(240),
  caption: z.string().trim().max(2200),
  hashtags: z
    .array(z.string().trim().regex(/^#?[\p{L}\p{N}_]{1,60}$/u))
    .max(12)
    .transform((tags) => [...new Set(tags.map((t) => (t.startsWith("#") ? t : `#${t}`)))]),
});
export type ScriptDraft = z.infer<typeof ScriptDraftSchema>;

export function scriptSystemPrompt(o: { language: Language; seconds: number; wordsMax: number }): string {
  const lang = LANGUAGE_NAME[o.language];
  return [
    `You write scripts for short vertical videos (TikTok, Reels, Shorts) that a creator says to camera in one take.`,
    `Language: ${lang}, spoken register, short sentences, no emoji in the spoken text.`,
    `Length: about ${o.seconds} seconds, at most ${o.wordsMax} spoken words in total.`,
    "Structure: a hook for the first 2–3 seconds that makes people stop scrolling, a body with one idea, a call to action.",
    "You may add at most 3 gesture cues in square brackets inside the spoken text, e.g. [hand flat on chest]. They are not spoken.",
    "Write words to stress in CAPITALS, sparingly.",
    'Answer with JSON only, no prose and no code fence: {"hook": string, "body": string, "cta": string, "caption": string, "hashtags": string[]}.',
    "caption is the post caption (1–2 lines). hashtags: 3 to 6, without spaces.",
  ].join("\n");
}

/**
 * Parses the model's answer. Models wrap JSON in fences or add a sentence before it
 * despite instructions, so the first {...} block is taken and validated.
 */
export function parseScriptDraft(output: string): ScriptDraft {
  const unfenced = output.replace(/```(?:json)?/gi, "");
  const start = unfenced.indexOf("{");
  const end = unfenced.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("The script model didn't answer with JSON.");
  let data: unknown;
  try {
    data = JSON.parse(unfenced.slice(start, end + 1));
  } catch {
    throw new Error("The script model answered with broken JSON.");
  }
  const parsed = ScriptDraftSchema.safeParse(data);
  if (!parsed.success) throw new Error("The script model's answer is missing parts (hook, body, call to action).");
  return parsed.data;
}

export function joinScript(d: Pick<ScriptDraft, "hook" | "body" | "cta">): string {
  return [d.hook, d.body, d.cta].map((s) => s.trim()).filter(Boolean).join(" ");
}
