"use client";

import type { Config, Human } from "@vladmandic/human";
import { dHash, laplacianVariance, toGray, type FaceMeasure, type PhotoMeasure } from "./photo-gate";
import type { FrameFaces } from "./likeness";

/**
 * The in-browser face model: @vladmandic/human (TensorFlow.js), loaded on first use
 * from /vendor/human (copied there by tools/copy-vendor.mjs). Three models, ~8 MB,
 * cached by the browser in IndexedDB after the first load:
 * blazeface finds faces, facemesh gives landmarks and head pose, faceres gives a
 * 1024-number identity embedding. Nothing is sent anywhere.
 */

const HUMAN_URL = "/vendor/human/human.esm.js";

const CONFIG: Partial<Config> = {
  modelBasePath: "/vendor/human/models/",
  backend: "webgl",
  debug: false,
  warmup: "none",
  cacheModels: true,
  // Every image is new: never reuse the previous frame's result.
  cacheSensitivity: 0,
  filter: { enabled: false },
  gesture: { enabled: false },
  body: { enabled: false },
  hand: { enabled: false },
  object: { enabled: false },
  segmentation: { enabled: false },
  face: {
    enabled: true,
    detector: { enabled: true, rotation: true, maxDetected: 5, minConfidence: 0.5, return: false },
    mesh: { enabled: true },
    iris: { enabled: false },
    attention: { enabled: false },
    description: { enabled: true },
    emotion: { enabled: false },
    antispoof: { enabled: false },
    liveness: { enabled: false },
  },
};

/** Faces smaller than this (in pixels of the analysed picture) are background: posters, passers-by. */
const MIN_FACE_PX = 40;
/** Long side of the picture the detector sees. */
const DETECT_SIDE = 1024;

let loading: Promise<Human> | null = null;

function loadFaceModel(): Promise<Human> {
  if (!loading) {
    loading = (async () => {
      const mod = (await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ HUMAN_URL)) as {
        Human?: new (c: Partial<Config>) => Human;
        default?: new (c: Partial<Config>) => Human;
      };
      const Ctor = mod.Human ?? mod.default;
      if (!Ctor) throw new Error("The face model didn't load.");
      let human = new Ctor(CONFIG);
      try {
        await human.load();
      } catch {
        // No WebGL (some headless or locked-down browsers): the CPU backend is slower but works.
        human = new Ctor({ ...CONFIG, backend: "cpu" });
        await human.load();
      }
      return human;
    })().catch((error) => {
      loading = null;
      throw error;
    });
  }
  return loading;
}

export type Analysed = { measure: PhotoMeasure; embeddings: number[][] };

type Drawable = HTMLImageElement | HTMLVideoElement | HTMLCanvasElement | ImageBitmap;

function sizeOf(src: Drawable): { w: number; h: number } {
  if (src instanceof HTMLImageElement) return { w: src.naturalWidth, h: src.naturalHeight };
  if (src instanceof HTMLVideoElement) return { w: src.videoWidth, h: src.videoHeight };
  return { w: src.width, h: src.height };
}

function canvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return { c, g: c.getContext("2d", { willReadFrequently: true })! };
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Couldn't open ${url.split("/").pop()}.`));
    img.src = url;
  });
}

/**
 * Face sharpness: Laplacian variance of the face at its own resolution (capped at
 * 384 px tall). Never upscaled: enlarging a small face blurs it and would penalise it
 * twice, which is what made an earlier fixed-256-px version miss a motion-blurred
 * photo.
 */
function faceSharpness(src: Drawable, box: readonly number[]): number {
  const [x, y, w, h] = box;
  const scale = Math.min(1, 384 / h);
  const width = Math.max(16, Math.round(w * scale));
  const height = Math.max(16, Math.round(h * scale));
  const { g } = canvas(width, height);
  g.drawImage(src, x, y, w, h, 0, 0, width, height);
  const gray = toGray(g.getImageData(0, 0, width, height).data, width, height);
  return laplacianVariance(gray, width, height);
}

function pictureHash(src: Drawable): string {
  const { g } = canvas(9, 8);
  g.drawImage(src, 0, 0, 9, 8);
  return dHash(toGray(g.getImageData(0, 0, 9, 8).data, 9, 8));
}

/** Finds the faces in a picture: boxes in the picture's own pixels, yaw, embeddings. */
async function detect(src: Drawable): Promise<{ faces: FaceMeasure[]; embeddings: number[][]; scale: number }> {
  const human = await loadFaceModel();
  const { w, h } = sizeOf(src);
  const scale = Math.min(1, DETECT_SIDE / Math.max(w, h));
  const { c, g } = canvas(w * scale, h * scale);
  g.drawImage(src, 0, 0, c.width, c.height);
  const result = await human.detect(c);
  const faces: FaceMeasure[] = [];
  const embeddings: number[][] = [];
  for (const f of result.face) {
    if (f.box[3] < MIN_FACE_PX) continue;
    faces.push({
      box: [f.box[0] / scale, f.box[1] / scale, f.box[2] / scale, f.box[3] / scale],
      score: f.score,
      yaw: f.rotation ? (f.rotation.angle.yaw * 180) / Math.PI : null,
    });
    embeddings.push(f.embedding ? Array.from(f.embedding) : []);
  }
  return { faces, embeddings, scale };
}

async function analysePhoto(id: string, src: Drawable): Promise<Analysed> {
  const { w, h } = sizeOf(src);
  const { faces, embeddings } = await detect(src);
  const sharp = faces.length === 1 ? faceSharpness(src, faces[0].box) : null;
  return {
    measure: { id, width: w, height: h, faces, sharpness: sharp, hash: pictureHash(src) },
    embeddings,
  };
}

const photoCache = new Map<string, Promise<Analysed>>();

/** Analyses a photo by URL, once per page. */
export function analysePhotoUrl(id: string, url: string): Promise<Analysed> {
  let p = photoCache.get(url);
  if (!p) {
    p = loadImage(url).then((img) => analysePhoto(id, img));
    p.catch(() => photoCache.delete(url));
    photoCache.set(url, p);
  }
  return p.then((a) => ({ ...a, measure: { ...a.measure, id } }));
}

/** A frame as sampled: its faces' embeddings, a thumbnail, and a close crop of its largest face. */
export type SampledFrame = FrameFaces & { thumb: string; faceThumb: string | null };

/** A square crop around a face box (with some margin), as a small JPEG data URL. */
function faceCrop(src: Drawable, box: readonly number[], size = 112): string {
  const [x, y, w, h] = box;
  const side = Math.max(w, h) * 1.35;
  const { c, g } = canvas(size, size);
  g.drawImage(src, x + w / 2 - side / 2, y + h / 2 - side / 2, side, side, 0, 0, size, size);
  return c.toDataURL("image/jpeg", 0.8);
}

/**
 * Reads frames from a video at the given times and embeds every face in each.
 * The video must be same-origin or CORS-enabled, or the canvas is tainted.
 */
export async function sampleVideo(
  url: string,
  times: number[],
  opts: { signal?: AbortSignal; onFrame?: (done: number, total: number) => void } = {},
): Promise<SampledFrame[]> {
  const video = document.createElement("video");
  video.crossOrigin = "anonymous";
  video.muted = true;
  video.preload = "auto";
  video.playsInline = true;
  video.src = url;
  const once = (event: string) =>
    new Promise<void>((resolve, reject) => {
      const ok = () => {
        video.removeEventListener("error", ko);
        resolve();
      };
      const ko = () => {
        video.removeEventListener(event, ok);
        reject(new Error("This browser can't decode the video (H.264), so its frames can't be checked."));
      };
      video.addEventListener(event, ok, { once: true });
      video.addEventListener("error", ko, { once: true });
    });
  await once("loadeddata");
  const thumbH = 96;
  const { c: thumbCanvas, g: thumbG } = canvas((thumbH * video.videoWidth) / video.videoHeight, thumbH);
  const frames: SampledFrame[] = [];
  try {
    for (const [i, t] of times.entries()) {
      if (opts.signal?.aborted) throw opts.signal.reason ?? new Error("Cancelled.");
      video.currentTime = Math.min(t, Math.max(0, video.duration - 0.05));
      await once("seeked");
      const { faces, embeddings } = await detect(video);
      thumbG.drawImage(video, 0, 0, thumbCanvas.width, thumbCanvas.height);
      const largest = faces.reduce<(typeof faces)[number] | null>((a, f) => (!a || f.box[3] > a.box[3] ? f : a), null);
      frames.push({
        t,
        embeddings: embeddings.filter((e) => e.length > 0),
        thumb: thumbCanvas.toDataURL("image/jpeg", 0.7),
        faceThumb: largest ? faceCrop(video, largest.box) : null,
      });
      opts.onFrame?.(i + 1, times.length);
    }
  } finally {
    video.removeAttribute("src");
    video.load();
  }
  return frames;
}

/** Duration of a video file, read from its metadata. */
export function videoDuration(url: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const v = document.createElement("video");
    v.preload = "metadata";
    v.muted = true;
    v.onloadedmetadata = () => resolve(v.duration);
    v.onerror = () => reject(new Error("Couldn't read the video."));
    v.src = url;
  });
}
