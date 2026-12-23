import { describe, expect, it } from "vitest";
import { MissingKeyError, keyFor } from "./fal-server";

const req = (key?: string) => new Request("http://x/api/jobs", { headers: key ? { "x-fal-key": key } : {} });

describe("keyFor", () => {
  it("uses the visitor's own key first", () => {
    expect(keyFor(req("mine"), { FAL_KEY: "server", SOSIE_ALLOW_SERVER_KEY: "1" })).toBe("mine");
  });

  it("lends the server key only with SOSIE_ALLOW_SERVER_KEY=1", () => {
    expect(keyFor(req(), { FAL_KEY: "server", SOSIE_ALLOW_SERVER_KEY: "1" })).toBe("server");
    expect(() => keyFor(req(), { FAL_KEY: "server" })).toThrow(MissingKeyError);
    expect(() => keyFor(req(), { FAL_KEY: "server", SOSIE_ALLOW_SERVER_KEY: "true" })).toThrow(/doesn't lend/);
    expect(() => keyFor(req(), {})).toThrow(/No fal.ai key/);
  });
});
