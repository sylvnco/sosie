import { QUEUE_ENDPOINTS, type ModelId } from "@/lib/catalog";
import { falRequest, readOutput } from "@/lib/fal-inputs";
import { NoPresetError, assertMediaUrls, assertRateLimit, errorResponse, falFor, isReplay, publicOrigin } from "@/lib/fal-server";
import { JobInputSchema, urlsOf, type JobStatus, type Submitted } from "@/lib/jobs";
import { isMockId, mockStatus, mockSubmit } from "@/lib/mock";
import { loadPreset } from "@/lib/preset-server";

/**
 * Generations go through fal.ai's queue: POST submits and returns the request id, the
 * browser polls GET until the output is there, DELETE cancels (fal.ai only drops jobs
 * still waiting; one already running finishes and is billed). A replay (demo mode, or
 * the demo preset) answers from the preset's recording instead, and never calls fal.ai.
 */

/** The preset to replay from, or the reason there's none. */
function presetRun() {
  const preset = loadPreset();
  if (!preset.ok) throw new NoPresetError(preset.reason);
  return preset.run;
}

export async function POST(request: Request) {
  try {
    const input = JobInputSchema.parse(await request.json());
    assertMediaUrls(request, urlsOf(input));
    if (isReplay(request)) return Response.json(mockSubmit(presetRun(), input) satisfies Submitted);

    const { endpoint, input: falInput, prompt } = falRequest(input);
    const fal = falFor(request);
    assertRateLimit(request);
    const { request_id } = await fal.queue.submit(endpoint, { input: falInput });
    return Response.json({ endpoint, requestId: request_id, prompt, promptSource: prompt ? "built" : null } satisfies Submitted);
  } catch (error) {
    return errorResponse(error);
  }
}

function jobParams(request: Request): { endpoint: ModelId; requestId: string } | null {
  const params = new URL(request.url).searchParams;
  const endpoint = params.get("endpoint") ?? "";
  const requestId = params.get("id") ?? "";
  if (!QUEUE_ENDPOINTS.includes(endpoint as ModelId) || !/^[\w.-]{1,128}$/.test(requestId)) return null;
  return { endpoint: endpoint as ModelId, requestId };
}

export async function GET(request: Request) {
  try {
    const job = jobParams(request);
    if (!job) return Response.json({ error: "Unknown job." }, { status: 400 });
    // A replayed job's id says so: it is polled from the preset, whoever asks.
    if (isReplay(request) || isMockId(job.requestId)) return Response.json(mockStatus(presetRun(), job.requestId, publicOrigin(request)));

    const fal = falFor(request);
    const status = await fal.queue.status(job.endpoint, { requestId: job.requestId, logs: false });
    if (status.status !== "COMPLETED") {
      const position = status.status === "IN_QUEUE" ? status.queue_position : null;
      return Response.json({ state: status.status === "IN_QUEUE" ? "queued" : "running", position } satisfies JobStatus);
    }
    const { data } = await fal.queue.result(job.endpoint, { requestId: job.requestId });
    const { output, cost } = readOutput(job.endpoint, data);
    return Response.json({ state: "done", output, cost } satisfies JobStatus);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const job = jobParams(request);
    if (!job) return Response.json({ error: "Unknown job." }, { status: 400 });
    if (isReplay(request) || isMockId(job.requestId)) return Response.json({ cancelled: true });
    await falFor(request).queue.cancel(job.endpoint, { requestId: job.requestId });
    return Response.json({ cancelled: true });
  } catch (error) {
    return errorResponse(error);
  }
}
