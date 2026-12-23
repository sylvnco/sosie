import { describe, expect, it } from "vitest";
import { PLATFORMS, platformById } from "./catalog";
import { captionBand, safeRect, sharedInsets, type Rect } from "./safe-zones";

/** Whether two rectangles overlap (touching edges don't count). */
function intersects(a: Rect, b: Rect, eps = 1e-9): boolean {
  return a.x < b.x + b.w - eps && b.x < a.x + a.w - eps && a.y < b.y + b.h - eps && b.y < a.y + a.h - eps;
}

function contains(outer: Rect, inner: Rect, eps = 1e-9): boolean {
  return inner.x >= outer.x - eps && inner.y >= outer.y - eps && inner.x + inner.w <= outer.x + outer.w + eps && inner.y + inner.h <= outer.y + outer.h + eps;
}

describe("safe zones", () => {
  it("turns insets into the uncovered rectangle", () => {
    const r = safeRect({ top: 0.1, right: 0.2, bottom: 0.3, left: 0.05 });
    expect(r.x).toBeCloseTo(0.05);
    expect(r.y).toBeCloseTo(0.1);
    expect(r.w).toBeCloseTo(0.75);
    expect(r.h).toBeCloseTo(0.6);
  });

  it("the shared area is inside each platform's own safe area", () => {
    const shared = safeRect(sharedInsets(PLATFORMS));
    for (const p of PLATFORMS) expect(contains(safeRect(p.safe), shared)).toBe(true);
    expect(sharedInsets([platformById("reels")])).toEqual(platformById("reels").safe);
    expect(sharedInsets([])).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
  });

  it("every platform keeps a usable area", () => {
    for (const p of PLATFORMS) {
      const r = safeRect(p.safe);
      expect(r.w).toBeGreaterThan(0.6);
      expect(r.h).toBeGreaterThan(0.6);
    }
  });

  it("tells overlapping rectangles from ones that only touch", () => {
    expect(intersects({ x: 0, y: 0, w: 0.5, h: 0.5 }, { x: 0.4, y: 0.4, w: 0.5, h: 0.5 })).toBe(true);
    expect(intersects({ x: 0, y: 0, w: 0.5, h: 0.5 }, { x: 0.5, y: 0, w: 0.5, h: 0.5 })).toBe(false);
  });

  it("never lets the safe area or the captions cross a button the phone frame draws", () => {
    for (const p of PLATFORMS) {
      const safe = safeRect(p.safe);
      for (const [part, rect] of Object.entries(p.chrome)) {
        expect(intersects(safe, rect), `${p.name} ${part}`).toBe(false);
        // Every chrome element stays on the screen.
        expect(contains({ x: 0, y: 0, w: 1, h: 1 }, rect), `${p.name} ${part} on screen`).toBe(true);
      }
    }
    for (const set of [[...PLATFORMS], [platformById("tiktok")], [platformById("reels")], [platformById("shorts")]]) {
      const band = captionBand(sharedInsets(set));
      for (const p of set) for (const rect of Object.values(p.chrome)) expect(intersects(band, rect)).toBe(false);
    }
  });

  it("places captions inside the safe area of every selected platform, in its lower part", () => {
    for (const set of [[...PLATFORMS], [platformById("tiktok")], [platformById("shorts"), platformById("reels")]]) {
      const insets = sharedInsets(set);
      const band = captionBand(insets);
      for (const p of set) expect(contains(safeRect(p.safe), band)).toBe(true);
      const safe = safeRect(insets);
      expect(band.y).toBeGreaterThan(safe.y + safe.h / 2);
    }
  });
});
