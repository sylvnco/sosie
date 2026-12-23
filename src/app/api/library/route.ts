import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { assertMediaUrls, errorResponse, isReplay } from "@/lib/fal-server";
import { LIBRARY_DIR, libraryFileName } from "@/lib/library";

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("save"), url: z.url().max(2048), title: z.string().max(80) }),
  z.object({ action: z.literal("open") }),
]);

/** Videos are a few MB; anything far beyond that isn't one of ours. */
const MAX_BYTES = 300 * 1024 * 1024;

const libraryDir = () => path.join(/*turbopackIgnore: true*/ process.cwd(), LIBRARY_DIR);

/**
 * The library folder on the machine that runs Sosie. `save` copies a finished video
 * from fal.ai's CDN into it (once: a file already there is left alone); `open` shows the
 * folder in the system's file manager. A replay saves nothing: its videos are the
 * preset's own files, already on disk.
 */
export async function POST(request: Request) {
  try {
    const body = Body.parse(await request.json());
    const dir = libraryDir();
    await mkdir(dir, { recursive: true });

    if (body.action === "open") {
      const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer" : "xdg-open";
      const child = spawn(opener, [dir], { detached: true, stdio: "ignore" });
      child.on("error", () => {});
      child.unref();
      return Response.json({ dir });
    }

    if (isReplay(request)) return Response.json({ file: null, saved: false });
    assertMediaUrls(request, [body.url]);
    const file = libraryFileName(body.title, body.url);
    const target = path.join(/*turbopackIgnore: true*/ dir, file);
    if (existsSync(target)) return Response.json({ file, saved: false });

    const res = await fetch(body.url);
    if (!res.ok) return Response.json({ error: `fal.ai no longer has that video (${res.status}).` }, { status: 502 });
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length > MAX_BYTES) return Response.json({ error: "That file is too large for the library." }, { status: 413 });
    // Written aside, then renamed: a crash never leaves half a video under its final name.
    const partial = `${target}.part`;
    await writeFile(partial, bytes);
    await rename(partial, target);
    return Response.json({ file, saved: true });
  } catch (error) {
    return errorResponse(error);
  }
}
