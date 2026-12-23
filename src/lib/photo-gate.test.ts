import { describe, expect, it } from "vitest";
import { GATE, SET_RULES, dHash, framingOf, gatePhoto, gateSet, hamming, laplacianVariance, pickReferences, poseOf, toGray, type PhotoMeasure } from "./photo-gate";
import { PUBLISHED } from "@/test/published-calibration";

/** Deterministic, well-spread 64-bit hashes, so test photos are never near-duplicates by accident. */
const pseudoHash = (seed: number) => {
  let x = (seed * 0x9e3779b1) >>> 0;
  let hex = "";
  for (let i = 0; i < 16; i++) {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    hex += (x & 15).toString(16);
  }
  return hex;
};

let seq = 0;
const photo = (over: Partial<PhotoMeasure> & { yaw?: number | null; faceH?: number } = {}): PhotoMeasure => {
  const { yaw = 0, faceH = 600, ...rest } = over;
  seq++;
  return {
    id: `p${seq}`,
    width: 1500,
    height: 2000,
    faces: [{ box: [400, 300, faceH * 0.8, faceH], score: 0.95, yaw }],
    sharpness: 300,
    hash: pseudoHash(seq),
    ...rest,
  };
};

describe("single photo rules", () => {
  it("keeps a sharp, large, single-face photo", () => {
    expect(gatePhoto(photo()).verdict).toBe("keep");
  });

  it("rejects no face, several faces, tiny pictures, tiny faces, blur", () => {
    const codes = (m: PhotoMeasure) => gatePhoto(m).reasons.filter((r) => r.level === "reject").map((r) => r.code);
    expect(codes(photo({ faces: [] }))).toEqual(["no-face"]);
    const two = photo();
    two.faces = [two.faces[0], { box: [0, 0, 200, 250], score: 0.9, yaw: 0 }];
    expect(codes(two)).toEqual(["faces"]);
    expect(codes(photo({ width: 300, height: 400 }))).toContain("resolution");
    expect(codes(photo({ faceH: 80 }))).toEqual(["face-size"]);
    expect(codes(photo({ sharpness: GATE.rejectSharpness - 1 }))).toEqual(["blur"]);
  });

  it("warns on borderline resolution, face size and softness", () => {
    expect(gatePhoto(photo({ width: 500, height: 700 })).verdict).toBe("warn");
    expect(gatePhoto(photo({ faceH: 120 })).verdict).toBe("warn");
    expect(gatePhoto(photo({ sharpness: GATE.warnSharpness - 1 })).verdict).toBe("warn");
  });

  it("separates the calibration set's removed photos from the kept ones (src/test/published-calibration.ts)", () => {
    // Removed: 31.1 (motion blur) and 12.6 (smoothed). Kept faces: 107.3 and up.
    for (const s of PUBLISHED.sharpness.removed) expect(gatePhoto(photo({ sharpness: s })).verdict).toBe("reject");
    expect(gatePhoto(photo({ sharpness: PUBLISHED.sharpness.keptMin })).verdict).toBe("keep");
    expect(gatePhoto(photo({ sharpness: PUBLISHED.sharpness.keptMax })).verdict).toBe("keep");
  });

  it("reads pose from yaw and framing from face height", () => {
    expect(poseOf(0)).toBe("frontal");
    expect(poseOf(-15)).toBe("frontal");
    expect(poseOf(30)).toBe("three-quarter");
    expect(poseOf(-70)).toBe("profile");
    expect(poseOf(null)).toBeNull();
    expect(framingOf(700, 2000)).toBe("close-up");
    expect(framingOf(450, 2000)).toBe("medium");
    expect(framingOf(200, 2000)).toBe("full-body");
  });
});

describe("the set", () => {
  const varied = () => [
    ...Array.from({ length: 4 }, () => photo({ yaw: 0, faceH: 700 })),
    photo({ yaw: 30, faceH: 700 }),
    photo({ yaw: -35, faceH: 450 }),
    photo({ yaw: 75, faceH: 450 }),
    photo({ yaw: 5, faceH: 200 }),
  ];

  it("is ready with 8 usable, varied photos", () => {
    const { readiness } = gateSet(varied());
    expect(readiness.usable).toBe(8);
    expect(readiness.ready).toBe(true);
    expect(readiness.missing).toEqual([]);
    expect(readiness.counts).toEqual({ frontal: 5, "three-quarter": 2, profile: 1, "close-up": 5, medium: 2, "full-body": 1 });
  });

  it("says what to add, with numbers", () => {
    const { readiness } = gateSet(Array.from({ length: 6 }, () => photo({ yaw: 0, faceH: 700 })));
    expect(readiness.ready).toBe(false);
    expect(readiness.missing).toEqual([
      "Add 2 more usable photos (8 minimum).",
      "Add 2 three-quarter shots, head turned about 30°.",
      "Add 1 profile shot, side on.",
      "Add 2 waist-up or full-body shots.",
    ]);
  });

  it("warns the softer of two near-duplicates and doesn't count it", () => {
    const a = photo({ sharpness: 200, hash: "ffff0000ffff0000" });
    const b = photo({ sharpness: 400, hash: "ffff0000ffff0003" });
    const { photos, readiness } = gateSet([a, b]);
    expect(hamming(a.hash, b.hash)).toBe(2);
    expect(photos[0].verdict).toBe("warn");
    expect(photos[0].reasons[0].message).toMatch(new RegExp(`Near-duplicate of #${b.id}`));
    expect(photos[1].verdict).toBe("keep");
    expect(readiness.usable).toBe(1);
  });

  it("asks to drop photos past the maximum", () => {
    const many = Array.from({ length: SET_RULES.max + 2 }, () => photo());
    const { readiness } = gateSet(many);
    expect(readiness.ready).toBe(false);
    expect(readiness.missing.at(-1)).toBe("Keep 20 at most: drop 2 of the weakest.");
  });

  it("picks sharp frontal close-ups as references, then the most face detail", () => {
    const set = gateSet([photo({ yaw: 40, faceH: 700 }), photo({ yaw: 0, faceH: 200 }), photo({ yaw: 0, faceH: 700, sharpness: 200 }), photo({ yaw: 0, faceH: 700, sharpness: 500 }), photo({ faces: [] })]);
    const ids = set.photos.map((p) => p.id);
    // A three-quarter close-up shows more of the face than a frontal full-body shot.
    expect(pickReferences(set.photos, 4)).toEqual([ids[3], ids[2], ids[0], ids[1]]);
  });
});

describe("image math", () => {
  const W = 32;
  const H = 32;
  const checker = Float32Array.from({ length: W * H }, (_, i) => ((i % W) + Math.floor(i / W)) % 2 ? 255 : 0);
  const flat = new Float32Array(W * H).fill(128);
  const smooth = Float32Array.from({ length: W * H }, (_, i) => (i % W) * 8);

  it("Laplacian variance: high on crisp edges, zero on flat or linear ramps", () => {
    expect(laplacianVariance(checker, W, H)).toBeGreaterThan(100_000);
    expect(laplacianVariance(flat, W, H)).toBe(0);
    expect(laplacianVariance(smooth, W, H)).toBeCloseTo(0);
  });

  it("converts RGBA to luma", () => {
    expect(Array.from(toGray([255, 255, 255, 255, 0, 0, 0, 255], 2, 1)).map(Math.round)).toEqual([255, 0]);
  });

  it("dHash: 64 bits from a 9×8 thumbnail, stable and comparable", () => {
    const rising = Array.from({ length: 72 }, (_, i) => i % 9);
    const falling = rising.map((v) => 8 - v);
    expect(dHash(rising)).toBe("0000000000000000");
    expect(dHash(falling)).toBe("ffffffffffffffff");
    expect(hamming(dHash(rising), dHash(falling))).toBe(64);
    expect(() => dHash([1, 2, 3])).toThrow();
    expect(hamming("ab", "abc")).toBe(64);
  });
});
