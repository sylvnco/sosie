import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

// fal.ai's storage, faked: what the route uploads, and with whose key.
const fal = vi.hoisted(() => ({ upload: vi.fn(async (file: Blob) => `https://v3b.fal.media/files/up/${(file as File).name}`), keys: [] as (string | undefined)[] }));
vi.mock("@fal-ai/client", async (actual) => ({
  ...(await actual<typeof import("@fal-ai/client")>()),
  createFalClient: (config: { credentials?: string }) => {
    fal.keys.push(config.credentials);
    return { storage: { upload: fal.upload } };
  },
}));

/** One of the demo preset's photos, as the browser sends it for a real shoot. */
const photo = () => {
  const form = new FormData();
  form.append("file", new File([readFileSync("public/demo-preset/photos/01.jpg")], "01.jpg", { type: "image/jpeg" }));
  return form;
};
const upload = (headers: Record<string, string> = {}) => POST(new Request("http://localhost:3000/api/upload", { method: "POST", headers, body: photo() }));

describe("POST /api/upload", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    fal.upload.mockClear();
    fal.keys.length = 0;
  });

  it("puts a preset photo on fal.ai's storage with the visitor's key", async () => {
    const res = await upload({ "x-fal-key": "visitor-key", "x-forwarded-for": "10.0.1.1" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ url: "https://v3b.fal.media/files/up/01.jpg" });
    expect(fal.keys).toEqual(["visitor-key"]);
    expect(fal.upload).toHaveBeenCalledTimes(1);
    expect((fal.upload.mock.calls[0][0] as File).type).toBe("image/jpeg");
  });

  it("uses the server's key only when it lends it", async () => {
    vi.stubEnv("FAL_KEY", "server-secret");
    vi.stubEnv("SOSIE_ALLOW_SERVER_KEY", "1");
    expect((await upload({ "x-forwarded-for": "10.0.1.2" })).status).toBe(200);
    expect(fal.keys).toEqual(["server-secret"]);
  });

  it("without a key, uploads nothing (401)", async () => {
    vi.stubEnv("FAL_KEY", "");
    const res = await upload();
    expect(res.status).toBe(401);
    expect((await res.json()).code).toBe("missing_key");
    expect(fal.upload).not.toHaveBeenCalled();
  });

  it("a replay uploads nothing: a placeholder URL that keeps the name", async () => {
    const res = await upload({ "x-sosie-replay": "1", "x-fal-key": "visitor-key" });
    expect(res.status).toBe(200);
    expect((await res.json()).url).toMatch(/^https:\/\/example\.invalid\/mock-upload\/\w+\/01\.jpg$/);
    expect(fal.upload).not.toHaveBeenCalled();
  });
});
