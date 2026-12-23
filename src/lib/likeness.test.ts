import { describe, expect, it } from "vitest";
import { LIKENESS_THRESHOLDS, centroid, cosine, formatSpan, judgeFrame, normalize, sampleTimes, summarize, type FrameResult } from "./likeness";

describe("vector math", () => {
  it("cosine: 1 for the same direction, 0 orthogonal, -1 opposite, scale-free", () => {
    expect(cosine([1, 2, 3], [2, 4, 6])).toBeCloseTo(1);
    expect(cosine([1, 0], [0, 1])).toBeCloseTo(0);
    expect(cosine([1, 0], [-3, 0])).toBeCloseTo(-1);
    expect(cosine([0, 0], [1, 0])).toBe(0);
    expect(() => cosine([1], [1, 2])).toThrow(/sizes differ/);
  });

  it("centroid weighs each photo the same, whatever its scale", () => {
    const c = centroid([
      [10, 0],
      [0, 1],
    ]);
    expect(c[0]).toBeCloseTo(Math.SQRT1_2);
    expect(c[1]).toBeCloseTo(Math.SQRT1_2);
    expect(() => centroid([])).toThrow();
    expect(normalize([0, 0])).toEqual([0, 0]);
  });
});

describe("judgeFrame", () => {
  const ref = [1, 0];
  const at = (sim: number) => [sim, Math.sqrt(1 - sim * sim)];

  it("matches at or above the threshold, drifts below", () => {
    expect(judgeFrame({ t: 0, embeddings: [at(LIKENESS_THRESHOLDS.match)] }, ref).verdict).toBe("match");
    expect(judgeFrame({ t: 0, embeddings: [at(LIKENESS_THRESHOLDS.match - 0.01)] }, ref).verdict).toBe("drift");
  });

  it("flags frames with no face or several faces", () => {
    expect(judgeFrame({ t: 1, embeddings: [] }, ref)).toEqual({ t: 1, verdict: "none", similarity: null, faces: 0 });
    const several = judgeFrame({ t: 2, embeddings: [at(0.2), at(0.9)] }, ref);
    expect(several.verdict).toBe("several");
    expect(several.similarity).toBeCloseTo(0.9);
  });
});

describe("sampleTimes", () => {
  it("samples every half second and the last frame", () => {
    expect(sampleTimes(2)).toEqual([0, 0.5, 1, 1.5, 1.95]);
    expect(sampleTimes(0)).toEqual([]);
    expect(sampleTimes(Number.NaN)).toEqual([]);
  });
});

describe("summarize", () => {
  const r = (t: number, verdict: FrameResult["verdict"], similarity: number | null = verdict === "match" ? 0.8 : 0.4): FrameResult => ({
    t,
    verdict,
    similarity: verdict === "none" ? null : similarity,
    faces: verdict === "none" ? 0 : verdict === "several" ? 2 : 1,
  });

  it("holds when every frame matches", () => {
    const s = summarize([r(0, "match"), r(0.5, "match")]);
    expect(s.verdict).toBe("holds");
    expect(s.sentence).toBe("Your face on all 2 frames checked.");
    expect(s.spans).toEqual([]);
  });

  it("merges consecutive flagged frames into one span (the recorded b-roll's cup)", () => {
    const frames = [r(0, "match"), r(0.5, "match"), r(1, "match"), r(1.5, "match"), r(2, "drift", 0.51), r(2.5, "drift", 0.52), r(3, "drift", 0.53), r(3.5, "match"), r(4, "match"), r(4.5, "match"), r(4.95, "match")];
    const s = summarize(frames);
    expect(s.verdict).toBe("drifts");
    expect(s.spans).toEqual([{ from: 2, to: 3, verdict: "drift" }]);
    expect(s.sentence).toBe("Your face on 8 of 11 frames; not clearly you at 2.0–3.0 s.");
    expect(s.worst).toEqual({ t: 2, similarity: 0.51 });
    expect(s.median).toBeCloseTo(0.8);
  });

  it("keeps different problems apart and summarises past three", () => {
    const s = summarize([r(0, "none"), r(0.5, "several"), r(1, "match"), r(1.5, "drift"), r(2, "match"), r(2.5, "none"), r(3, "match"), r(3.5, "match")]);
    expect(s.spans.map((x) => x.verdict)).toEqual(["none", "several", "drift", "none"]);
    expect(s.sentence).toMatch(/, and 1 more\.$/);
    expect(s.counts).toEqual({ match: 4, drift: 1, none: 2, several: 1 });
  });

  it("is lost when most frames are flagged or none match", () => {
    expect(summarize([r(0, "drift"), r(0.5, "drift"), r(1, "match")]).verdict).toBe("lost");
    expect(summarize([r(0, "none")]).verdict).toBe("lost");
    expect(summarize([]).sentence).toBe("No frames checked.");
  });

  it("formats single-frame spans", () => {
    expect(formatSpan({ from: 1.5, to: 1.5, verdict: "several" })).toBe("several faces at 1.5 s");
  });
});
