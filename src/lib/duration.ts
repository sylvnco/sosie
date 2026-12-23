import { MODEL_LIMITS, type EngineId } from "./catalog";

/**
 * How long a script takes to say. A range, not a number: the same French text lasts
 * longer read calmly than said by an excited creator. A measured voice checks the
 * fast end: ElevenLabs "Liam" said a 41-word French script in 13.44 s, 3.05 words/s,
 * where the estimate says 13.7 to 16.4 s (duration.test.ts).
 */

export type Language = "fr" | "en";

/** Spoken words per second, slow and fast ends, pauses included. */
export const SPEECH_RATES: Record<Language, { slow: number; fast: number }> = {
  fr: { slow: 2.5, fast: 3.0 },
  en: { slow: 2.3, fast: 2.8 },
};

/** Gesture cues such as `[hand flat on chest]` are stage directions, not speech. */
const CUE = /\[[^\]]*\]/g;

export function stripCues(script: string): string {
  return script.replace(CUE, " ").replace(/\s+/g, " ").trim();
}

export function extractCues(script: string): string[] {
  return [...script.matchAll(CUE)].map((m) => m[0].slice(1, -1).trim()).filter(Boolean);
}

/** Words as a listener hears them: "l'écran" is one, "—" or "…" are none. */
export function countWords(text: string): number {
  return stripCues(text)
    .split(/\s+/)
    .filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

export type SpeechEstimate = { words: number; min: number; max: number; mid: number };

export function estimateSpeech(script: string, language: Language = "fr"): SpeechEstimate {
  const words = countWords(script);
  const { slow, fast } = SPEECH_RATES[language];
  const min = words / fast;
  const max = words / slow;
  return { words, min, max, mid: (min + max) / 2 };
}

/** Seconds a video model should be asked for: the fast reading, rounded up, plus a breath. */
export function clipSecondsFor(estimate: SpeechEstimate, bounds: { min: number; max: number }): number {
  const wanted = Math.ceil(estimate.min + 0.5);
  return Math.min(bounds.max, Math.max(bounds.min, wanted));
}

export type DurationIssue = { level: "error" | "warn"; message: string };

/**
 * What to tell the writer about length, for the engine that will film it. Errors block a take (the model would cut the speech); warnings don't.
 */
export function checkDuration(estimate: SpeechEstimate, engine: EngineId, language: Language = "fr"): DurationIssue[] {
  const issues: DurationIssue[] = [];
  if (estimate.words === 0) return issues;
  const { fast } = SPEECH_RATES[language];
  const seconds = (n: number) => `${n.toFixed(1)} s`;

  if (engine === "one-take" || engine === "one-take-still") {
    const limit = MODEL_LIMITS.museMaxSeconds;
    if (estimate.min > limit) {
      const cut = Math.ceil(estimate.words - limit * fast);
      issues.push({
        level: "error",
        message: `Too long for Muse (${limit} s at most): cut about ${cut} word${cut > 1 ? "s" : ""} or use Studio.`,
      });
    } else if (estimate.max > limit) {
      issues.push({
        level: "warn",
        message: `May run past Muse's ${limit} s (${seconds(estimate.max)}): the end could be cut.`,
      });
    }
  }
  if (engine === "studio" && estimate.min > MODEL_LIMITS.lipsyncMaxSeconds) {
    issues.push({ level: "error", message: `Lip-sync takes ${MODEL_LIMITS.lipsyncMaxSeconds} s of voice at most; this needs ${seconds(estimate.min)}.` });
  }

  return issues;
}
