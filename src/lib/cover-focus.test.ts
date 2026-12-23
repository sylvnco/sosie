import { describe, expect, it } from "vitest";
import { coverFocus } from "./photo-gate";

describe("coverFocus", () => {
  it("centres when there's no face", () => {
    expect(coverFocus({ width: 1000, height: 1000 }, null, 3 / 4)).toBe("50% 50%");
  });

  it("slides a wide picture sideways to keep the face in a portrait tile", () => {
    // 2000×1000 into 3:4: only the horizontal axis is cropped.
    expect(coverFocus({ width: 2000, height: 1000 }, [1500, 400, 200, 200], 3 / 4)).toMatch(/^\d+(\.\d+)?% 50%$/);
    const left = Number(coverFocus({ width: 2000, height: 1000 }, [100, 400, 200, 200], 3 / 4).split("%")[0]);
    const right = Number(coverFocus({ width: 2000, height: 1000 }, [1500, 400, 200, 200], 3 / 4).split("%")[0]);
    expect(left).toBe(0);
    expect(right).toBeGreaterThan(80);
  });

  it("puts a face's centre in the middle of the tile when the picture allows it", () => {
    // Picture 1000×2000 (portrait, taller than 3:4): scaled so width fills, height overflows.
    const pos = coverFocus({ width: 1000, height: 2000 }, [400, 1000, 200, 200], 3 / 4);
    const y = Number(pos.split(" ")[1].replace("%", "")) / 100;
    // Check: the face centre (1100 px) lands at the tile's centre.
    const s = Math.max(0.75 / 1000, 1 / 2000);
    const top = -(2000 * s - 1) * y;
    expect(top + 1100 * s).toBeCloseTo(0.5, 2);
    // A face too close to the edge goes as far as the picture allows.
    expect(coverFocus({ width: 1000, height: 2000 }, [400, 1700, 200, 200], 3 / 4).endsWith(" 100%")).toBe(true);
  });
});
