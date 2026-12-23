import type { Twin } from "./twin";

/** How the browser reads and uploads a photo (injected, so the order of things is testable). */
export type UploadIO = {
  read: (url: string) => Promise<Blob>;
  /** Shrinks your own photo before it leaves (preparePhoto). */
  prepare: (blob: Blob) => Promise<Blob>;
  /** POST /api/upload: the file's URL on fal.ai's storage. */
  upload: (blob: Blob, name: string) => Promise<string>;
};

/** A file the app itself serves (the demo preset's photos): fal.ai can't read it there. */
export const isAppFile = (url: string) => url.startsWith("/") && !url.startsWith("//");

/**
 * Puts the twin's reference photos where fal.ai can read them, the first time a
 * generation needs them. Your own photos (blob: URLs, this tab only) are shrunk,
 * uploaded, and replaced by their fal.ai URL. A photo shipped with the app keeps its
 * URL for the screen and gets its fal.ai copy as `remote`, kept in the profile: it is
 * uploaded once. Returns null when nothing had to be uploaded.
 */
export async function uploadReferences(twin: Twin, io: UploadIO): Promise<Twin | null> {
  let changed = false;
  const photos = await Promise.all(
    twin.photos.map(async (p) => {
      if (!twin.referenceIds.includes(p.id)) return p;
      if (p.url.startsWith("blob:")) {
        const url = await io.upload(await io.prepare(await io.read(p.url)), `${p.id}.jpg`);
        changed = true;
        return { ...p, url };
      }
      if (isAppFile(p.url) && !p.remote) {
        const remote = await io.upload(await io.read(p.url), `${p.id}.jpg`);
        changed = true;
        return { ...p, remote };
      }
      return p;
    }),
  );
  return changed ? { ...twin, photos } : null;
}
