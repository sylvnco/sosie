/**
 * The library: finished videos, copied from fal.ai's CDN into a folder next to the app
 * (`library/`, not versioned), so the results stay on this machine whatever happens to
 * the page or to fal.ai's copy. Names only here; the route does the disk work.
 */
export const LIBRARY_DIR = "library";

/**
 * The file a video is saved as: its take's title, readable, then the end of fal.ai's own
 * file name, so two shots of one take never overwrite each other and the same video is
 * never saved twice. Nothing of the URL can leave the folder: letters, digits and dashes only.
 */
export function libraryFileName(title: string, url: string): string {
  const slug = (s: string, max: number) =>
    s
      .normalize("NFKD")
      .replace(/[^\w\s-]/g, "")
      .trim()
      .toLowerCase()
      .replace(/[\s_-]+/g, "-")
      .slice(0, max)
      .replace(/^-+|-+$/g, "");
  let base = "";
  try {
    base = new URL(url).pathname.split("/").pop() ?? "";
  } catch {}
  const id = slug(base.replace(/\.[a-z0-9]+$/i, ""), 200).slice(-12).replace(/^-+/, "");
  return `${[slug(title, 40) || "take", id].filter(Boolean).join("-")}.mp4`;
}

/** Every video a take holds: the finished one, and any a step produced before a later step failed. */
export function takeVideoUrls(take: { result: { video: { url: string } | null } | null; steps: readonly { output?: { video?: { url: string } } }[] }): string[] {
  const urls = [take.result?.video?.url, ...take.steps.map((s) => s.output?.video?.url)];
  return [...new Set(urls.filter((u): u is string => !!u))];
}
