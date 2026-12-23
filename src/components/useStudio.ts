"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { z } from "zod";
import { ApiFailure, api, preparePhoto, resumeJob, runJob } from "@/lib/client";
import { analysePhotoUrl, sampleVideo, videoDuration, type Analysed } from "@/lib/face";
import { centroid, closestReference, cosine, judgeFrame, leaveOneOut, sampleTimes, summarize, twinThreshold, type FrameResult, type LikenessSummary, type StillCheck, type TwinThreshold } from "@/lib/likeness";
import { coverFocus, gateSet, type GatedSet } from "@/lib/photo-gate";
import { FatalBatchError, NO_REFERENCE, runBatch, type BatchEvent, type ScreenStills, type StepRecord } from "@/lib/pipeline";
import { ServerConfigSchema, type ServerConfig } from "@/lib/server-config";
import { createStore, type Store } from "@/lib/store";
import { presetKey, presetTwin, type PresetRun } from "@/lib/demo";
import { photoPresetKey, photoPresetTwin, photoPresetWeek, type PresetPhotos } from "@/lib/photo-preset";
import { uploadReferences } from "@/lib/references";
import { DROPPED, committedBefore, ledger, ledgerRow, startWeek } from "@/lib/ledger";
import { TakesSchema, byDay, newTake, presetWeek, settleAfterReload, startShoot, takeEstimate, type Take } from "@/lib/takes";
import { StoredTwin, emptyTwin, twinContext, type Twin } from "@/lib/twin";

// ---------------------------------------------------------------------------------------
// Stores: your twin, and the demo preset's, kept apart so the demo never overwrites yours.

// Takes left mid-shoot by a reload either resume (fal.ai has work for them) or go back to draft.
const StoredTakes = TakesSchema.transform(settleAfterReload);

/**
 * How the batch runs: the spend cap (a budget for the week), whether a passing still is
 * filmed without stopping at your pick, and what takes removed this week had spent.
 */
export type BatchSettings = { cap: number | null; autoFilm: boolean; removedSpend: number };
const BatchSettingsSchema = z.object({ cap: z.number().positive().max(10_000).nullable(), autoFilm: z.boolean(), removedSpend: z.number().min(0).max(100_000).default(0) });
const defaultSettings = (): BatchSettings => ({ cap: null, autoFilm: false, removedSpend: 0 });

type Stores = { twin: Store<Twin>; takes: Store<Take[]>; settings: Store<BatchSettings> };

const own: Stores = {
  twin: createStore<Twin>("sosie.twin.v1", emptyTwin, StoredTwin),
  takes: createStore<Take[]>("sosie.takes.v1", () => [newTake([], "references")], StoredTakes),
  settings: createStore<BatchSettings>("sosie.batch.v1", defaultSettings, BatchSettingsSchema),
};

/** Which twin is on screen: yours (the default, empty at first) or the demo preset. */
type View = "own" | "preset";
const view = createStore<View>("sosie.view.v1", () => "own", z.enum(["own", "preset"]));

/** One set of stores per preset (a regenerated preset starts afresh). */
const presetCache = new Map<string, Stores>();
function storesFor(key: string, twin: () => Twin, takes: () => Take[]): Stores {
  let s = presetCache.get(key);
  if (!s) {
    s = {
      twin: createStore<Twin>(`sosie.preset.${key}.twin`, twin, StoredTwin),
      takes: createStore<Take[]>(`sosie.preset.${key}.takes`, takes, StoredTakes),
      settings: createStore<BatchSettings>(`sosie.preset.${key}.batch`, defaultSettings, BatchSettingsSchema),
    };
    presetCache.set(key, s);
  }
  return s;
}
const presetStores = (run: PresetRun) => storesFor(presetKey(run), () => presetTwin(run), () => presetWeek(run));
const photoStores = (p: PresetPhotos) => storesFor(photoPresetKey(p), () => photoPresetTwin(p), photoPresetWeek);

/** Back to the stores' starting state (the preset as it ships, or an empty twin). */
function resetStores(s: Stores) {
  // The copies of the preset's photos on fal.ai's storage stay: they'd only be uploaded again.
  const remote = new Map(s.twin.get().photos.flatMap((p) => (p.remote ? [[p.url, p.remote] as const] : [])));
  s.twin.reset();
  if (remote.size) s.twin.set((t) => ({ ...t, photos: t.photos.map((p) => (remote.has(p.url) ? { ...p, remote: remote.get(p.url) } : p)) }));
  s.takes.reset();
  s.settings.reset();
}

/**
 * The stores on screen. `preset`: the full demo preset (replayed). `photos`: the preset
 * with its photos only, a fictional twin shot for real; used when there's no full one.
 */
export function useStores(preset: PresetRun | null, photos: PresetPhotos | null = null) {
  const v = useSyncExternalStore(view.subscribe, view.get, view.getServer);
  const source = preset ? presetStores(preset) : photos ? photoStores(photos) : null;
  const active: View = v === "preset" && source ? "preset" : "own";
  const s = active === "preset" && source ? source : own;
  const twin = useSyncExternalStore(s.twin.subscribe, s.twin.get, s.twin.getServer);
  const takes = useSyncExternalStore(s.takes.subscribe, s.takes.get, s.takes.getServer);
  const settings = useSyncExternalStore(s.settings.subscribe, s.settings.get, s.settings.getServer);
  const ownTwin = useSyncExternalStore(own.twin.subscribe, own.twin.get, own.twin.getServer);
  /** "Use demo preset": the preset as it ships, every time. Whatever was changed or shot in it before is dropped. */
  const openPreset = useCallback(() => {
    if (!source) return;
    resetStores(source);
    view.set("preset");
  }, [source]);
  /** Your own twin on screen, as you left it, with `update` applied (photos added from the home page). */
  const openOwn = useCallback((update?: (t: Twin) => Twin) => {
    if (update) own.twin.set(update);
    view.set("own");
  }, []);
  return { view: active, twin, takes, settings, setTwin: s.twin.set, setTakes: s.takes.set, setSettings: s.settings.set, ownPhotos: ownTwin.photos.length, openPreset, openOwn };
}

/** What this server does without a visitor key, and whether it replays the demo. */
export function useServerConfig(): ServerConfig | null {
  const [config, setConfig] = useState<ServerConfig | null>(null);
  useEffect(() => {
    let off = false;
    fetch("/api/config")
      .then((r) => r.json())
      .then((data: unknown) => {
        const parsed = ServerConfigSchema.safeParse(data);
        if (!off && parsed.success) setConfig(parsed.data);
      })
      .catch(() => {});
    return () => {
      off = true;
    };
  }, []);
  return config;
}

// ---------------------------------------------------------------------------------------
// Photo gate: every photo is analysed once in the browser; the set is judged on top.

export type PhotoAnalysis = { status: "pending" | "done" | "failed"; analysed?: Analysed; error?: string };

/** A usable photo of the twin, as the likeness check sees it. */
type ReferencePhoto = { id: string; url: string; vector: number[]; loo: number | null; /** object-position for a square crop on the face. */ focus: string };

/** The twin's face for the likeness check: centroid of the usable photos, and its own line. */
export type FaceReference = { vector: number[]; count: number; threshold: TwinThreshold; photos: ReferencePhoto[] };

export function useGate(twin: Twin) {
  const [byUrl, setByUrl] = useState<Record<string, PhotoAnalysis>>({});
  const [modelError, setModelError] = useState<string | null>(null);
  const urls = twin.photos.map((p) => p.url).join("|");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      for (const p of twin.photos) {
        if (cancelled) return;
        try {
          const analysed = await analysePhotoUrl(p.id, p.url);
          if (!cancelled) setByUrl((m) => ({ ...m, [p.url]: { status: "done", analysed } }));
        } catch (error) {
          if (cancelled) return;
          const message = (error as Error).message;
          if (/face model|WebGL|backend/i.test(message)) setModelError(message);
          setByUrl((m) => ({ ...m, [p.url]: { status: "failed", error: message } }));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // Re-run only when the list of photos changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urls]);

  const done = twin.photos.filter((p) => byUrl[p.url]?.status === "done");
  const checked = done.length + twin.photos.filter((p) => byUrl[p.url]?.status === "failed").length;
  const complete = twin.photos.length > 0 && checked === twin.photos.length;
  const gated: GatedSet | null = useMemo(
    () => (done.length ? gateSet(done.map((p) => ({ ...byUrl[p.url].analysed!.measure, id: p.id }))) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [byUrl, urls],
  );

  /**
   * Identity reference: centroid of the usable photos' embeddings (one face each), and
   * the twin's own line, from how well those photos agree with each other. Only once
   * every photo is checked, so the line doesn't move under a running take.
   */
  const reference: FaceReference | null = useMemo(() => {
    if (!gated || !complete) return null;
    const usable = new Set(gated.photos.filter((p) => p.verdict !== "reject").map((p) => p.id));
    const photos = twin.photos
      .filter((p) => usable.has(p.id))
      .map((p) => ({ p, e: byUrl[p.url]?.analysed?.embeddings }))
      .filter((x): x is { p: Twin["photos"][number]; e: number[][] } => !!x.e && x.e.length === 1 && x.e[0].length > 0)
      .map(({ p, e }) => {
        const m = byUrl[p.url].analysed!.measure;
        return { id: p.id, url: p.url, vector: e[0], focus: coverFocus(m, m.faces[0]?.box, 1) };
      });
    if (!photos.length) return null;
    const loo = leaveOneOut(photos.map((p) => p.vector));
    return {
      vector: centroid(photos.map((p) => p.vector)),
      count: photos.length,
      threshold: twinThreshold(loo),
      photos: photos.map((p, i) => ({ ...p, loo: loo[i] ?? null })),
    };
  }, [gated, complete, byUrl, twin.photos]);

  return { byUrl, gated, reference, checked, total: twin.photos.length, modelError };
}

// ---------------------------------------------------------------------------------------
// Likeness check of a finished video, in the browser.

export type CheckedFrame = FrameResult & { thumb: string; faceThumb: string | null; closest: { id: string; similarity: number } | null };

export type Likeness = {
  status: "running" | "done" | "failed";
  done: number;
  total: number;
  frames: CheckedFrame[];
  summary: LikenessSummary | null;
  duration: number | null;
  threshold: number;
  error?: string;
};

export function useLikeness(reference: FaceReference | null) {
  const [byVideo, setByVideo] = useState<Record<string, Likeness>>({});
  const started = useRef(new Set<string>());

  const check = useCallback(
    async (url: string) => {
      if (!reference || started.current.has(url)) return;
      started.current.add(url);
      const match = reference.threshold.match;
      setByVideo((m) => ({ ...m, [url]: { status: "running", done: 0, total: 0, frames: [], summary: null, duration: null, threshold: match } }));
      try {
        const duration = await videoDuration(url);
        const times = sampleTimes(duration);
        const frames = await sampleVideo(url, times, {
          onFrame: (done, total) => setByVideo((m) => ({ ...m, [url]: { ...m[url], done, total, duration } })),
        });
        const judged: CheckedFrame[] = frames.map((f) => {
          const r = judgeFrame(f, reference.vector, { match });
          // The face that was scored (the closest to the twin), against each reference photo.
          const face = f.embeddings.reduce<number[] | null>((best, e) => (!best || cosine(e, reference.vector) > cosine(best, reference.vector) ? [...e] : best), null);
          return { ...r, thumb: f.thumb, faceThumb: f.faceThumb, closest: face ? closestReference(face, reference.photos) : null };
        });
        setByVideo((m) => ({ ...m, [url]: { status: "done", done: frames.length, total: frames.length, frames: judged, summary: summarize(judged), duration, threshold: match } }));
      } catch (error) {
        started.current.delete(url);
        setByVideo((m) => ({ ...m, [url]: { ...m[url], status: "failed", error: (error as Error).message } }));
      }
    },
    [reference],
  );
  return { byVideo, check };
}

/** Faces and likeness of each still of a take against the twin. */
export async function stillChecks(urls: string[], reference: number[]): Promise<StillCheck[]> {
  const out: StillCheck[] = [];
  for (const url of urls) {
    try {
      const a = await analysePhotoUrl(url, url);
      const sims = a.embeddings.filter((e) => e.length).map((e) => cosine(e, reference));
      out.push({ faces: a.measure.faces.length, similarity: sims.length ? Math.max(...sims) : null });
    } catch {
      out.push({ faces: 0, similarity: null });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------
// Batch: shoot takes one after another.

/**
 * Uploads what fal.ai can't read where it is, the first time a generation needs it: your
 * local photos and voice memo, and the demo preset's photos (served by the app).
 */
async function ensureUploaded(twin: Twin, setTwin: (t: Twin) => void): Promise<Twin> {
  const withPhotos = await uploadReferences(twin, {
    read: async (url) => (await fetch(url)).blob(),
    prepare: preparePhoto,
    upload: async (blob, name) => (await api.upload(blob, name)).url,
  });
  let changed = !!withPhotos;
  const photos = (withPhotos ?? twin).photos;
  let voice = twin.voice;
  if (voice.kind !== "preset" && voice.sampleUrl.startsWith("blob:")) {
    const blob = await (await fetch(voice.sampleUrl)).blob();
    const { url } = await api.upload(blob, `voice.${blob.type.includes("mp4") ? "m4a" : "webm"}`);
    voice = { ...voice, sampleUrl: url };
    changed = true;
  }
  if (!changed) return twin;
  const next = { ...twin, photos, voice };
  setTwin(next);
  return next;
}

/** Waits for a value that arrives later (the face reference, while the photo check runs). */
async function waitFor<T>(read: () => T | null, timeoutMs: number, signal?: AbortSignal): Promise<T | null> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = read();
    if (v != null) return v;
    if (signal?.aborted) return null;
    await new Promise((r) => setTimeout(r, 250));
  }
  return read();
}

export type BatchStop = { reason: string; code?: "cap" | "cancelled" | "fatal"; takeId?: string };

export function useBatch(opts: {
  demo: boolean;
  twin: Twin;
  setTwin: (t: Twin) => void;
  takes: Take[];
  setTakes: (fn: (prev: Take[]) => Take[]) => void;
  reference: FaceReference | null;
  settings: BatchSettings;
  setSettings: (fn: (prev: BatchSettings) => BatchSettings) => void;
}) {
  const [running, setRunning] = useState(false);
  const [stopped, setStopped] = useState<BatchStop | null>(null);
  const controller = useRef<AbortController | null>(null);
  const { demo, twin, setTwin, takes, setTakes, reference, settings, setSettings } = opts;
  const { cap, autoFilm, removedSpend } = settings;
  const setCap = useCallback((c: number | null) => setSettings((s) => ({ ...s, cap: c })), [setSettings]);
  const setAutoFilm = useCallback((on: boolean) => setSettings((s) => ({ ...s, autoFilm: on })), [setSettings]);
  const estimate = useCallback((t: Take) => takeEstimate(t, twin, { demo }), [twin, demo]);
  // The week's ledger: spent, reserved at a pick, not spent, left under the cap.
  const book = useMemo(() => ledger(takes, estimate, cap, removedSpend), [takes, estimate, cap, removedSpend]);
  // The reference can arrive while a take runs (the photo check is still going): read it late.
  const latestReference = useRef(reference);
  useEffect(() => {
    latestReference.current = reference;
  }, [reference]);

  const patch = useCallback((id: string, fn: (t: Take) => Take) => setTakes((prev) => prev.map((t) => (t.id === id ? fn(t) : t))), [setTakes]);

  const run = useCallback(
    async (list: Take[], mode: { resume: boolean; waitForPick?: boolean }) => {
      if (running || list.length === 0) return;
      const ac = new AbortController();
      controller.current = ac;
      setRunning(true);
      setStopped(null);
      const ordered = byDay(list);
      const ids = new Set(ordered.map((t) => t.id));
      const from: Record<string, StepRecord[]> = mode.resume ? Object.fromEntries(ordered.map((t) => [t.id, t.steps])) : {};
      const byId = new Map(ordered.map((t) => [t.id, t]));
      // The cap is the week's: this batch starts from what the week already spent or holds
      // at a pick, not from zero.
      const committed = committedBefore(book, ids);
      // A take that didn't run goes back where it was: at your pick, interrupted with what it
      // already has (the cap stopped it), or draft.
      const settled = (t: Take): Take["status"] =>
        byId.get(t.id)?.status === "pick" ? "pick" : t.steps.some((s) => s.state === "done" || s.submitted) ? "interrupted" : "draft";
      // A fresh shoot records what it was shot with ("Edited since shot") and carries what
      // the old steps spent into the ledger.
      setTakes((prev) => startShoot(prev, ordered, mode, twin, estimate));
      try {
        // Real mode refuses to start a still-based take the face model can't check yet;
        // the demo (nothing billed) and a resume (already paid) wait for the photo check.
        const needsStill = ordered.some((t) => t.engine !== "one-take");
        const wait = demo || mode.resume;
        const screenStills: ScreenStills | null =
          !wait && needsStill && !latestReference.current
            ? null
            : async (output) => {
                const ref = await waitFor(() => latestReference.current, 120_000, ac.signal);
                if (!ref) throw new FatalBatchError(NO_REFERENCE, "no_reference");
                const checks = await stillChecks((output.images ?? []).map((i) => i.url), ref.vector);
                return { checks, threshold: ref.threshold.match };
              };
        const ready = demo ? twin : await ensureUploaded(twin, setTwin);
        const ctx = twinContext(ready, demo, window.location.origin);
        const onEvent = (e: BatchEvent) => {
          if (e.type === "take-start") patch(e.takeId, (t) => ({ ...t, status: "shooting" }));
          if (e.type === "step")
            patch(e.takeId, (t) => {
              const steps = [...t.steps];
              steps[e.index] = e.step;
              return { ...t, steps };
            });
          if (e.type === "take-done") patch(e.takeId, (t) => ({ ...t, status: "done", result: e.result, error: null }));
          if (e.type === "take-held") patch(e.takeId, (t) => ({ ...t, status: "held", result: e.result, error: e.reason }));
          if (e.type === "take-pick") patch(e.takeId, (t) => ({ ...t, status: "pick", result: e.result, error: null }));
          if (e.type === "take-failed") patch(e.takeId, (t) => ({ ...t, status: e.error === "Cancelled." ? "cancelled" : "failed", error: e.error }));
          if (e.type === "batch-stopped") setStopped({ reason: e.reason, code: e.code, takeId: e.takeId });
        };
        // The cap applies to resumes too: what a take already spent counts, and nothing new
        // is submitted over it (runBatch).
        const outcome = await runBatch(ordered, ctx, { run: runJob, resume: resumeJob, screenStills, waitForPick: mode.waitForPick ?? !autoFilm }, onEvent, ac.signal, {
          cap,
          committed,
          estimate: (spec) => takeEstimate(ordered.find((t) => t.id === spec.id)!, ready, { demo }),
          from,
        });
        setTakes((prev) => prev.map((t) => (ids.has(t.id) && outcome[t.id] === "not-run" ? { ...t, status: settled(t) } : t)));
      } catch (error) {
        const message = error instanceof ApiFailure ? error.message : (error as Error).message;
        setStopped({ reason: message, code: "fatal" });
        setTakes((prev) => prev.map((t) => (ids.has(t.id) && t.status === "queued" ? { ...t, status: settled(t) } : t)));
      } finally {
        setRunning(false);
        controller.current = null;
      }
    },
    [running, demo, twin, setTwin, setTakes, patch, cap, autoFilm, book, estimate],
  );

  /** `waitForPick` overrides auto-film for one shoot (the demo's "See Sosie refuse a still"). */
  const shoot = useCallback((list: Take[], opts: { waitForPick?: boolean } = {}) => run(list, { resume: false, ...opts }), [run]);
  /** Picks up takes a reload or a timeout cut, polling what fal.ai already has instead of paying again. */
  const resume = useCallback((list: Take[]) => run(list, { resume: true }), [run]);
  const cancel = useCallback(() => controller.current?.abort(new Error("Cancelled.")), []);

  /** Your pick: film this still. The stills are reused, only what comes after is paid. */
  const film = useCallback(
    (take: Take, still: number) => {
      const steps = take.steps.map((s) => (s.kind === "still" ? { ...s, chosen: still } : s));
      return run([{ ...take, steps }], { resume: true });
    },
    [run],
  );

  /** Your pick: film none. Nothing after the stills is paid; the take reads as held, by you. */
  const drop = useCallback(
    (take: Take) =>
      patch(take.id, (t) => ({
        ...t,
        status: "held",
        steps: t.steps.map((s) => (s.state === "waiting" ? { ...s, state: "skipped" } : s)),
        error: DROPPED,
      })),
    [patch],
  );

  /** Removing a take doesn't refund it: what it spent this week stays in the ledger. */
  const remove = useCallback(
    (take: Take) => {
      const spent = ledgerRow(take, estimate(take)).spent;
      if (spent > 0) setSettings((s) => ({ ...s, removedSpend: Math.round((s.removedSpend + spent) * 10_000) / 10_000 }));
      setTakes((prev) => prev.filter((t) => t.id !== take.id));
    },
    [estimate, setSettings, setTakes],
  );

  /** "New week": the ledger starts again from zero; the takes and their videos stay. */
  const newWeek = useCallback(() => {
    setTakes((prev) => startWeek(prev, estimate));
    setSettings((s) => ({ ...s, removedSpend: 0 }));
  }, [estimate, setSettings, setTakes]);

  // After a reload: takes that were mid-shoot with work at fal.ai resume on their own.
  const resumedOnce = useRef(false);
  useEffect(() => {
    if (resumedOnce.current || running) return;
    const interrupted = takes.filter((t) => t.status === "interrupted");
    if (!interrupted.length) return;
    // Next tick, outside the effect body (the run sets state as soon as it starts).
    const timer = setTimeout(() => {
      resumedOnce.current = true;
      void resume(interrupted);
    }, 0);
    return () => clearTimeout(timer);
  }, [takes, running, resume]);

  return { running, stopped, shoot, resume, cancel, film, drop, remove, newWeek, cap, setCap, autoFilm, setAutoFilm, ledger: book, estimate };
}
