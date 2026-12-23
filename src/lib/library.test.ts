import { describe, expect, it } from "vitest";
import { libraryFileName, takeVideoUrls } from "./library";

describe("library", () => {
  it("names a video after its take and fal.ai's file", () => {
    expect(libraryFileName("Sunday reset", "https://v3b.fal.media/files/b/0ab79541/TGpbPEgZXI4PmH6UHr9cl_PVoUBtPR.mp4")).toBe("sunday-reset-9cl-pvoubtpr.mp4");
    expect(libraryFileName("  Café — b-roll!  ", "https://v3.fal.media/files/x/clip.mp4")).toBe("cafe-b-roll-clip.mp4");
  });

  it("never lets a title or a URL leave the folder", () => {
    for (const name of [libraryFileName("../../etc/passwd", "https://v3.fal.media/a/..%2F..%2Fx.mp4"), libraryFileName("", "not a url"), libraryFileName("a/b\\c", "https://v3.fal.media/")]) {
      expect(name).toMatch(/^[a-z0-9][a-z0-9-]*\.mp4$/);
    }
    expect(libraryFileName("", "not a url")).toBe("take.mp4");
  });

  it("finds a take's videos, even when a later step failed", () => {
    const video = { url: "https://v3.fal.media/a.mp4" };
    expect(takeVideoUrls({ result: null, steps: [{ output: { video } }, {}] })).toEqual([video.url]);
    expect(takeVideoUrls({ result: { video }, steps: [{ output: { video } }] })).toEqual([video.url]);
    expect(takeVideoUrls({ result: { video: null }, steps: [] })).toEqual([]);
  });
});
