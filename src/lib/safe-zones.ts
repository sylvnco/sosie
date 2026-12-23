import type { FrameRect, Platform, SafeInsets } from "./catalog";

/**
 * Where on a 9:16 frame nothing of the platform's own UI covers the video, as
 * fractions of the frame (0..1). Posting the same video to several platforms means
 * keeping text inside all of their safe areas at once: the intersection.
 */

export type Rect = FrameRect;

export function safeRect(insets: SafeInsets): Rect {
  return { x: insets.left, y: insets.top, w: 1 - insets.left - insets.right, h: 1 - insets.top - insets.bottom };
}

/** The strictest inset of each side: the area safe on every one of these platforms. */
export function sharedInsets(platforms: readonly Platform[]): SafeInsets {
  if (platforms.length === 0) return { top: 0, right: 0, bottom: 0, left: 0 };
  return {
    top: Math.max(...platforms.map((p) => p.safe.top)),
    right: Math.max(...platforms.map((p) => p.safe.right)),
    bottom: Math.max(...platforms.map((p) => p.safe.bottom)),
    left: Math.max(...platforms.map((p) => p.safe.left)),
  };
}

/**
 * Where captions go: a band across the safe area, its bottom at 80% of the safe
 * height, low enough to leave the face clear and high enough to clear the caption
 * and buttons of every selected platform.
 */
export function captionBand(insets: SafeInsets, bandHeight = 0.09): Rect {
  const safe = safeRect(insets);
  const bottom = safe.y + safe.h * 0.8;
  return { x: safe.x, y: bottom - bandHeight, w: safe.w, h: bandHeight };
}
