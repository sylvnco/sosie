import "server-only";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { NO_PRESET, PHOTOS_ONLY, PresetRunSchema, presetMedia, type PresetRun } from "./demo";
import { PresetPhotosSchema, photoPresetMedia, type PresetPhotos } from "./photo-preset";

/**
 * The demo preset on disk: demo/preset/run.json and its files in public/demo-preset,
 * written by `pnpm demo:make`. Read at request time (it can appear while the server
 * runs), validated, and only reported present when every file it names is there:
 * a half-made preset is no preset.
 */

export type PresetState = { ok: true; run: PresetRun } | { ok: false; reason: string };

const PRESET_RUN = path.join("demo", "preset", "run.json");
const PRESET_PHOTOS = path.join("demo", "preset", "photos.json");

export function loadPreset(root: string = process.cwd()): PresetState {
  const file = path.join(root, PRESET_RUN);
  if (!existsSync(file)) return { ok: false, reason: existsSync(path.join(root, PRESET_PHOTOS)) ? PHOTOS_ONLY : NO_PRESET };
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return { ok: false, reason: "demo/preset/run.json isn't valid JSON: run pnpm demo:make again." };
  }
  const parsed = PresetRunSchema.safeParse(data);
  if (!parsed.success) return { ok: false, reason: "demo/preset/run.json doesn't match the preset format: run pnpm demo:make again." };
  const missing = presetMedia(parsed.data).filter((p) => !existsSync(path.join(root, "public", p)));
  if (missing.length) return { ok: false, reason: `The demo preset is missing ${missing.length} file${missing.length > 1 ? "s" : ""} (${missing[0]}…): run pnpm demo:make again.` };
  return { ok: true, run: parsed.data };
}

export type PhotoPresetState = { ok: true; photos: PresetPhotos } | { ok: false; reason: string };

/**
 * The preset's photos only (demo/preset/photos.json and public/demo-preset/photos/NN.jpg):
 * a fictional twin to check and shoot for real, nothing to replay. Present only when
 * every photo it lists is on disk.
 */
export function loadPhotoPreset(root: string = process.cwd()): PhotoPresetState {
  const file = path.join(root, PRESET_PHOTOS);
  if (!existsSync(file)) return { ok: false, reason: NO_PRESET };
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return { ok: false, reason: "demo/preset/photos.json isn't valid JSON." };
  }
  const parsed = PresetPhotosSchema.safeParse(data);
  if (!parsed.success) return { ok: false, reason: "demo/preset/photos.json doesn't match the preset format." };
  const missing = photoPresetMedia(parsed.data).filter((p) => !existsSync(path.join(root, "public", p)));
  if (missing.length) return { ok: false, reason: `The demo preset is missing ${missing.length} photo${missing.length > 1 ? "s" : ""} (${missing[0]}…).` };
  return { ok: true, photos: parsed.data };
}

