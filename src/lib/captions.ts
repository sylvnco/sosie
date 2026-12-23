import { stripCues } from "./duration";

/**
 * Captions: word timings in, short on-screen cues out.
 *
 * Timings come from one of two sources, and the source travels with them:
 * - "transcribed": ElevenLabs Scribe returned a start and end for each word.
 * - "estimated": no transcription exists (the demo never ran one), so the known
 *   script is spread over the speech in proportion to each word's length, with a
 *   little extra time after punctuation. Good enough to preview; never shown as a
 *   transcription.
 */

export type TimingSource = "transcribed" | "estimated";
export type TimedWord = { text: string; start: number; end: number };
export type Cue = { start: number; end: number; text: string; words: TimedWord[] };
export type Captions = { source: TimingSource; words: TimedWord[]; cues: Cue[] };

/** Weight of a word in the estimate: its letters, plus a pause after punctuation. */
export function wordWeight(word: string): number {
  const letters = word.replace(/[^\p{L}\p{N}]/gu, "").length;
  const pause = /[.!?…]$/.test(word) ? 4 : /[,;:]$/.test(word) ? 2 : 0;
  return Math.max(1, letters) + 1.5 + pause;
}

/**
 * Spreads the script's words over [start, end] seconds. Punctuation that stands alone
 * (" !", " ?" in French typography) is glued to the word before it.
 */
export function estimateWordTimings(script: string, start: number, end: number): TimedWord[] {
  const tokens = stripCues(script).split(/\s+/).filter(Boolean);
  const words: string[] = [];
  for (const t of tokens) {
    if (!/[\p{L}\p{N}]/u.test(t) && words.length > 0) words[words.length - 1] += ` ${t}`;
    else words.push(t);
  }
  if (words.length === 0 || end <= start) return [];
  const weights = words.map(wordWeight);
  const total = weights.reduce((a, b) => a + b, 0);
  const span = end - start;
  let t = start;
  return words.map((text, i) => {
    const d = (weights[i] / total) * span;
    const w = { text, start: round(t), end: round(t + d) };
    t += d;
    return w;
  });
}

/** Scribe's word list (it also returns spacing and audio events) reduced to spoken words. */
export function fromTranscription(words: { text: string; start: number; end: number; type?: string }[]): TimedWord[] {
  return words
    .filter((w) => (w.type ?? "word") === "word" && w.text.trim() !== "")
    .map((w) => ({ text: w.text.trim(), start: w.start, end: w.end }));
}

export type CueOptions = { maxChars: number; maxWords: number; maxSeconds: number };
/** Short cues read best on a phone: one line, a few words, a beat each. */
const DEFAULT_CUE_OPTIONS: CueOptions = { maxChars: 26, maxWords: 5, maxSeconds: 2.2 };

export function groupCues(words: TimedWord[], opts: CueOptions = DEFAULT_CUE_OPTIONS): Cue[] {
  const cues: Cue[] = [];
  let current: TimedWord[] = [];
  const flush = () => {
    if (current.length === 0) return;
    cues.push({
      start: current[0].start,
      end: current[current.length - 1].end,
      text: current.map((w) => w.text).join(" "),
      words: current,
    });
    current = [];
  };
  for (const w of words) {
    if (current.length > 0) {
      const text = [...current, w].map((x) => x.text).join(" ");
      const tooLong = text.length > opts.maxChars || current.length >= opts.maxWords || w.end - current[0].start > opts.maxSeconds;
      if (tooLong) flush();
    }
    current.push(w);
    // A sentence ends the cue: captions shouldn't straddle two thoughts.
    if (/[.!?…]$/.test(w.text)) flush();
  }
  flush();
  return cues;
}

export function buildCaptions(source: TimingSource, words: TimedWord[], opts?: CueOptions): Captions {
  return { source, words, cues: groupCues(words, opts) };
}

/** The cue on screen at time t, if any. */
export function cueAt(cues: Cue[], t: number): Cue | null {
  return cues.find((c) => t >= c.start && t < c.end) ?? null;
}

const round = (n: number) => Math.round(n * 1000) / 1000;

