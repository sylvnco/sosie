import { afterEach, describe, expect, it, vi } from "vitest";
import { MODELS } from "@/lib/catalog";
import { POST } from "./route";

// The LLM on fal.ai, faked: one valid answer, and the key it was called with.
const draft = { hook: "Day one with the new laptop.", body: "It is silent, and the battery lasts the whole day.", cta: "Full review on Friday.", caption: "Day one.", hashtags: ["#tech"] };
const fal = vi.hoisted(() => ({ subscribe: vi.fn(), keys: [] as (string | undefined)[] }));
vi.mock("@fal-ai/client", async (actual) => ({
  ...(await actual<typeof import("@fal-ai/client")>()),
  createFalClient: (config: { credentials?: string }) => {
    fal.keys.push(config.credentials);
    return { subscribe: fal.subscribe };
  },
}));

const body = { topic: "My new laptop", language: "en", seconds: 20 };
const write = (headers: Record<string, string>) => POST(new Request("http://localhost:3000/api/script", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }));

describe("POST /api/script: a paid call, like a shoot", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    fal.subscribe.mockReset();
    fal.keys.length = 0;
  });

  it("with the visitor's key, asks the LLM and returns the draft and its cost", async () => {
    fal.subscribe.mockResolvedValue({ data: { output: JSON.stringify(draft), usage: { cost: 0.002 } } });
    const res = await write({ "x-fal-key": "visitor-key", "x-forwarded-for": "10.0.2.1" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ draft: { hook: draft.hook, cta: draft.cta }, cost: 0.002 });
    expect(fal.keys).toEqual(["visitor-key"]);
    expect(fal.subscribe).toHaveBeenCalledWith(MODELS.llm, { input: expect.objectContaining({ prompt: "Topic: My new laptop" }) });
  });

  it("without a key, calls nothing (401)", async () => {
    vi.stubEnv("FAL_KEY", "");
    const res = await write({});
    expect(res.status).toBe(401);
    expect(fal.subscribe).not.toHaveBeenCalled();
  });

  it("the replay has no script writer (422)", async () => {
    const res = await write({ "x-sosie-replay": "1", "x-fal-key": "visitor-key" });
    expect(res.status).toBe(422);
    expect(fal.subscribe).not.toHaveBeenCalled();
  });
});
