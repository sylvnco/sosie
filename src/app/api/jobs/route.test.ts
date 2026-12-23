import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ORIGIN, PRESET } from "@/test/preset-fixture";
import { PHOTOS_ONLY, presetMedia, publicPath } from "@/lib/demo";
import { PresetPhotosSchema, photoPresetDrafts, photoPresetTwin } from "@/lib/photo-preset";
import { inputFor } from "@/lib/pipeline";
import { twinContext } from "@/lib/twin";
import { GET, POST } from "./route";

// fal.ai itself, faked: the real-mode test checks the route reaches it, and with what.
const fal = vi.hoisted(() => ({ submit: vi.fn(async () => ({ request_id: "real-request-1" })), keys: [] as (string | undefined)[] }));
vi.mock("@fal-ai/client", async (actual) => ({
  ...(await actual<typeof import("@fal-ai/client")>()),
  createFalClient: (config: { credentials?: string }) => {
    fal.keys.push(config.credentials);
    return { queue: { submit: fal.submit } };
  },
}));

const tts = { kind: "tts", voice: "eleven", voiceId: "Liam", text: "Bonjour à tous.", language: "fr" };
const post = (headers: Record<string, string> = {}) =>
  POST(new Request("http://localhost:3000/api/jobs", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(tts) }));

describe("POST /api/jobs: whose key pays", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("doesn't lend the server's FAL_KEY to a visitor without SOSIE_ALLOW_SERVER_KEY=1", async () => {
    vi.stubEnv("FAL_KEY", "server-secret");
    vi.stubEnv("SOSIE_ALLOW_SERVER_KEY", "");
    const res = await post();
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ code: "missing_key", error: expect.stringMatching(/doesn't lend its fal.ai key/) });
  });

  it("refuses a media URL that isn't on fal.ai before looking at keys", async () => {
    vi.stubEnv("FAL_KEY", "server-secret");
    vi.stubEnv("SOSIE_ALLOW_SERVER_KEY", "1");
    const res = await POST(
      new Request("http://localhost:3000/api/jobs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: "broll", imageUrl: "https://example.com/me.jpg", motion: "x", seconds: 5 }),
      }),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("bad_url");
  });
});

describe("/api/jobs: replaying the demo preset (x-sosie-replay: 1)", () => {
  const empty = mkdtempSync(path.join(tmpdir(), "sosie-empty-"));
  const withPreset = mkdtempSync(path.join(tmpdir(), "sosie-preset-"));
  const cafe = PRESET.stills.find((s) => s.id === "cafe")!;
  const broll = PRESET.talkingVideos.find((v) => v.kind === "broll")!;
  const body = { kind: "broll", imageUrl: ORIGIN + publicPath(cafe.files[0]), motion: broll.motion, seconds: 5 };
  const replay = (b: unknown) =>
    POST(new Request(`${ORIGIN}/api/jobs`, { method: "POST", headers: { "content-type": "application/json", "x-sosie-replay": "1" }, body: JSON.stringify(b) }));

  beforeAll(() => {
    // The preset on disk, as pnpm demo:make leaves it: run.json and a few bytes per file.
    mkdirSync(path.join(withPreset, "demo", "preset"), { recursive: true });
    writeFileSync(path.join(withPreset, "demo", "preset", "run.json"), JSON.stringify(PRESET));
    for (const m of presetMedia(PRESET)) {
      const f = path.join(withPreset, "public", m);
      mkdirSync(path.dirname(f), { recursive: true });
      writeFileSync(f, new Uint8Array([1, 2, 3]));
    }
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(() => {
    rmSync(empty, { recursive: true, force: true });
    rmSync(withPreset, { recursive: true, force: true });
  });

  it("without a preset, says it isn't generated yet (409 no_preset), and invents nothing", async () => {
    vi.spyOn(process, "cwd").mockReturnValue(empty);
    const res = await replay(body);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "no_preset", error: expect.stringMatching(/pnpm demo:make/) });
  });

  it("with a preset, replays a recorded request from it, without any key", async () => {
    vi.spyOn(process, "cwd").mockReturnValue(withPreset);
    vi.stubEnv("FAL_KEY", "");
    const res = await replay(body);
    expect(res.status).toBe(200);
    const submitted = await res.json();
    expect(submitted).toMatchObject({ requestId: expect.stringMatching(/^mock\.video-broll\.\d+$/), promptSource: "recorded" });
    const status = await GET(new Request(`${ORIGIN}/api/jobs?endpoint=${encodeURIComponent(submitted.endpoint)}&id=${submitted.requestId}`));
    expect(status.status).toBe(200);
    expect((await status.json()).state).toBe("queued");
    vi.unstubAllEnvs();
  });

  it("refuses what the preset didn't record, saying why (422)", async () => {
    vi.spyOn(process, "cwd").mockReturnValue(withPreset);
    const res = await replay({ ...body, motion: "a backflip" });
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: "demo_unrecorded", reason: expect.stringMatching(/its own motion prompt/) });
  });

  it("real mode: your own twin goes to fal.ai with your key, even with a preset on disk", async () => {
    vi.spyOn(process, "cwd").mockReturnValue(withPreset);
    fal.submit.mockClear();
    const mine = { kind: "broll", imageUrl: "https://v3.fal.media/files/me/still.png", motion: "I wave at the camera", seconds: 5 };
    const res = await POST(
      new Request(`${ORIGIN}/api/jobs`, { method: "POST", headers: { "content-type": "application/json", "x-fal-key": "visitor-key", "x-forwarded-for": "10.0.0.9" }, body: JSON.stringify(mine) }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ requestId: "real-request-1" });
    expect(fal.submit).toHaveBeenCalledTimes(1);
    expect(fal.submit.mock.calls[0]).toEqual([expect.stringContaining("kling-video"), { input: expect.objectContaining({ start_image_url: mine.imageUrl, prompt: mine.motion }) }]);
  });

  it("photos only (no run.json): a replay is refused, never made up from the photos (409)", async () => {
    const photosOnly = mkdtempSync(path.join(tmpdir(), "sosie-photos-only-"));
    try {
      mkdirSync(path.join(photosOnly, "demo", "preset"), { recursive: true });
      copyFileSync("demo/preset/photos.json", path.join(photosOnly, "demo", "preset", "photos.json"));
      vi.spyOn(process, "cwd").mockReturnValue(photosOnly);
      const res = await replay(body);
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ code: "no_preset", error: PHOTOS_ONLY });
    } finally {
      rmSync(photosOnly, { recursive: true, force: true });
    }
  });

  it("the photo preset in real mode: a still from her uploaded references goes to fal.ai with the visitor's key", async () => {
    vi.spyOn(process, "cwd").mockReturnValue(empty);
    fal.submit.mockClear();
    fal.keys.length = 0;
    const photos = PresetPhotosSchema.parse(JSON.parse(readFileSync("demo/preset/photos.json", "utf8")));
    const twin = photoPresetTwin(photos);
    // What /api/upload gave back for her four references.
    const uploaded = { ...twin, photos: twin.photos.map((p) => (twin.referenceIds.includes(p.id) ? { ...p, remote: `https://v3b.fal.media/files/up/${p.id}.jpg` } : p)) };
    const still = inputFor("still", photoPresetDrafts()[0], twinContext(uploaded, false, ORIGIN), {});
    const res = await POST(
      new Request(`${ORIGIN}/api/jobs`, { method: "POST", headers: { "content-type": "application/json", "x-fal-key": "visitor-key", "x-forwarded-for": "10.0.0.10" }, body: JSON.stringify(still) }),
    );
    expect(res.status).toBe(200);
    expect(fal.keys).toEqual(["visitor-key"]);
    expect(fal.submit).toHaveBeenCalledTimes(1);
    const [endpoint, { input }] = fal.submit.mock.calls[0] as unknown as [string, { input: { image_urls: string[]; prompt: string; num_images: number } }];
    expect(endpoint).toBe("google/nano-banana-3/edit");
    expect(input.image_urls).toEqual(["01", "03", "04", "07"].map((id) => `https://v3b.fal.media/files/up/${id}.jpg`));
    expect(input.prompt).toContain("small mole above the left lip");
    expect(input.num_images).toBe(3);
  });

  it("the photo preset's own files are never sent to fal.ai: not uploaded, refused (400)", async () => {
    vi.spyOn(process, "cwd").mockReturnValue(empty);
    fal.submit.mockClear();
    const twin = photoPresetTwin(PresetPhotosSchema.parse(JSON.parse(readFileSync("demo/preset/photos.json", "utf8"))));
    const still = inputFor("still", photoPresetDrafts()[0], twinContext(twin, false, ORIGIN), {});
    const res = await POST(new Request(`${ORIGIN}/api/jobs`, { method: "POST", headers: { "content-type": "application/json", "x-fal-key": "visitor-key" }, body: JSON.stringify(still) }));
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("bad_url");
    expect(fal.submit).not.toHaveBeenCalled();
  });

  it("a preset with a missing file is no preset", async () => {
    vi.spyOn(process, "cwd").mockReturnValue(withPreset);
    rmSync(path.join(withPreset, "public", presetMedia(PRESET)[3]));
    const res = await replay(body);
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatch(/missing 1 file/);
  });
});
