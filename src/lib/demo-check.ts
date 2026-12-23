import { SCENES, sceneById } from "./catalog";
import { matchRecording, presetTakes, type PresetRun } from "./demo";
import { stripCues } from "./duration";
import type { JobInput } from "./jobs";
import { inputFor, pausesForPick, planSteps, type StepKind, type TakeSpec, type TwinContext } from "./pipeline";

/**
 * The demo preset, before anything is shot: would its run replay this take, step by
 * step? The same matching the server does (matchRecording), run on the inputs the
 * pipeline would send, each step fed with what the recording returned for the last.
 * Lets the UI say "not in the preset" on a scene and block the button, instead of
 * letting a take fail on a 422 and offering to shoot it again.
 */

/** `atPick`: the run replays up to the stills and stops at your pick (it never filmed them). */
export type ReplayCheck = { ok: true; atPick?: true } | { ok: false; step: StepKind; reason: string };

/** autoFilm: the take films the recommended still without stopping at your pick. */
export type ReplayOptions = { autoFilm: boolean };

const ORIGIN = "https://demo.invalid";

export function demoReplayCheck(run: PresetRun, take: TakeSpec, twin: TwinContext, opts: ReplayOptions = { autoFilm: false }): ReplayCheck {
  return replayFrom(run, take, twin, 0, {}, opts);
}

/**
 * At your pick: would the run replay the rest of the take from this still? Only the
 * still the run really filmed replays; another one is refused with the run's reason.
 */
export function demoFilmCheck(run: PresetRun, take: TakeSpec, twin: TwinContext, stillUrl: string): ReplayCheck {
  return replayFrom(run, take, twin, 1, { still: stillUrl }, { autoFilm: true });
}

function replayFrom(run: PresetRun, take: TakeSpec, twin: TwinContext, start: number, from: { still?: string }, opts: ReplayOptions): ReplayCheck {
  const kinds = planSteps(take.engine, twin.transcribe && stripCues(take.script) !== "");
  const prev: { still?: string; audio?: string; media?: string } = { ...from };
  for (const [i, kind] of kinds.entries()) {
    if (i < start) continue;
    let input: JobInput;
    try {
      input = inputFor(kind, take, twin, prev);
    } catch (error) {
      return { ok: false, step: kind, reason: (error as Error).message };
    }
    const match = matchRecording(run, input);
    if (!match.ok) return { ok: false, step: kind, reason: match.reason };
    const out = match.recording.output(ORIGIN);
    if (kind === "still") {
      // Stills the run never filmed from: the take honestly ends at your pick.
      if (out.recordedPick == null && pausesForPick(take.engine) && !opts.autoFilm) return { ok: true, atPick: true };
      prev.still = out.images?.[out.recordedPick ?? 0]?.url;
    }
    if (kind === "tts" && out.audio) prev.audio = prev.media = out.audio.url;
    if (out.video) prev.media ??= out.video.url;
  }
  return { ok: true };
}

/** Scenes the preset has for this take as it stands (engine, identity, words). */
export function recordedScenes(run: PresetRun, take: TakeSpec, twin: TwinContext, opts?: ReplayOptions): string[] {
  return SCENES.filter((s) => demoReplayCheck(run, { ...take, sceneId: s.id, customScene: undefined }, twin, opts).ok).map((s) => s.id);
}

export type Repair = { label: string; patch: Partial<TakeSpec> } | null;

/**
 * The one-click way back to something the preset can replay: the recorded scene if that
 * is all that changed, otherwise the take as the preset has it.
 */
export function demoRepair(run: PresetRun, take: TakeSpec, twin: TwinContext, opts?: ReplayOptions): Repair {
  if (demoReplayCheck(run, take, twin, opts).ok) return null;
  // A scene the run replays to the end, not one that only has stills to pick from.
  const scene = SCENES.map((s) => s.id).find((id) => {
    const c = demoReplayCheck(run, { ...take, sceneId: id, customScene: undefined }, twin, opts);
    return c.ok && !c.atPick;
  });
  if (scene) return { label: `Back to the preset's scene (${sceneById(scene)?.name ?? scene})`, patch: { sceneId: scene, customScene: undefined } };
  const original = presetTakes(run).find((d) => d.id === take.id);
  if (!original) return null;
  const patch: Partial<TakeSpec> = {
    engine: original.engine,
    identity: original.identity,
    sceneId: original.sceneId,
    customScene: undefined,
    script: original.script,
    seconds: original.seconds,
    motion: original.motion,
    stills: original.stills,
  };
  // Only offer a repair that repairs.
  return demoReplayCheck(run, { ...take, ...patch }, twin, opts).ok ? { label: "Restore the preset's take", patch } : null;
}
