import { describe, expect, it } from "vitest";
import { isAllowedMediaUrl, pathOf } from "./urls";

describe("isAllowedMediaUrl", () => {
  it("allows fal.ai's CDN and bucket over https", () => {
    expect(isAllowedMediaUrl("https://fal.media/files/a.jpg")).toBe(true);
    expect(isAllowedMediaUrl("https://v3.fal.media/files/a.jpg")).toBe(true);
    expect(isAllowedMediaUrl("https://storage.googleapis.com/falserverless/x.mp4")).toBe(true);
  });

  it("refuses anything else", () => {
    expect(isAllowedMediaUrl("http://fal.media/a.jpg")).toBe(false);
    expect(isAllowedMediaUrl("https://fal.media.evil.com/a.jpg")).toBe(false);
    expect(isAllowedMediaUrl("https://evilfal.media/a.jpg")).toBe(false);
    expect(isAllowedMediaUrl("https://storage.googleapis.com/other-bucket/x.mp4")).toBe(false);
    expect(isAllowedMediaUrl("https://example.com/a.jpg")).toBe(false);
    expect(isAllowedMediaUrl("not a url")).toBe(false);
  });

  it("allows the app's own files and mock uploads in demo mode only", () => {
    const origin = "http://localhost:3000";
    expect(isAllowedMediaUrl(`${origin}/demo-preset/photos/02.jpg`, { origin, demo: true })).toBe(true);
    expect(isAllowedMediaUrl("https://example.invalid/mock-upload/x/a.jpg", { origin, demo: true })).toBe(true);
    expect(isAllowedMediaUrl(`${origin}/demo-preset/photos/02.jpg`, { origin })).toBe(false);
    expect(isAllowedMediaUrl("https://example.invalid/mock-upload/x/a.jpg")).toBe(false);
  });
});

describe("pathOf", () => {
  it("returns the path, or nothing", () => {
    expect(pathOf("http://localhost:3011/demo-preset/videos/studio.mp4?x=1")).toBe("/demo-preset/videos/studio.mp4");
    expect(pathOf("nope")).toBe("");
  });
});
