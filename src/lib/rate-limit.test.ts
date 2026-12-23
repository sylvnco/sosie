import { describe, expect, it } from "vitest";
import { clientIp, createRateLimiter, trustedProxies } from "./rate-limit";

describe("createRateLimiter", () => {
  it("lets `limit` requests through per window and per caller, then says when to retry", () => {
    let t = 0;
    const rl = createRateLimiter({ limit: 2, windowMs: 60_000, now: () => t });
    expect(rl.hit("a").ok).toBe(true);
    expect(rl.hit("a").ok).toBe(true);
    expect(rl.hit("a")).toEqual({ ok: false, retryAfter: 60 });
    expect(rl.hit("b").ok).toBe(true);
    t = 30_000;
    expect(rl.hit("a")).toEqual({ ok: false, retryAfter: 30 });
    t = 60_001;
    expect(rl.hit("a").ok).toBe(true);
  });

  it("keeps its memory bounded", () => {
    const rl = createRateLimiter({ limit: 1, windowMs: 60_000, now: () => 0, maxKeys: 2 });
    rl.hit("a");
    rl.hit("b");
    rl.hit("c");
    // "a" was forgotten to make room.
    expect(rl.hit("a").ok).toBe(true);
  });
});

describe("clientIp", () => {
  const req = (xff?: string) => new Request("http://x", { headers: xff ? { "x-forwarded-for": xff, "x-real-ip": "198.51.100.2" } : {} });

  it("ignores x-forwarded-for and x-real-ip when no proxy is trusted: the client writes them", () => {
    expect(clientIp(req("203.0.113.7, 10.0.0.1"))).toBe("direct");
    expect(clientIp(req())).toBe("direct");
  });

  it("reads from the right: the hop the trusted proxy appended, not the one the client sent", () => {
    // The client forged 1.2.3.4; the proxy appended the address it really saw.
    expect(clientIp(req("1.2.3.4, 203.0.113.7"), 1)).toBe("203.0.113.7");
    expect(clientIp(req("1.2.3.4, 203.0.113.7, 10.0.0.1"), 2)).toBe("203.0.113.7");
    // Fewer hops than trusted proxies: nothing to believe.
    expect(clientIp(req("203.0.113.7"), 2)).toBe("direct");
  });

  it("can't be bypassed by rotating the header: 61 forged addresses, 61st request refused", () => {
    const rl = createRateLimiter({ limit: 60, windowMs: 600_000, now: () => 0 });
    const results = Array.from({ length: 61 }, (_, i) => rl.hit(clientIp(req(`10.0.${i >> 8}.${i & 255}`), 0)).ok);
    expect(results.slice(0, 60).every(Boolean)).toBe(true);
    expect(results[60]).toBe(false);
  });

  it("with one trusted proxy, the last hop is the caller", () => {
    const rl = createRateLimiter({ limit: 60, windowMs: 600_000, now: () => 0 });
    const results = Array.from({ length: 61 }, (_, i) => rl.hit(clientIp(req(`10.0.0.${i}, 203.0.113.7`), 1)).ok);
    expect(results[60]).toBe(false);
    expect(rl.hit(clientIp(req("10.0.0.1, 198.51.100.9"), 1)).ok).toBe(true);
  });

  it("reads SOSIE_TRUSTED_PROXIES, 0 unless a small whole number", () => {
    expect(trustedProxies({})).toBe(0);
    expect(trustedProxies({ SOSIE_TRUSTED_PROXIES: "1" })).toBe(1);
    expect(trustedProxies({ SOSIE_TRUSTED_PROXIES: "-1" })).toBe(0);
    expect(trustedProxies({ SOSIE_TRUSTED_PROXIES: "yes" })).toBe(0);
  });
});
