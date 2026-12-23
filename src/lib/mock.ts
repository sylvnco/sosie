import "server-only";
import { matchRecording, recordingById, type PresetRun, type Recording } from "./demo";
import { DemoUnrecordedError } from "./fal-server";
import { endpointFor, type JobInput, type JobStatus, type Submitted } from "./jobs";

/**
 * Replay of the demo preset (SOSIE_MOCK=1, or a request from the preset twin):
 * /api/jobs answers with the preset's recorded files, with the rhythm of the real
 * thing (queued, then running for a few seconds; training sped up and saying so).
 * A request is replayed only if it is what the preset's run did; anything else gets
 * "The demo preset only replays what it recorded", with the reason. Answers depend
 * only on the request, never on what other visitors did.
 *
 * SOSIE_MOCK_FAIL=flaky makes status polls fail for a few seconds (the browser retries).
 * SOSIE_MOCK_SPEED=0.25 replays four times faster (end-to-end tests).
 */

const FAIL = new Set((process.env.SOSIE_MOCK_FAIL ?? "").split(",").map((s) => s.trim()));
const SPEED = Math.min(4, Math.max(0.05, Number(process.env.SOSIE_MOCK_SPEED ?? "1") || 1));
const QUEUED_MS = 1200;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms * SPEED));

/** Keeps the file name the browser sent, so the demo dataset zip can be recognised. */
export async function mockUpload(name?: string) {
  await wait(500);
  const safe = (name ?? "upload.bin").replace(/[^\w.@-]/g, "_").slice(0, 80);
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  return { url: `https://example.invalid/mock-upload/${id}/${safe}` };
}

export function mockSubmit(run: PresetRun, input: JobInput): Submitted {
  const match = matchRecording(run, input);
  if (!match.ok) throw new DemoUnrecordedError(match.reason);
  const r = match.recording;
  return {
    endpoint: endpointFor(input),
    requestId: `mock.${r.id}.${Date.now()}`,
    prompt: r.prompt,
    promptSource: r.prompt ? "recorded" : null,
  };
}

export function parseMockId(requestId: string): { id: string; started: number } | null {
  const m = requestId.match(/^mock\.([a-z0-9-]+)\.(\d+)$/);
  if (!m) return null;
  return { id: m[1], started: Number(m[2]) };
}

export const isMockId = (requestId: string) => parseMockId(requestId) != null;

export function mockStatus(run: PresetRun, requestId: string, origin: string, now = Date.now()): JobStatus {
  const parsed = parseMockId(requestId);
  const r: Recording | null = parsed ? recordingById(run, parsed.id) : null;
  if (!parsed || !r) throw new DemoUnrecordedError("Unknown demo job.");
  const elapsed = now - parsed.started;
  if (FAIL.has("flaky") && elapsed > 2000 * SPEED && elapsed < 6000 * SPEED) {
    throw Object.assign(new Error("Demo: simulated server hiccup (SOSIE_MOCK_FAIL=flaky)."), { status: 503 });
  }
  const queued = QUEUED_MS * SPEED;
  const takes = r.takesMs * SPEED;
  if (elapsed < queued) return { state: "queued", position: 1 };
  if (elapsed < takes) return { state: "running", position: null, progress: Math.min(0.99, (elapsed - queued) / (takes - queued)) };
  // The cost fal.ai reported for the recorded call, when it did; otherwise the browser shows the estimate, labelled so.
  return { state: "done", output: r.output(origin), cost: r.cost };
}
