/**
 * Photo quality gate: which of your photos can build a twin, decided in the browser
 * before anything is uploaded or paid for.
 *
 * The browser measures (src/lib/face.ts: faces, head pose, sharpness, a perceptual
 * hash); this file only judges, so every rule is a plain function with a test.
 * Thresholds are explained next to each rule.
 */

export type Box = readonly [x: number, y: number, w: number, h: number];

export type FaceMeasure = {
  box: Box;
  score: number;
  /** Head yaw in degrees (0 = facing the lens), null when the mesh couldn't tell. */
  yaw: number | null;
};

export type PhotoMeasure = {
  id: string;
  width: number;
  height: number;
  faces: FaceMeasure[];
  /** Variance of the Laplacian on the face crop (at most 384 px tall). Null without a face. */
  sharpness: number | null;
  /** 64-bit difference hash of the whole picture, hex. */
  hash: string;
};

export type Pose = "frontal" | "three-quarter" | "profile";
export type Framing = "close-up" | "medium" | "full-body";
type GateVerdict = "keep" | "warn" | "reject";
type GateReason = { level: "warn" | "reject"; code: string; message: string };

export type GatedPhoto = {
  id: string;
  verdict: GateVerdict;
  reasons: GateReason[];
  pose: Pose | null;
  framing: Framing | null;
  facePx: number | null;
  sharpness: number | null;
};

export const GATE = {
  /**
   * Shorter side of the picture. Phone photos are 3000 px and more; under 384 px the
   * trainer and the generators have to invent the detail. (The demo ships downscaled
   * copies, 431–1024 px, so #01 at 442 px gets the low-resolution warning.)
   */
  minSide: 384,
  warnSide: 640,
  /** Face height in pixels. Below 96 px a face is a smudge to an identity model. */
  minFacePx: 96,
  warnFacePx: 160,
  /**
   * Sharpness of the face: Laplacian variance at the face's own resolution (capped at
   * 384 px tall). Measured on the calibration set (src/test/published-calibration.ts): the two
   * photos removed from it score 31 (motion blur) and 12.6 (smoothed); the 13 kept faces
   * score 107 to 904. Two negative examples is thin evidence; the lines sit between them.
   */
  rejectSharpness: 50,
  warnSharpness: 90,
  /** Hamming distance between hashes (of 64 bits) under which two photos are near-duplicates. */
  duplicateBits: 6,
  /** |yaw| in degrees. */
  frontalMaxYaw: 15,
  threeQuarterMaxYaw: 50,
  /**
   * Face height over picture height: a third and more is a close-up; a fifth is about
   * waist-up; under that the body is in frame (a standing full-body face is ~1/8).
   */
  closeUpMin: 0.3,
  mediumMin: 0.2,
} as const;

export function poseOf(yaw: number | null): Pose | null {
  if (yaw == null) return null;
  const a = Math.abs(yaw);
  return a <= GATE.frontalMaxYaw ? "frontal" : a <= GATE.threeQuarterMaxYaw ? "three-quarter" : "profile";
}

export function framingOf(faceHeight: number, pictureHeight: number): Framing {
  const r = faceHeight / pictureHeight;
  return r >= GATE.closeUpMin ? "close-up" : r >= GATE.mediumMin ? "medium" : "full-body";
}

export function gatePhoto(m: PhotoMeasure): GatedPhoto {
  const reasons: GateReason[] = [];
  const side = Math.min(m.width, m.height);
  if (side < GATE.minSide) reasons.push({ level: "reject", code: "resolution", message: `Too small (${side} px, needs ${GATE.minSide})` });
  else if (side < GATE.warnSide) reasons.push({ level: "warn", code: "resolution", message: `Low resolution (${side} px)` });

  const face = m.faces[0];
  if (m.faces.length === 0) {
    reasons.push({ level: "reject", code: "no-face", message: "No face" });
  } else if (m.faces.length > 1) {
    reasons.push({ level: "reject", code: "faces", message: `${m.faces.length} faces: crop to just you` });
  }

  const facePx = face ? Math.round(face.box[3]) : null;
  if (facePx != null && m.faces.length === 1) {
    if (facePx < GATE.minFacePx) reasons.push({ level: "reject", code: "face-size", message: `Face too small (${facePx} px, needs ${GATE.minFacePx})` });
    else if (facePx < GATE.warnFacePx) reasons.push({ level: "warn", code: "face-size", message: `Small face (${facePx} px)` });
  }

  if (m.sharpness != null && m.faces.length === 1) {
    if (m.sharpness < GATE.rejectSharpness) reasons.push({ level: "reject", code: "blur", message: "Blurry face" });
    else if (m.sharpness < GATE.warnSharpness) reasons.push({ level: "warn", code: "blur", message: "Slightly soft face" });
  }

  const verdict: GateVerdict = reasons.some((r) => r.level === "reject") ? "reject" : reasons.length ? "warn" : "keep";
  return {
    id: m.id,
    verdict,
    reasons,
    pose: m.faces.length === 1 ? poseOf(face.yaw) : null,
    framing: m.faces.length === 1 ? framingOf(face.box[3], m.height) : null,
    facePx,
    sharpness: m.sharpness,
  };
}

// ---------------------------------------------------------------------------------------
// The set

export const SET_RULES = {
  min: 8,
  max: 20,
  /** What a twin needs to be seen from more than one angle and distance. */
  wanted: { frontal: 4, "three-quarter": 2, profile: 1, "close-up": 3, "medium-or-full": 2 },
} as const;

type Readiness = {
  usable: number;
  ready: boolean;
  /** Actionable, most important first: "Add 2 three-quarter shots". */
  missing: string[];
  counts: Record<Pose | Framing, number>;
};

export type GatedSet = { photos: GatedPhoto[]; readiness: Readiness };

export function hamming(a: string, b: string): number {
  if (a.length !== b.length) return 64;
  let d = 0;
  for (let i = 0; i < a.length; i++) {
    let x = parseInt(a[i], 16) ^ parseInt(b[i], 16);
    while (x) {
      d += x & 1;
      x >>= 1;
    }
  }
  return d;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * Judges each photo, then the set: near-duplicates (the second of a pair is warned,
 * the sharper is kept), counts per pose and framing, and what's missing.
 */
export function gateSet(measures: PhotoMeasure[]): GatedSet {
  const photos = measures.map(gatePhoto);

  // Near-duplicates: compare each usable photo with the usable ones before it.
  const usableIdx = photos.map((p, i) => (p.verdict !== "reject" ? i : -1)).filter((i) => i >= 0);
  for (let a = 0; a < usableIdx.length; a++) {
    for (let b = 0; b < a; b++) {
      const i = usableIdx[a];
      const j = usableIdx[b];
      if (photos[j].reasons.some((r) => r.code === "duplicate")) continue;
      if (hamming(measures[i].hash, measures[j].hash) <= GATE.duplicateBits) {
        const iSharper = (measures[i].sharpness ?? 0) > (measures[j].sharpness ?? 0);
        const keep = iSharper ? i : j;
        const drop = iSharper ? j : i;
        const dropped = photos[drop];
        if (!dropped.reasons.some((r) => r.code === "duplicate")) {
          dropped.reasons.push({ level: "warn", code: "duplicate", message: `Near-duplicate of #${photos[keep].id}` });
          if (dropped.verdict === "keep") dropped.verdict = "warn";
        }
      }
    }
  }

  const usable = photos.filter((p) => p.verdict !== "reject" && !p.reasons.some((r) => r.code === "duplicate"));
  const counts: Record<Pose | Framing, number> = { frontal: 0, "three-quarter": 0, profile: 0, "close-up": 0, medium: 0, "full-body": 0 };
  for (const p of usable) {
    if (p.pose) counts[p.pose]++;
    if (p.framing) counts[p.framing]++;
  }

  const missing: string[] = [];
  if (usable.length < SET_RULES.min) missing.push(`Add ${plural(SET_RULES.min - usable.length, "more usable photo")} (${SET_RULES.min} minimum).`);
  const w = SET_RULES.wanted;
  if (counts.frontal < w.frontal) missing.push(`Add ${plural(w.frontal - counts.frontal, "frontal shot")}, facing the lens.`);
  if (counts["three-quarter"] < w["three-quarter"]) missing.push(`Add ${plural(w["three-quarter"] - counts["three-quarter"], "three-quarter shot")}, head turned about 30°.`);
  if (counts.profile < w.profile) missing.push(`Add ${plural(w.profile - counts.profile, "profile shot")}, side on.`);
  if (counts["close-up"] < w["close-up"]) missing.push(`Add ${plural(w["close-up"] - counts["close-up"], "close-up")}, face filling a third of the frame.`);
  const wider = counts.medium + counts["full-body"];
  if (wider < w["medium-or-full"]) missing.push(`Add ${plural(w["medium-or-full"] - wider, "waist-up or full-body shot")}.`);
  if (usable.length > SET_RULES.max) missing.push(`Keep ${SET_RULES.max} at most: drop ${usable.length - SET_RULES.max} of the weakest.`);

  // Ready = enough usable photos; angle gaps lower quality but don't block.
  const ready = usable.length >= SET_RULES.min && usable.length <= SET_RULES.max;
  return { photos, readiness: { usable: usable.length, ready, missing, counts } };
}

/**
 * The photos sent as references with each generation: sharp frontal close-ups first,
 * since the generator copies the face from them.
 */
/**
 * `object-position` that keeps a face in view when a picture is cropped to fill a frame
 * (`object-fit: cover`): the face's centre goes as close to the frame's centre as the
 * picture allows. Returns CSS percentages, or "50% 50%" without a face.
 */
export function coverFocus(picture: { width: number; height: number }, box: Box | null | undefined, frameAspect: number): string {
  if (!box || picture.width <= 0 || picture.height <= 0) return "50% 50%";
  // Frame height = 1, width = frameAspect; the picture is scaled to cover it.
  const s = Math.max(frameAspect / picture.width, 1 / picture.height);
  const axis = (centre: number, size: number, frame: number) => {
    const overflow = size * s - frame;
    if (overflow <= 1e-9) return 50;
    return Math.round(Math.min(1, Math.max(0, (centre * s - frame / 2) / overflow)) * 1000) / 10;
  };
  const [x, y, w, h] = box;
  return `${axis(x + w / 2, picture.width, frameAspect)}% ${axis(y + h / 2, picture.height, 1)}%`;
}

export function pickReferences(photos: GatedPhoto[], count: number): string[] {
  const rank = (p: GatedPhoto) =>
    (p.verdict === "keep" ? 0 : 10) + (p.pose === "frontal" ? 0 : p.pose === "three-quarter" ? 2 : 4) + (p.framing === "close-up" ? 0 : p.framing === "medium" ? 1 : 3);
  return photos
    .filter((p) => p.verdict !== "reject")
    .sort((a, b) => rank(a) - rank(b) || (b.sharpness ?? 0) - (a.sharpness ?? 0))
    .slice(0, count)
    .map((p) => p.id);
}

// ---------------------------------------------------------------------------------------
// Image math, on grayscale pixel arrays (0..255), so it runs in tests without a browser.

export function toGray(rgba: ArrayLike<number>, width: number, height: number): Float32Array {
  const g = new Float32Array(width * height);
  for (let i = 0; i < width * height; i++) g[i] = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
  return g;
}

/** Variance of the 4-neighbour Laplacian: high on crisp edges, low on blur. */
export function laplacianVariance(gray: ArrayLike<number>, width: number, height: number): number {
  if (width < 3 || height < 3) return 0;
  let sum = 0;
  let sumSq = 0;
  let n = 0;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const v = gray[i - 1] + gray[i + 1] + gray[i - width] + gray[i + width] - 4 * gray[i];
      sum += v;
      sumSq += v * v;
      n++;
    }
  }
  const mean = sum / n;
  return sumSq / n - mean * mean;
}


/** Difference hash of a 9×8 grayscale thumbnail: 64 bits, as 16 hex digits. */
export function dHash(gray9x8: ArrayLike<number>): string {
  if (gray9x8.length !== 72) throw new Error("dHash needs a 9×8 thumbnail.");
  let hex = "";
  for (let y = 0; y < 8; y++) {
    let byte = 0;
    for (let x = 0; x < 8; x++) {
      byte = (byte << 1) | (gray9x8[y * 9 + x] > gray9x8[y * 9 + x + 1] ? 1 : 0);
    }
    hex += byte.toString(16).padStart(2, "0");
  }
  return hex;
}
