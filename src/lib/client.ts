"use client";

import type { Language } from "./duration";
import { POLL_KIND_OF, type JobInput, type JobKind, type JobOutput, type JobStatus, type Submitted } from "./jobs";
import type { ResumeJob, RunJob } from "./pipeline";
import { POLL_TIMEOUT_MS, PollError, pollJob } from "./poll";
import type { ScriptDraft } from "./prompts";

const KEY_STORAGE = "sosie.falKey";

/**
 * While the demo preset is open, every request asks the server to replay it (header
 * x-sosie-replay): nothing reaches fal.ai, on any server. Set by the studio from the
 * twin on screen.
 */
let replay = false;
export function setReplay(on: boolean) {
  replay = on;
}

export function getStoredKey(): string {
  if (typeof window === "undefined") return "";
  return window.localStorage.getItem(KEY_STORAGE) ?? "";
}

export function setStoredKey(key: string) {
  if (key) window.localStorage.setItem(KEY_STORAGE, key);
  else window.localStorage.removeItem(KEY_STORAGE);
  window.dispatchEvent(new Event("sosie:key"));
}

export function subscribeKey(onChange: () => void) {
  window.addEventListener("sosie:key", onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener("sosie:key", onChange);
    window.removeEventListener("storage", onChange);
  };
}

export class ApiFailure extends Error {
  constructor(
    message: string,
    public code?: string,
    /** HTTP status; 0 when the server couldn't be reached. */
    public status?: number,
    /** Demo: why this request isn't part of the preset's run. */
    public reason?: string,
  ) {
    super(message);
  }
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const key = getStoredKey();
  if (replay) headers.set("x-sosie-replay", "1");
  else if (key) headers.set("x-fal-key", key);
  let res: Response;
  try {
    res = await fetch(path, { ...init, headers });
  } catch (error) {
    if (init.signal?.aborted) throw error;
    throw new ApiFailure("Can't reach the server. Check your connection and try again.", undefined, 0);
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiFailure(body.error ?? `Request failed (${res.status}).`, body.code, res.status, body.reason);
  return body as T;
}

const json = (body: unknown, signal?: AbortSignal): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
  signal,
});

export const api = {
  upload(file: Blob, name: string, signal?: AbortSignal) {
    const form = new FormData();
    form.append("file", file, name);
    return call<{ url: string }>("/api/upload", { method: "POST", body: form, signal });
  },
  submit(input: JobInput, signal?: AbortSignal) {
    return call<Submitted>("/api/jobs", json(input, signal));
  },
  status(endpoint: string, requestId: string, signal?: AbortSignal) {
    const q = new URLSearchParams({ endpoint, id: requestId });
    return call<JobStatus>(`/api/jobs?${q}`, { signal });
  },
  /** Best effort: fal.ai only cancels jobs still waiting in the queue. */
  cancel(endpoint: string, requestId: string) {
    const q = new URLSearchParams({ endpoint, id: requestId });
    return call<{ cancelled: boolean }>(`/api/jobs?${q}`, { method: "DELETE" }).catch(() => null);
  },
  /** Copies a finished video into the library folder of the machine that runs Sosie (once per video). */
  saveToLibrary(url: string, title: string) {
    return call<{ file: string | null; saved: boolean }>("/api/library", json({ action: "save", url, title }));
  },
  /** Shows the library folder in the file manager. */
  openLibrary() {
    return call<{ dir: string }>("/api/library", json({ action: "open" }));
  },
  script(body: { topic: string; language: Language; seconds: number }, signal?: AbortSignal) {
    return call<{ draft: ScriptDraft; cost: number }>("/api/script", json(body, signal));
  },
};

/**
 * Polls a submitted job until done: retries transient errors, gives up after the kind's
 * timeout (keeping the request id, so it can be picked up again), and on cancel stops
 * polling and asks fal.ai to drop the job.
 */
async function pollSubmitted(kind: JobKind, submitted: Submitted, hooks: Parameters<ResumeJob>[2]): ReturnType<ResumeJob> {
  try {
    const done = await pollJob<Extract<JobStatus, { state: "done" }>>((signal) => api.status(submitted.endpoint, submitted.requestId, signal), {
      requestId: submitted.requestId,
      timeoutMs: POLL_TIMEOUT_MS[POLL_KIND_OF[kind]],
      signal: hooks.signal,
      onTick: (t) => hooks.onTick?.(t),
    });
    return { output: done.output as JobOutput, cost: done.cost };
  } catch (error) {
    if (error instanceof PollError && error.code === "aborted") void api.cancel(submitted.endpoint, submitted.requestId);
    throw error;
  }
}

export const resumeJob: ResumeJob = pollSubmitted;

/** Submits a job, then polls it. */
export const runJob: RunJob = async (input, hooks) => {
  const submitted = await api.submit(input, hooks.signal);
  hooks.onSubmitted?.(submitted);
  return pollSubmitted(input.kind, submitted, hooks);
};

/** Shrinks a photo in the browser (max 2048 px, JPEG) so uploads stay fast. */
export async function preparePhoto(file: Blob): Promise<Blob> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new ApiFailure("This browser can't open that photo. HEIC works in Safari; elsewhere, export it as JPEG first.");
  }
  const scale = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new ApiFailure("Couldn't prepare the photo."))), "image/jpeg", 0.9),
  );
}

export async function download(url: string, filename: string) {
  try {
    const blob = await (await fetch(url)).blob();
    saveBlob(blob, filename);
  } catch {
    window.open(url, "_blank", "noopener");
  }
}

function saveBlob(blob: Blob, filename: string) {
  const href = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href, download: filename });
  a.click();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}

export function saveText(text: string, filename: string, type = "text/plain") {
  saveBlob(new Blob([text], { type: `${type};charset=utf-8` }), filename);
}
