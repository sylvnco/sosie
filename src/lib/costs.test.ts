import { describe, expect, it } from "vitest";
import { OLD_PRICES } from "@/test/prices";
import { MODELS, PRICES, formatDay } from "./catalog";
import { costOfSteps, estimateTake, loraBreakEvenStills, stillLine, trainingEstimate, usd, voiceCloneEstimate, voiceLine, type TakeCostInput } from "./costs";

const base: TakeCostInput = { engine: "one-take", identity: "references", seconds: 10, spokenChars: 0, voice: "eleven", stills: 3, transcribe: false };
const R = OLD_PRICES;

describe("price books", () => {
  it("prices Muse 10 s at $0.80 with current prices and $0.40 with an older book", () => {
    expect(estimateTake(base, PRICES).total).toBeCloseTo(0.8);
    expect(estimateTake(base, OLD_PRICES).total).toBeCloseTo(0.4);
    // No book given: the current one.
    expect(estimateTake(base).total).toBeCloseTo(0.8);
  });

  it("dates both books and says how HeyGen is counted", () => {
    expect(PRICES.asOf).toBe("2026-12-22");
    expect(OLD_PRICES.asOf).toBe("2026-12-17");
    expect(formatDay(PRICES.asOf)).toBe("22 Dec 2026");
    const studio = { ...base, engine: "studio" as const, seconds: 10, spokenChars: 100 };
    expect(estimateTake(studio, PRICES).lines[2].basis).toMatch(/per second at 1080p/);
    expect(estimateTake(studio, R).lines[2].basis).toMatch(/unit assumed = 1 s/);
  });

  it("prices Kling without audio at the current rate", () => {
    expect(estimateTake({ ...base, engine: "broll", seconds: 5, stills: 1 }, PRICES).lines[1].usd).toBeCloseTo(0.56);
  });
});

describe("estimateTake (older book)", () => {
  it("prices a one take at $0.04 per second", () => {
    const e = estimateTake(base, R);
    expect(e.lines).toHaveLength(1);
    expect(e.lines[0].model).toBe(MODELS.museReference);
    expect(e.total).toBeCloseTo(0.4);
  });

  it("adds the stills for a one take from a still", () => {
    const e = estimateTake({ ...base, engine: "one-take-still" }, R);
    expect(e.total).toBeCloseTo(3 * 0.13 + 10 * 0.04);
  });

  it("prices Studio as still + voice + lip-sync per second", () => {
    const e = estimateTake({ ...base, engine: "studio", seconds: 13.4, spokenChars: 250 }, R);
    expect(e.lines.map((l) => l.model)).toEqual([MODELS.stillRefs, MODELS.ttsEleven, MODELS.lipsync]);
    expect(e.total).toBeCloseTo(0.39 + 0.02 + 0.67, 4);
  });

  it("rounds b-roll up to Kling's 5 or 10 s and never transcribes it", () => {
    expect(estimateTake({ ...base, engine: "broll", seconds: 3, identity: "lora", stills: 2, transcribe: true }, R).lines.map((l) => l.model)).toEqual([MODELS.stillLora, MODELS.broll]);
    expect(estimateTake({ ...base, engine: "broll", seconds: 7, stills: 1 }, R).lines[1].usd).toBeCloseTo(1.4);
  });

  it("adds the transcription when asked, by the minute", () => {
    const e = estimateTake({ ...base, transcribe: true }, R);
    expect(e.lines[1].model).toBe(MODELS.stt);
    expect(e.lines[1].usd).toBeCloseTo((10 / 60) * 0.008, 6);
  });

  it("totals equal the sum of the lines", () => {
    const e = estimateTake({ ...base, engine: "studio", seconds: 20, spokenChars: 400, voice: "minimax", identity: "lora", transcribe: true });
    expect(e.total).toBeCloseTo(e.lines.reduce((a, l) => a + l.usd, 0), 4);
  });

  it("names the step each line pays for, so a stopped take can say what it didn't spend", () => {
    const e = estimateTake({ ...base, engine: "studio", seconds: 10, spokenChars: 100, transcribe: true }, R);
    expect(e.lines.map((l) => l.step)).toEqual(["still", "tts", "lipsync", "stt"]);
    // Held after the still: voice, lip-sync and transcription are not spent.
    expect(costOfSteps(e, ["tts", "lipsync", "stt"])).toBeCloseTo(e.total - 0.39, 4);
    expect(costOfSteps(estimateTake({ ...base, engine: "broll", seconds: 5, identity: "lora", stills: 2 }, R), ["broll"])).toBeCloseTo(0.7);
  });
});

describe("other estimates", () => {
  it("prices LoRA stills per megapixel", () => {
    expect(stillLine("lora", 2).usd).toBeCloseTo(2 * 1.1 * 0.035);
  });

  it("prices voices per 1000 characters", () => {
    expect(voiceLine("minimax", 1000).usd).toBeCloseTo(0.1);
    expect(voiceLine("eleven", 500).usd).toBeCloseTo(0.04);
  });

  it("prices training at $6.00 for 2500 steps and cloning at $1.50", () => {
    expect(trainingEstimate(2500).total).toBeCloseTo(6);
    expect(voiceCloneEstimate().total).toBe(1.5);
  });

  it("says when a trained model pays for itself", () => {
    // $6.00 / ($0.13 - $0.0385) = 65.6 → 66 stills.
    expect(loraBreakEvenStills(2500)).toBe(66);
  });
});

describe("usd", () => {
  it("formats amounts, fractions of a cent and unknowns", () => {
    expect(usd(0.823)).toBe("$0.82");
    expect(usd(0.004)).toBe("<$0.01");
    expect(usd(0)).toBe("$0.00");
    expect(usd(null)).toBe("—");
  });
});
