import { describe, expect, it } from "vitest";
import { THRESHOLD_FLOOR, chooseStill, closestReference, cosine, leaveOneOut, twinThreshold } from "./likeness";
import { PUBLISHED } from "@/test/published-calibration";

describe("twinThreshold", () => {
  it("keeps 0.55 for a set like the calibration set: 13 photos agreeing from 0.60 to 0.86", () => {
    // The published spread (weakest 0.602, median 0.796); the photos in between are made up.
    const loo = [0.602, 0.858, 0.796, 0.81, 0.77, 0.83, 0.74, 0.69, 0.8, 0.82, 0.78, 0.71, 0.85];
    expect(Math.min(...loo)).toBe(PUBLISHED.summary.referenceLooMin);
    expect(loo).toHaveLength(PUBLISHED.photos);
    const t = twinThreshold(loo);
    expect(t.match).toBe(0.55);
    expect(t.source).toBe("calibration");
    expect(t.range![0]).toBeCloseTo(0.602, 3);
    expect(t.range![1]).toBeCloseTo(0.858, 3);
    expect(t.below).toEqual([]);
    expect(t.warning).toBeNull();
  });

  it("comes down to 0.05 under the weakest photo when one would be flagged, and says so", () => {
    const t = twinThreshold([0.81, 0.78, 0.52, 0.74, 0.69]);
    expect(t.match).toBe(0.47);
    expect(t.source).toBe("lowered");
    expect(t.below).toEqual([2]);
    expect(t.warning).toMatch(/1 of your photos scores under 0.55/);
  });

  it("lowers quietly when every photo passes but the margin is thin", () => {
    const t = twinThreshold([0.8, 0.58, 0.75, 0.7]);
    expect(t.match).toBe(0.53);
    expect(t.warning).toBeNull();
  });

  it("never goes under the floor: an incoherent set gets a warning, not a line anyone passes", () => {
    const t = twinThreshold([0.82, 0.79, 0.3, 0.77]);
    expect(t.match).toBe(THRESHOLD_FLOOR);
    expect(t.source).toBe("floor");
    expect(t.warning).toMatch(/disagree/);
  });

  it("never goes up, and needs a few photos to say anything", () => {
    expect(twinThreshold([0.95, 0.96, 0.97, 0.94]).match).toBe(0.55);
    expect(twinThreshold([0.3, 0.9]).source).toBe("too-few");
  });
});

describe("leaveOneOut", () => {
  it("scores each vector against the centroid of the others", () => {
    const loo = leaveOneOut([
      [1, 0],
      [1, 0.1],
      [0, 1],
    ]);
    expect(loo).toHaveLength(3);
    expect(loo[2]).toBeLessThan(loo[0]);
    expect(leaveOneOut([[1, 0]])).toEqual([]);
  });
});

describe("chooseStill", () => {
  it("films nothing when no still is close enough: [0.41, 0.38]", () => {
    const { pick, verdicts } = chooseStill(
      [
        { faces: 1, similarity: 0.41 },
        { faces: 1, similarity: 0.38 },
      ],
      0.55,
    );
    expect(pick).toBeNull();
    expect(verdicts.map((v) => !v.ok && v.reason)).toEqual(["below", "below"]);
    expect(!verdicts[0].ok && verdicts[0].text).toBe("Not clearly you");
  });

  it("skips the closest still when it has a passer-by: [0.81 (2 faces), 0.62] → #2", () => {
    const { pick, verdicts } = chooseStill(
      [
        { faces: 2, similarity: 0.81 },
        { faces: 1, similarity: 0.62 },
      ],
      0.55,
    );
    expect(pick).toBe(1);
    expect(!verdicts[0].ok && verdicts[0].reason).toBe("several");
  });

  it("keeps the recorded pick if it passes, else the closest passing one", () => {
    const checks = [
      { faces: 1, similarity: 0.79 },
      { faces: 1, similarity: 0.84 },
      { faces: 1, similarity: 0.83 },
    ];
    expect(chooseStill(checks, 0.55, 0).pick).toBe(0);
    expect(chooseStill(checks, 0.55).pick).toBe(1);
    expect(chooseStill([{ faces: 0, similarity: null }, ...checks], 0.55, 0).pick).toBe(2);
  });

  it("excludes the still with a passer-by, even when it scores higher", () => {
    const cafe = [
      { faces: 2, similarity: 0.794 },
      { faces: 1, similarity: 0.767 },
    ];
    expect(chooseStill(cafe, 0.55).pick).toBe(1);
  });
});

describe("closestReference", () => {
  it("names the reference photo nearest to a face", () => {
    const refs = [
      { id: "02", vector: [1, 0] },
      { id: "12", vector: [0.6, 0.8] },
    ];
    expect(closestReference([0.5, 0.86], refs)).toEqual({ id: "12", similarity: cosine([0.5, 0.86], [0.6, 0.8]) });
    expect(closestReference([1, 0], [])).toBeNull();
  });
});
