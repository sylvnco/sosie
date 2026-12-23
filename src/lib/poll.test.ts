import { describe, expect, it } from "vitest";
import { PollError, isTransient, pollJob, type Pending } from "./poll";

type Done = { state: "done"; value: number };

/** A clock that only moves when the poller sleeps. */
function fakeTime() {
  let t = 0;
  const slept: number[] = [];
  return {
    now: () => t,
    sleep: async (ms: number, signal?: AbortSignal) => {
      if (signal?.aborted) throw signal.reason;
      slept.push(ms);
      t += ms;
    },
    slept,
  };
}

describe("pollJob", () => {
  it("polls until done and reports progress", async () => {
    const answers: (Done | Pending)[] = [
      { state: "queued", position: 3 },
      { state: "running", position: null, progress: 0.5 },
      { state: "done", value: 42 },
    ];
    const ticks: Pending[] = [];
    const time = fakeTime();
    const result = await pollJob<Done>(async () => answers.shift()!, { requestId: "r", timeoutMs: 60_000, onTick: (s) => ticks.push(s), ...time });
    expect(result).toEqual({ state: "done", value: 42 });
    expect(ticks.map((t) => t.state)).toEqual(["queued", "running"]);
    expect(time.slept).toEqual([2000, 2000]);
  });

  it("retries transient errors with backoff, then succeeds", async () => {
    let n = 0;
    const time = fakeTime();
    const result = await pollJob<Done>(
      async () => {
        n++;
        if (n <= 2) throw Object.assign(new Error("503"), { status: 503 });
        return { state: "done", value: 1 };
      },
      { requestId: "r", timeoutMs: 60_000, ...time },
    );
    expect(result.value).toBe(1);
    expect(time.slept).toEqual([1000, 2000]);
  });

  it("gives up after too many transient errors, and at once on others", async () => {
    const time = fakeTime();
    const flaky = async (): Promise<Done> => {
      throw Object.assign(new Error("down"), { status: 502 });
    };
    await expect(pollJob<Done>(flaky, { requestId: "r", timeoutMs: 60_000, retries: 2, ...time })).rejects.toThrow("down");
    expect(time.slept).toHaveLength(2);

    let calls = 0;
    const bad = async (): Promise<Done> => {
      calls++;
      throw Object.assign(new Error("bad input"), { status: 422 });
    };
    await expect(pollJob<Done>(bad, { requestId: "r", timeoutMs: 60_000, ...fakeTime() })).rejects.toThrow("bad input");
    expect(calls).toBe(1);
  });

  it("times out and keeps the request id in the message", async () => {
    const time = fakeTime();
    const never = async (): Promise<Pending> => ({ state: "running", position: null });
    const error = await pollJob<Done>(never, { requestId: "req-7", timeoutMs: 60_000, ...time }).catch((e) => e);
    expect(error).toBeInstanceOf(PollError);
    expect(error.code).toBe("timeout");
    expect(error.message).toMatch(/req-7/);
  });

  it("stops when aborted", async () => {
    const controller = new AbortController();
    const time = fakeTime();
    const check = async (): Promise<Pending> => {
      controller.abort();
      return { state: "queued", position: 1 };
    };
    const error = await pollJob<Done>(check, { requestId: "r", timeoutMs: 60_000, signal: controller.signal, ...time }).catch((e) => e);
    expect(error).toBeInstanceOf(PollError);
    expect(error.code).toBe("aborted");
  });

  it("knows which failures are worth retrying", () => {
    expect(isTransient({ status: 0 })).toBe(true);
    expect(isTransient({ status: 429 })).toBe(true);
    expect(isTransient({ status: 500 })).toBe(true);
    expect(isTransient({ status: 401 })).toBe(false);
    expect(isTransient(new Error("x"))).toBe(false);
  });
});
