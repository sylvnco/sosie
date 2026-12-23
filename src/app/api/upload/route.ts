import { assertRateLimit, errorResponse, falFor, isReplay } from "@/lib/fal-server";
import { mockUpload } from "@/lib/mock";

const LIMITS: Record<string, number> = {
  "image/jpeg": 12,
  "image/png": 12,
  "image/webp": 12,
  "audio/webm": 20,
  "audio/ogg": 20,
  "audio/mp4": 20,
  "audio/mpeg": 20,
  "audio/wav": 20,
  "application/zip": 200,
};

/**
 * Receives a photo (already resized in the browser), a voice memo, or the training
 * zip, and stores it on fal.ai's CDN. For a replay (demo mode, the demo preset) nothing
 * leaves the server: the answer is a placeholder URL that keeps the file name.
 */
export async function POST(request: Request) {
  try {
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof Blob)) return Response.json({ error: "No file received." }, { status: 400 });
    const type = file.type.split(";")[0];
    const maxMb = LIMITS[type];
    if (!maxMb) return Response.json({ error: "Use a JPEG, PNG or WebP photo, an audio memo, or a zip." }, { status: 415 });
    if (file.size > maxMb * 1024 * 1024) return Response.json({ error: `That file is over ${maxMb} MB.` }, { status: 413 });

    if (isReplay(request)) return Response.json(await mockUpload(file instanceof File ? file.name : undefined));
    const fal = falFor(request);
    assertRateLimit(request);
    const url = await fal.storage.upload(file);
    return Response.json({ url });
  } catch (error) {
    return errorResponse(error);
  }
}
