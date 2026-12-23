/**
 * Polling a queued fal.ai job from the browser, with the failure modes a long job
 * actually meets: a flaky network (retry with backoff), a job that never ends
 * (timeout that keeps the job id), and a visitor who moves on (abort).
 * Adapted from Vitrine (src/lib/poll.ts).
 */

export type PollFailureCode = "timeout" | "aborted";

export class PollError extends Error {
  constructor(
    message: string,
    public code: PollFailureCode,
    public requestId: string,
  ) {
    super(message);
  }
}

/** Give-up times per kind of job, well above what each usually takes. */
export const POLL_TIMEOUT_MS = {
  quick: 3 * 60_000,
  video: 12 * 60_000,
  training: 30 * 60_000,
} as const;

export type PollKind = keyof typeof POLL_TIMEOUT_MS;

/** A failure worth retrying: no answer at all, rate limit, or a server-side error. */
export function isTransient(error: unknown): boolean {
  const status = (error as { status?: unknown })?.status;
  return typeof status === "number" && (status === 0 || status === 429 || status >= 500);
}

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const t = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(signal?.reason);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export type Pending = { state: "queued" | "running"; position: number | null; progress?: number | null };

export type PollOptions = {
  requestId: string;
  timeoutMs: number;
  signal?: AbortSignal;
  onTick?: (status: Pending) => void;
  /** Consecutive transient errors tolerated before giving up. */
  retries?: number;
  /** Wait before poll number i (0-based). */
  interval?: (i: number) => number;
  /** Wait after the n-th consecutive transient error (1-based). */
  backoff?: (n: number) => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  now?: () => number;
};

export async function pollJob<S extends { state: string }>(
  check: (signal?: AbortSignal) => Promise<S | Pending>,
  opts: PollOptions,
): Promise<Exclude<S, Pending>> {
  const {
    requestId,
    timeoutMs,
    signal,
    onTick,
    retries = 3,
    interval = (i) => (i < 10 ? 2000 : 4000),
    backoff = (n) => 1000 * 2 ** (n - 1),
    sleep = abortableSleep,
    now = Date.now,
  } = opts;
  const started = now();
  const aborted = () => new PollError("Cancelled.", "aborted", requestId);
  let failures = 0;

  for (let i = 0; ; i++) {
    if (signal?.aborted) throw aborted();
    if (now() - started > timeoutMs) {
      throw new PollError(
        `Still not finished after ${Math.round(timeoutMs / 60_000)} min, so Sosie stopped waiting. The job may still finish on fal.ai (request ${requestId}).`,
        "timeout",
        requestId,
      );
    }
    let status: S | Pending;
    try {
      status = await check(signal);
      failures = 0;
    } catch (error) {
      if (signal?.aborted) throw aborted();
      if (!isTransient(error) || ++failures > retries) throw error;
      await sleep(backoff(failures), signal).catch(() => {
        throw aborted();
      });
      continue;
    }
    if (status.state !== "queued" && status.state !== "running") return status as Exclude<S, Pending>;
    onTick?.(status as Pending);
    await sleep(interval(i), signal).catch(() => {
      throw aborted();
    });
  }
}
