import { describe, expect, it } from "vitest";
import { buildCaptions, cueAt, estimateWordTimings, fromTranscription, groupCues, wordWeight } from "./captions";

describe("estimateWordTimings", () => {
  it("covers exactly the speech span, in order, without gaps", () => {
    const w = estimateWordTimings("Bonjour à tous, voici mon MacBook.", 0.5, 4.5);
    expect(w[0].start).toBe(0.5);
    expect(w[w.length - 1].end).toBeCloseTo(4.5, 2);
    for (let i = 1; i < w.length; i++) expect(w[i].start).toBeCloseTo(w[i - 1].end, 2);
  });

  it("gives long words and pauses more time", () => {
    expect(wordWeight("extraordinaire")).toBeGreaterThan(wordWeight("le"));
    expect(wordWeight("fin.")).toBeGreaterThan(wordWeight("fin"));
    expect(wordWeight("fin,")).toBeGreaterThan(wordWeight("fin"));
  });

  it("glues French free-standing punctuation to the word before and drops cues", () => {
    const w = estimateWordTimings("Une claque ! [hand on chest] Vraiment ?", 0, 3);
    expect(w.map((x) => x.text)).toEqual(["Une", "claque !", "Vraiment ?"]);
  });

  it("returns nothing for an empty script or an empty span", () => {
    expect(estimateWordTimings("", 0, 3)).toEqual([]);
    expect(estimateWordTimings("Salut", 2, 2)).toEqual([]);
  });
});

describe("fromTranscription", () => {
  it("keeps spoken words only (Scribe also returns spacing and audio events)", () => {
    const words = fromTranscription([
      { text: "Salut", start: 0, end: 0.4, type: "word" },
      { text: " ", start: 0.4, end: 0.45, type: "spacing" },
      { text: "(rires)", start: 0.45, end: 1, type: "audio_event" },
      { text: " toi ", start: 1, end: 1.3 },
    ]);
    expect(words).toEqual([
      { text: "Salut", start: 0, end: 0.4 },
      { text: "toi", start: 1, end: 1.3 },
    ]);
  });
});

describe("groupCues", () => {
  const w = (text: string, start: number, end: number) => ({ text, start, end });

  it("cuts on sentence ends", () => {
    const cues = groupCues([w("Il", 0, 0.2), w("est", 0.2, 0.4), w("là.", 0.4, 0.8), w("Enfin", 0.8, 1.2)]);
    expect(cues.map((c) => c.text)).toEqual(["Il est là.", "Enfin"]);
  });

  it("respects the word, character and time limits", () => {
    const many = Array.from({ length: 12 }, (_, i) => w("mot", i * 0.3, i * 0.3 + 0.3));
    for (const c of groupCues(many)) {
      expect(c.words.length).toBeLessThanOrEqual(5);
      expect(c.text.length).toBeLessThanOrEqual(26);
      expect(c.end - c.start).toBeLessThanOrEqual(2.2 + 1e-9);
    }
    const long = groupCues([w("anticonstitutionnellement", 0, 1), w("vraiment", 1, 1.5)]);
    expect(long).toHaveLength(2);
    const slow = groupCues([w("un", 0, 1), w("deux", 1, 2), w("trois", 2, 3)]);
    expect(slow.map((c) => c.text)).toEqual(["un deux", "trois"]);
  });

  it("finds the cue on screen at a time", () => {
    const { cues } = buildCaptions("estimated", [w("A.", 0, 1), w("B.", 1, 2)]);
    expect(cueAt(cues, 0.5)?.text).toBe("A.");
    expect(cueAt(cues, 1)?.text).toBe("B.");
    expect(cueAt(cues, 2.5)).toBeNull();
  });
});

