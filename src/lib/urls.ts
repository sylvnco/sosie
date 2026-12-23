/**
 * Which media URLs the server agrees to pass to a model. Without this, anyone could
 * point /api/jobs at any file and spend the server's fal.ai key on it.
 * Allowed: fal.ai's own CDN (where /api/upload and the models put files), plus, for a
 * replay only, the app's own origin (the demo preset's files in public/demo-preset).
 */
const FAL_HOSTS = ["fal.media"];
/** Some fal.ai models hand back files from fal's bucket on Google Cloud Storage. */
const FAL_BUCKET = { host: "storage.googleapis.com", prefix: "/falserverless/" };

export function isAllowedMediaUrl(value: string, opts: { origin?: string; demo?: boolean } = {}): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (opts.demo) {
    if (opts.origin && url.origin === opts.origin) return true;
    if (url.hostname === "example.invalid") return true;
  }
  if (url.protocol !== "https:") return false;
  if (url.hostname === FAL_BUCKET.host) return url.pathname.startsWith(FAL_BUCKET.prefix);
  return FAL_HOSTS.some((h) => url.hostname === h || url.hostname.endsWith(`.${h}`));
}

/** The path of a URL ("/demo-preset/media/talk.mp4"), or "" if it isn't one. */
export function pathOf(value: string): string {
  try {
    return new URL(value).pathname;
  } catch {
    return "";
  }
}
