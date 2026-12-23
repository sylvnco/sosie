import "server-only";
import { ApiError, createFalClient, type FalClient } from "@fal-ai/client";
import { z } from "zod";
import { DEMO_UNRECORDED, NO_PRESET } from "./demo";
import { MOCK } from "./mock-flag";
import { clientIp, createRateLimiter, trustedProxies } from "./rate-limit";
import { isAllowedMediaUrl } from "./urls";

/** The header the browser sets while the demo preset is open: its requests are replayed, never sent to fal.ai. */
const REPLAY_HEADER = "x-sosie-replay";

/**
 * Whether this request is answered from the demo preset: always in demo mode
 * (SOSIE_MOCK=1), and for any request from the preset twin. A replay never reaches
 * fal.ai and never spends a key, so a client may ask for one.
 */
export function isReplay(request: Request): boolean {
  return MOCK || request.headers.get(REPLAY_HEADER) === "1";
}

/**
 * The fal.ai key a request may spend. The visitor's own key (header set by the "fal
 * key" setting) always wins. The server's FAL_KEY is used for requests without one
 * only when SOSIE_ALLOW_SERVER_KEY=1: on by default for `pnpm dev` on your machine,
 * off for a deployment, where it would let any visitor spend it.
 */
export function keyFor(request: Request, env: Record<string, string | undefined> = process.env): string {
  const own = request.headers.get("x-fal-key")?.trim();
  if (own) return own;
  if (env.SOSIE_ALLOW_SERVER_KEY === "1" && env.FAL_KEY) return env.FAL_KEY;
  throw new MissingKeyError(!!env.FAL_KEY);
}

/**
 * Paid requests (submit, upload, script) per address: 60 per 10 minutes by default,
 * about four full Studio batches. In memory, per instance (see rate-limit.ts).
 * The demo bills nothing and isn't limited.
 */
const paidLimiter = createRateLimiter({ limit: Number(process.env.SOSIE_RATE_LIMIT) || 60, windowMs: 10 * 60_000 });

export function assertRateLimit(request: Request) {
  if (isReplay(request)) return;
  const r = paidLimiter.hit(clientIp(request, trustedProxies()));
  if (!r.ok) throw new RateLimitedError(r.retryAfter);
}

/** One fal client per request, with the key `keyFor` allows. */
export function falFor(request: Request): FalClient {
  return createFalClient({ credentials: keyFor(request) });
}

export class MissingKeyError extends Error {
  constructor(serverKeyLocked = false) {
    super(
      serverKeyLocked
        ? "This server doesn't lend its fal.ai key to visitors. Paste your own key in Settings (fal.ai key)."
        : "No fal.ai key. Paste your own key in Settings (fal.ai key), or set FAL_KEY and SOSIE_ALLOW_SERVER_KEY=1 on your own machine.",
    );
  }
}

class RateLimitedError extends Error {
  constructor(public retryAfter: number) {
    super(`Too many requests from your address. Try again in ${retryAfter} s.`);
  }
}

class ForbiddenUrlError extends Error {
  constructor() {
    super("This file isn't hosted on fal.ai. Upload it through Sosie first.");
  }
}

/** The demo preset was asked for something its run never did. */
export class DemoUnrecordedError extends Error {
  constructor(public reason: string) {
    super(`${DEMO_UNRECORDED} ${reason}`);
  }
}

/** A replay was asked for, and there's no demo preset to replay (or it's incomplete). */
export class NoPresetError extends Error {
  constructor(public reason: string = NO_PRESET) {
    super(reason);
  }
}

/**
 * The origin the visitor actually used. `request.url` carries the bound address
 * (e.g. http://0.0.0.0:3000 behind `next start -H 0.0.0.0`), not the one they typed.
 */
export function publicOrigin(request: Request): string {
  const fallback = new URL(request.url);
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? fallback.host;
  const proto = request.headers.get("x-forwarded-proto") ?? fallback.protocol.replace(":", "");
  return `${proto}://${host}`;
}

/** Refuses media URLs outside fal.ai's CDN (and, for a replay, the app's own files: they are only compared, never sent). */
export function assertMediaUrls(request: Request, urls: string[]) {
  const origin = publicOrigin(request);
  const demo = isReplay(request);
  if (!urls.every((u) => isAllowedMediaUrl(u, { origin, demo }))) throw new ForbiddenUrlError();
}

/** Turns any thrown error into a JSON response with a message a person can act on. */
export function errorResponse(error: unknown): Response {
  if (error instanceof z.ZodError) {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }
  if (error instanceof DemoUnrecordedError) {
    return Response.json({ error: error.message, code: "demo_unrecorded", reason: error.reason }, { status: 422 });
  }
  if (error instanceof NoPresetError) {
    return Response.json({ error: error.message, code: "no_preset" }, { status: 409 });
  }
  if (error instanceof ForbiddenUrlError) {
    return Response.json({ error: error.message, code: "bad_url" }, { status: 400 });
  }
  if (error instanceof MissingKeyError) {
    return Response.json({ error: error.message, code: "missing_key" }, { status: 401 });
  }
  if (error instanceof RateLimitedError) {
    return Response.json({ error: error.message, code: "rate_limited" }, { status: 429, headers: { "retry-after": String(error.retryAfter) } });
  }
  if (error instanceof ApiError) {
    const status = error.status;
    if (status === 402 || /balance|credit|exhausted/i.test(JSON.stringify(error.body ?? ""))) {
      return Response.json({ error: "Your fal.ai balance is empty. Top it up at fal.ai/dashboard/billing.", code: "no_credit" }, { status: 402 });
    }
    if (status === 401 || status === 403) {
      return Response.json({ error: "fal.ai refused the key. Check it in Settings.", code: "bad_key" }, { status: 401 });
    }
    if (status === 429) {
      return Response.json({ error: "fal.ai is rate-limiting this key. Wait a minute and try again.", code: "rate_limited" }, { status: 429 });
    }
    const detail = (error.body as { detail?: unknown })?.detail;
    const message = typeof detail === "string" ? detail : Array.isArray(detail) ? detail.map((d) => d?.msg).join("; ") : error.message;
    return Response.json({ error: `fal.ai: ${message}` }, { status: status >= 500 ? 502 : 400 });
  }
  const message = error instanceof Error ? error.message : "Unexpected error";
  return Response.json({ error: message }, { status: 500 });
}
