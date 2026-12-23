/**
 * Likeness check: does the face in a generated video stay the twin's face?
 *
 * Each sampled frame gets a face-identity embedding from an in-browser model
 * (Human's "faceres", 1024 numbers); it is compared, by cosine similarity, with the
 * centroid of the twin's reference photos. No API, no cost, nothing leaves the browser.
 *
 * The thresholds were measured on a private set of photos and clips
 * (kept as aggregates only: src/test/published-calibration.ts). They separate
 * "this embedding model sees the same person" from "it sees someone else"; they are
 * not a biometric guarantee, and a lookalike would pass.
 */

export type Vector = readonly number[];

function norm(v: Vector): number {
  let s = 0;
  for (const x of v) s += x * x;
  return Math.sqrt(s);
}

export function normalize(v: Vector): number[] {
  const n = norm(v);
  return n === 0 ? v.map(() => 0) : v.map((x) => x / n);
}

export function cosine(a: Vector, b: Vector): number {
  if (a.length !== b.length) throw new Error(`Embedding sizes differ (${a.length} vs ${b.length}).`);
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
  const n = norm(a) * norm(b);
  return n === 0 ? 0 : dot / n;
}

/** Mean of the unit vectors, renormalised: each photo weighs the same, whatever its scale. */
export function centroid(vectors: readonly Vector[]): number[] {
  if (vectors.length === 0) throw new Error("No reference embeddings.");
  const dim = vectors[0].length;
  const sum = new Array<number>(dim).fill(0);
  for (const v of vectors) {
    const u = normalize(v);
    for (let i = 0; i < dim; i++) sum[i] += u[i];
  }
  return normalize(sum);
}

export type LikenessThresholds = {
  /** At or above: the same person, as far as the model can tell. */
  match: number;
};

/**
 * Calibrated on a private set (aggregates in
 * src/test/published-calibration.ts):
 * - 13 usable photos of one person, each against the centroid of the 12 others:
 *   0.60 to 0.86 (median 0.80);
 * - strangers' faces (Human's sample sheet) against that centroid: 0.27 to 0.44;
 * - frames of the four clips generated from them: median 0.77, 5th percentile 0.62.
 * 0.55 sits 0.05 under the weakest real photo and 0.11 over the closest stranger.
 * Only 4 strangers were measurable, so the "someone else" side is thin evidence.
 */
export const LIKENESS_THRESHOLDS: LikenessThresholds = { match: 0.55 };

// ---------------------------------------------------------------------------------------
// The twin's own threshold

/**
 * Never lower the line below this, whatever a twin's photos say: 0.03 over the closest
 * stranger measured (0.44). Below it, the score no longer tells people apart.
 */
export const THRESHOLD_FLOOR = 0.47;
/** How far under the twin's weakest real photo the line sits (the calibration set: 0.60 → 0.55). */
const THRESHOLD_MARGIN = 0.05;
/** Fewer photos than this and the leave-one-out spread means little. */
const MIN_PHOTOS_FOR_SPREAD = 4;

/** Each photo's embedding against the centroid of all the others (leave-one-out). */
export function leaveOneOut(vectors: readonly Vector[]): number[] {
  if (vectors.length < 2) return [];
  return vectors.map((v, i) => cosine(v, centroid(vectors.filter((_, j) => j !== i))));
}

export type TwinThreshold = {
  /** The line used for this twin's frames and stills. */
  match: number;
  /** Where it comes from, said next to every score. */
  source: "calibration" | "lowered" | "floor" | "too-few";
  /** Lowest and highest leave-one-out score of the twin's photos, if measured. */
  range: [number, number] | null;
  /** Photos (by index) that score under the default line against the others. */
  below: number[];
  /** Something to tell the person, if their photos disagree. */
  warning: string | null;
};

/**
 * The line for one twin. The default (0.55) was calibrated on one person's face; for
 * someone else, their own photos say whether it fits: if one of them scores under it
 * against the others, their own face would be flagged. Then the line comes down to
 * 0.05 under their weakest photo, never below THRESHOLD_FLOOR, and never up: a set
 * that agrees well keeps the calibrated line, so nothing gets "greener" than measured.
 */
export function twinThreshold(loo: readonly number[], base: number = LIKENESS_THRESHOLDS.match): TwinThreshold {
  if (loo.length < MIN_PHOTOS_FOR_SPREAD) {
    return { match: base, source: "too-few", range: null, below: [], warning: null };
  }
  const min = Math.min(...loo);
  const max = Math.max(...loo);
  const below = loo.map((s, i) => (s < base ? i : -1)).filter((i) => i >= 0);
  const wanted = Math.round((min - THRESHOLD_MARGIN) * 100) / 100;
  if (wanted >= base) return { match: base, source: "calibration", range: [min, max], below, warning: null };
  if (wanted >= THRESHOLD_FLOOR) {
    return {
      match: wanted,
      source: "lowered",
      range: [min, max],
      below,
      warning: below.length
        ? `${below.length} of your photos ${below.length > 1 ? "score" : "scores"} under ${base.toFixed(2)}: your line is ${wanted.toFixed(2)}.`
        : null,
    };
  }
  return {
    match: THRESHOLD_FLOOR,
    source: "floor",
    range: [min, max],
    below,
    warning: `Your photos disagree (down to ${min.toFixed(2)}): remove any that isn't clearly you.`,
  };
}

export const THRESHOLD_SOURCE: Record<TwinThreshold["source"], string> = {
  calibration: "calibrated; your photos agree above it",
  lowered: "lowered to 0.05 under your weakest photo",
  floor: "at its floor: your photos disagree",
  "too-few": "calibrated; too few photos to check it on yours",
};

// ---------------------------------------------------------------------------------------
// Stills: only film a still that is you

export type StillCheck = { faces: number; similarity: number | null };
export type StillVerdict =
  | { ok: true; similarity: number }
  | { ok: false; reason: "several" | "below" | "none" | "unchecked"; text: string; similarity: number | null };

function judgeStill(c: StillCheck, match: number): StillVerdict {
  if (c.faces === 0 || (c.faces > 0 && c.similarity == null)) return { ok: false, reason: c.faces === 0 ? "none" : "unchecked", text: c.faces === 0 ? "No face" : "Not measured", similarity: null };
  if (c.faces > 1) return { ok: false, reason: "several", text: `${c.faces} faces`, similarity: c.similarity };
  if (c.similarity! < match) return { ok: false, reason: "below", text: "Not clearly you", similarity: c.similarity };
  return { ok: true, similarity: c.similarity! };
}

/**
 * Which still to film, if any. A still with several faces, no face, or a face under the
 * line is excluded; of the others, the preferred one (the preset's recorded pick) if it
 * passes, else the closest to the twin. Null: nothing passes, and nothing gets filmed.
 */
export function chooseStill(checks: readonly StillCheck[], match: number, preferred?: number | null): { pick: number | null; verdicts: StillVerdict[] } {
  const verdicts = checks.map((c) => judgeStill(c, match));
  if (preferred != null && verdicts[preferred]?.ok) return { pick: preferred, verdicts };
  let pick: number | null = null;
  verdicts.forEach((v, i) => {
    if (v.ok && (pick == null || v.similarity > (verdicts[pick] as { similarity: number }).similarity)) pick = i;
  });
  return { pick, verdicts };
}

/**
 * When the rule beats the score: a still that scores higher than the recommended one and
 * is refused anyway ("#1 scores higher (0.79) and is still refused: 2 faces."). Null when
 * the recommended still is also the best score.
 */
export function refusedAbove(checks: readonly StillCheck[], match: number, pick: number | null | undefined): string | null {
  if (pick == null) return null;
  const { verdicts } = chooseStill(checks, match);
  const chosen = checks[pick]?.similarity;
  if (chosen == null) return null;
  let best: number | null = null;
  checks.forEach((c, i) => {
    if (i === pick || verdicts[i]?.ok || c.similarity == null || c.similarity <= chosen) return;
    if (best == null || c.similarity > checks[best].similarity!) best = i;
  });
  if (best == null) return null;
  const v = verdicts[best] as Extract<StillVerdict, { ok: false }>;
  const why = v.reason === "several" ? `${checks[best].faces} faces` : v.text.toLowerCase();
  return `#${best + 1} scores higher (${checks[best].similarity!.toFixed(2)}) and is still refused: ${why}.`;
}


/** The reference photo closest to a face, for showing a flagged frame next to "you". */
export function closestReference(face: Vector, references: readonly { id: string; vector: Vector }[]): { id: string; similarity: number } | null {
  let best: { id: string; similarity: number } | null = null;
  for (const r of references) {
    const s = cosine(face, r.vector);
    if (!best || s > best.similarity) best = { id: r.id, similarity: s };
  }
  return best;
}

export type FrameVerdict = "match" | "drift" | "none" | "several";

export type FrameFaces = { t: number; embeddings: Vector[] };
export type FrameResult = { t: number; verdict: FrameVerdict; similarity: number | null; faces: number };

export function judgeFrame(frame: FrameFaces, ref: Vector, th: LikenessThresholds = LIKENESS_THRESHOLDS): FrameResult {
  const faces = frame.embeddings.length;
  if (faces === 0) return { t: frame.t, verdict: "none", similarity: null, faces };
  // Several faces: report the best match, but the frame is flagged either way.
  const similarity = Math.max(...frame.embeddings.map((e) => cosine(e, ref)));
  if (faces > 1) return { t: frame.t, verdict: "several", similarity, faces };
  return { t: frame.t, verdict: similarity >= th.match ? "match" : "drift", similarity, faces };
}

export type Span = { from: number; to: number; verdict: Exclude<FrameVerdict, "match"> };

export type LikenessSummary = {
  frames: number;
  counts: Record<FrameVerdict, number>;
  /** Median similarity of frames with exactly one face. */
  median: number | null;
  worst: { t: number; similarity: number } | null;
  /** Consecutive flagged frames merged, so "drifts 6.5–7.5 s" reads as one event. */
  spans: Span[];
  verdict: "holds" | "drifts" | "lost";
  sentence: string;
};

/** Times of samples: every `step` seconds from 0, and the last frame. */
export function sampleTimes(duration: number, step = 0.5): number[] {
  if (!(duration > 0)) return [];
  const times: number[] = [];
  for (let t = 0; t < duration - 0.05; t += step) times.push(Math.round(t * 100) / 100);
  times.push(Math.round(Math.max(0, duration - 0.05) * 100) / 100);
  return [...new Set(times)];
}

export function summarize(results: FrameResult[], step = 0.5): LikenessSummary {
  const counts: Record<FrameVerdict, number> = { match: 0, drift: 0, none: 0, several: 0 };
  for (const r of results) counts[r.verdict]++;
  const single = results.filter((r) => r.faces === 1 && r.similarity != null).map((r) => r.similarity!);
  const sorted = [...single].sort((a, b) => a - b);
  const median = sorted.length === 0 ? null : sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
  const worstFrame = results.filter((r) => r.faces === 1 && r.similarity != null).sort((a, b) => a.similarity! - b.similarity!)[0];

  const spans: Span[] = [];
  for (const r of results) {
    if (r.verdict === "match") continue;
    const last = spans[spans.length - 1];
    if (last && last.verdict === r.verdict && r.t - last.to <= step + 1e-6) last.to = r.t;
    else spans.push({ from: r.t, to: r.t, verdict: r.verdict });
  }

  const n = results.length;
  const flagged = n - counts.match;
  const verdict: LikenessSummary["verdict"] = n === 0 || counts.match === 0 ? "lost" : flagged === 0 ? "holds" : flagged / n > 0.5 ? "lost" : "drifts";
  return {
    frames: n,
    counts,
    median,
    worst: worstFrame ? { t: worstFrame.t, similarity: worstFrame.similarity! } : null,
    spans,
    verdict,
    sentence: describe(n, counts, spans),
  };
}

/**
 * What a flagged frame is called. A score under the line means the model doesn't clearly
 * see you: on the calibration set's hand-labelled frames, every such frame was the same
 * person with a cup over the mouth, not someone else. So it isn't called a drift.
 */
const LABEL: Record<Span["verdict"], string> = { drift: "not clearly you", none: "no face", several: "several faces" };

/** What the line means, said wherever its number is shown. */
export const LIKENESS_LINE_HELP = "A face scoring at or above this line is read as you. Scores go from 0 (someone else) to 1 (identical); strangers measured up to 0.44.";

export function formatSpan(s: Span): string {
  const at = s.from === s.to ? `${s.from.toFixed(1)} s` : `${s.from.toFixed(1)}–${s.to.toFixed(1)} s`;
  return `${LABEL[s.verdict]} at ${at}`;
}

function describe(n: number, counts: Record<FrameVerdict, number>, spans: Span[]): string {
  if (n === 0) return "No frames checked.";
  if (counts.match === n) return `Your face on all ${n} frames checked.`;
  const head = `Your face on ${counts.match} of ${n} frames`;
  const shown = spans.slice(0, 3).map(formatSpan);
  const more = spans.length > 3 ? `, and ${spans.length - 3} more` : "";
  return `${head}; ${shown.join(", ")}${more}.`;
}
