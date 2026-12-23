import { describe, expect, it } from "vitest";
import { checkDuration, clipSecondsFor, countWords, estimateSpeech, extractCues, stripCues } from "./duration";

const words = (n: number) => Array.from({ length: n }, () => "mot").join(" ");

describe("cues", () => {
  it("strips gesture cues and keeps the speech", () => {
    expect(stripCues("Salut [hand flat on chest] tout le monde")).toBe("Salut tout le monde");
    expect(extractCues("A [nod] B [ hand up ] C []")).toEqual(["nod", "hand up"]);
  });
});

describe("countWords", () => {
  it("counts elisions as one word and ignores punctuation and cues", () => {
    expect(countWords("L'écran… une claque !")).toBe(3);
    expect(countWords("Bon — [shrug] on y va.")).toBe(4);
    expect(countWords("")).toBe(0);
  });
});

describe("estimateSpeech", () => {
  it("gives a range between the slow and fast French rates", () => {
    const e = estimateSpeech(words(30), "fr");
    expect(e.words).toBe(30);
    expect(e.min).toBeCloseTo(10);
    expect(e.max).toBeCloseTo(12);
    expect(e.mid).toBeCloseTo(11);
  });

  it("lands on a measured voice: ElevenLabs' Liam said this 41-word script in 13.44 s", () => {
    // Measured on 17 Dec 2026 (the audio isn't kept; the words and the length are enough).
    const script =
      "Ça y est, je viens enfin de recevoir mon nouveau MacBook Pro ! Et franchement… pour l'instant, j'en suis vraiment content. Le look est top, il est super fin, et l'écran, c'est une claque. Je vous fais un retour complet très vite !";
    const e = estimateSpeech(script, "fr");
    expect(e.words).toBe(41);
    // Liam reads at 3.05 words/s, a touch faster than the fast end (3.0): 0.23 s off.
    expect(Math.abs(e.min - 13.44)).toBeLessThan(0.3);
    expect(e.max).toBeGreaterThan(13.44);
  });

  it("is slower in English", () => {
    expect(estimateSpeech(words(28), "en").min).toBeGreaterThan(estimateSpeech(words(28), "fr").min);
  });
});

describe("clipSecondsFor", () => {
  it("rounds the fast reading up with a breath, within the model's bounds", () => {
    expect(clipSecondsFor(estimateSpeech(words(30)), { min: 4, max: 30 })).toBe(11);
    expect(clipSecondsFor(estimateSpeech(""), { min: 4, max: 30 })).toBe(4);
    expect(clipSecondsFor(estimateSpeech(words(200)), { min: 4, max: 30 })).toBe(30);
  });
});

describe("checkDuration", () => {
  it("says nothing about an empty script", () => {
    expect(checkDuration(estimateSpeech(""), "one-take")).toEqual([]);
  });

  it("blocks a one-take script Muse can't fit, and says how much to cut", () => {
    const issues = checkDuration(estimateSpeech(words(100)), "one-take");
    const error = issues.find((i) => i.level === "error");
    expect(error?.message).toMatch(/30 s at most/);
    expect(error?.message).toMatch(/cut about 10 words/);
  });

  it("warns when only the calm reading overflows Muse", () => {
    // 85 words: 28.3 s fast, 34 s slow.
    const issues = checkDuration(estimateSpeech(words(85)), "one-take");
    expect(issues.some((i) => i.level === "warn" && /May run past Muse's 30 s/.test(i.message))).toBe(true);
    expect(issues.some((i) => i.level === "error")).toBe(false);
  });

  it("lets Studio run past Muse's limit, up to the lip-sync limit", () => {
    expect(checkDuration(estimateSpeech(words(100)), "studio").some((i) => i.level === "error")).toBe(false);
    expect(checkDuration(estimateSpeech(words(200)), "studio").some((i) => /Lip-sync/.test(i.message))).toBe(true);
  });
});
