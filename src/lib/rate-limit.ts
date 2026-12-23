/**
 * A sliding-window limit per caller, in memory. Enough to keep one visitor from
 * hammering the paid endpoints of a single instance; not a distributed quota (each
 * server instance counts on its own, and a restart forgets). There's no database here
 * on purpose: a deployment that lends its key needs a real quota in front of it.
 */
export type RateLimiter = { hit: (key: string) => { ok: true } | { ok: false; retryAfter: number } };

export function createRateLimiter(opts: { limit: number; windowMs: number; now?: () => number; maxKeys?: number }): RateLimiter {
  const { limit, windowMs, now = Date.now, maxKeys = 10_000 } = opts;
  const hits = new Map<string, number[]>();
  return {
    hit(key) {
      const t = now();
      const recent = (hits.get(key) ?? []).filter((h) => t - h < windowMs);
      if (recent.length >= limit) {
        hits.set(key, recent);
        return { ok: false, retryAfter: Math.max(1, Math.ceil((recent[0] + windowMs - t) / 1000)) };
      }
      recent.push(t);
      // Drop the oldest caller when the table is full, so memory stays bounded.
      if (!hits.has(key) && hits.size >= maxKeys) hits.delete(hits.keys().next().value!);
      hits.set(key, recent);
      return { ok: true };
    },
  };
}

/**
 * The caller's address, as far as it can be trusted. `x-forwarded-for` is written by the
 * client first and then appended to by each proxy on the way, so only the hops added by
 * proxies you run can be believed: with `trustedProxies` = n, the address is the n-th
 * from the right. With none (the default), the header is ignored, since anyone can send
 * one, and every caller shares one bucket: stricter, but not bypassable.
 */
export function clientIp(request: Request, trustedProxies = 0): string {
  if (trustedProxies > 0) {
    const hops = (request.headers.get("x-forwarded-for") ?? "")
      .split(",")
      .map((h) => h.trim())
      .filter(Boolean);
    const ip = hops[hops.length - trustedProxies];
    if (ip) return ip;
  }
  return "direct";
}

/** SOSIE_TRUSTED_PROXIES: how many proxies in front of the app append to x-forwarded-for (0 by default). */
export function trustedProxies(env: Record<string, string | undefined> = process.env): number {
  const n = Number(env.SOSIE_TRUSTED_PROXIES);
  return Number.isInteger(n) && n > 0 && n < 10 ? n : 0;
}
