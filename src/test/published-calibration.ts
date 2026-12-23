/**
 * The numbers the likeness line (0.55) and the sharpness lines (50 / 90) were set from.
 * Measured on 22 Dec 2026 on a private set: 16 photos of
 * one person, the four clips made from them, and 4 strangers from Human's sample sheet.
 * That set is not published (it is a real person's face), so only these aggregates are:
 * no file, no photo, no per-frame score.
 */
export const PUBLISHED = {
  measuredOn: "a private set, not published",
  measuredAt: "2026-12-22",
  model: "@vladmandic/human 3.3.6 · blazeface + facemesh + faceres (1024-d)",
  /** Usable photos and strangers the line rests on. */
  photos: 13,
  strangers: 4,
  /** Sampled frames of the four generated clips, all hand-labelled. */
  frames: 69,
  summary: {
    referenceLooMin: 0.602,
    referenceLooMedian: 0.796,
    strangerMax: 0.442,
    strangerP95: 0.438,
    generatedFrameMedian: 0.768,
    generatedFrameP05: 0.623,
  },
  /** Laplacian variance on the face: the two photos removed by hand, and the range of the kept ones. */
  sharpness: { removed: [31.1, 12.6], keptMin: 107.3, keptMax: 903.9 },
} as const;
