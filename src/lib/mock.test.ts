import { describe, expect, it } from "vitest";
import { ORIGIN as O, PRESET } from "@/test/preset-fixture";
import { publicPath } from "./demo";
import { DemoUnrecordedError } from "./fal-server";
import { isMockId, mockStatus, mockSubmit, mockUpload, parseMockId } from "./mock";

const cafe = PRESET.stills.find((s) => s.id === "cafe")!;
const brollVideo = PRESET.talkingVideos.find((v) => v.kind === "broll")!;

describe("demo replay", () => {
  it("submits a recorded request and replays queued → running → done", () => {
    const s = mockSubmit(PRESET, { kind: "broll", imageUrl: O + publicPath(cafe.files[0]), motion: brollVideo.motion!, seconds: 5 });
    expect(s.promptSource).toBe("recorded");
    expect(s.prompt).toBe(brollVideo.prompt);
    const parsed = parseMockId(s.requestId);
    expect(parsed?.id).toBe("video-broll");
    expect(isMockId(s.requestId)).toBe(true);
    const t0 = parsed!.started;
    expect(mockStatus(PRESET, s.requestId, O, t0 + 100)).toEqual({ state: "queued", position: 1 });
    const running = mockStatus(PRESET, s.requestId, O, t0 + 4000);
    expect(running.state).toBe("running");
    expect(running.state === "running" && running.progress).toBeGreaterThan(0);
    const done = mockStatus(PRESET, s.requestId, O, t0 + 60_000);
    expect(done).toEqual({ state: "done", output: { video: expect.objectContaining({ url: O + publicPath(brollVideo.file) }) }, cost: null });
  });

  it("reports the cost fal.ai reported for the recorded call, when it did", () => {
    const run = structuredClone(PRESET);
    run.talkingVideos.find((v) => v.kind === "broll")!.costUsd = 0.56;
    const s = mockSubmit(run, { kind: "broll", imageUrl: O + publicPath(cafe.files[0]), motion: brollVideo.motion!, seconds: 5 });
    expect(mockStatus(run, s.requestId, O, parseMockId(s.requestId)!.started + 60_000)).toMatchObject({ state: "done", cost: 0.56 });
  });

  it("refuses what the run didn't record, saying why", () => {
    expect(() => mockSubmit(PRESET, { kind: "voice-clone", audioUrl: "https://example.invalid/a.webm" })).toThrow(DemoUnrecordedError);
    expect(() => mockStatus(PRESET, "mock.nothing.1", O)).toThrow(DemoUnrecordedError);
    expect(parseMockId("fal-123")).toBeNull();
    expect(isMockId("fal-123")).toBe(false);
  });

  it("keeps the uploaded file's name, made safe", async () => {
    const { url } = await mockUpload("../my file.zip");
    expect(url).toMatch(/^https:\/\/example\.invalid\/mock-upload\/\w+\/\.\._my_file\.zip$/);
  });
});
