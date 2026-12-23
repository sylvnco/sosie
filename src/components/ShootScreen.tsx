"use client";

import { Ban, Check, Clapperboard, Download, FileText, Pause, Play, RefreshCw, ShieldCheck, Subtitles, Volume2, VolumeX, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PLATFORMS, PRICES, engineById, platformById, sceneById, type PlatformId } from "@/lib/catalog";
import { buildCaptions, estimateWordTimings, type Captions } from "@/lib/captions";
import { download, saveText } from "@/lib/client";
import { stripCues } from "@/lib/duration";
import { LIKENESS_LINE_HELP, chooseStill, refusedAbove, type StillCheck } from "@/lib/likeness";
import type { StepKind, StepRecord } from "@/lib/pipeline";
import { sharedInsets } from "@/lib/safe-zones";
import { costOfSteps } from "@/lib/costs";
import { demoFilmCheck } from "@/lib/demo-check";
import { committedBefore } from "@/lib/ledger";
import { avoidedCost, batchPlan, isRecoverable, isStale, shootLabel, stillStepLabel, takeEstimate, type Take } from "@/lib/takes";
import { twinContext, type Twin } from "@/lib/twin";
import { KeyLine, useKey } from "./KeyContext";
import { LikenessStrip } from "./LikenessStrip";
import { PhoneFrame } from "./PhoneFrame";
import { usePreset } from "./PresetContext";
import { ReshootButton } from "./Reshoot";
import { BlockerNote, StatusPill, shootBlocker } from "./ScriptScreen";
import { Button, Card, Money, Note, Pill, PriceDate, Tally, cx } from "./ui";
import { stillChecks, type FaceReference, type Likeness, type useBatch } from "./useStudio";
import { WeekLedger } from "./WeekLedger";

type Batch = ReturnType<typeof useBatch>;

const STEP_LABEL: Record<StepKind, string> = {
  still: "Stills",
  tts: "Voice",
  lipsync: "Lip-sync",
  "muse-r2v": "Video from your photos",
  "muse-i2v": "Video from the still",
  broll: "Motion",
  stt: "Word timings",
};

/** The paid step a held take stopped before, by its model's short name. */
const VIDEO_MODEL: Partial<Record<StepKind, string>> = { broll: "Kling", "muse-i2v": "Muse", tts: "the voice and HeyGen", lipsync: "HeyGen" };

const CHECK_ORIGIN = "https://demo.invalid";

export function ShootScreen(props: {
  demo: boolean;
  twin: Twin;
  takes: Take[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  batch: Batch;
  likeness: Record<string, Likeness>;
  reference: FaceReference | null;
  onEditScript: () => void;
  onPatch: (id: string, patch: Partial<Take>) => void;
}) {
  const { demo, twin, takes, selectedId, onSelect, batch, likeness, reference } = props;
  const take = takes.find((t) => t.id === selectedId) ?? takes[0] ?? null;

  return (
    <div className="grid gap-6 lg:grid-cols-[300px_minmax(0,1fr)] xl:grid-cols-[300px_minmax(0,1fr)_360px]">
      <Queue takes={takes} twin={twin} demo={demo} selectedId={take?.id ?? null} onSelect={onSelect} batch={batch} likeness={likeness} reference={reference} />
      {take ? (
        <>
          <Monitor
            key={take.id}
            take={take}
            twin={twin}
            demo={demo}
            reference={reference}
            likeness={take.result?.video ? likeness[take.result.video.url] : undefined}
            batch={batch}
            onEditScript={props.onEditScript}
            onPatch={(p) => props.onPatch(take.id, p)}
          />
          <Details take={take} twin={twin} demo={demo} reference={reference} />
        </>
      ) : (
        <Card className="xl:col-span-2">
          <p className="text-soft">No takes yet: write one in Script.</p>
        </Card>
      )}
    </div>
  );
}

function Queue(props: { takes: Take[]; twin: Twin; demo: boolean; selectedId: string | null; onSelect: (id: string) => void; batch: Batch; likeness: Record<string, Likeness>; reference: FaceReference | null }) {
  const { takes, twin, demo, selectedId, onSelect, batch, likeness, reference } = props;
  const run = usePreset();
  const { canPay } = useKey();
  const ctx = useMemo(() => twinContext(twin, demo, CHECK_ORIGIN), [twin, demo]);
  // Takes that can't run as they stand (not in the preset, no key, no face reference) aren't offered here.
  const ready = takes.filter((t) => !shootBlocker(t, ctx, run, reference, batch.autoFilm, canPay));
  const plan = batchPlan(ready, (t) => takeEstimate(t, twin, { demo }).total, batch.cap, { committed: committedBefore(batch.ledger, new Set()) });
  return (
    <Card id="queue" title="Queue" aside={batch.running ? <Button size="sm" variant="ghost" onClick={batch.cancel}>Cancel all</Button> : null} className="self-start lg:sticky lg:top-20">
      <WeekLedger ledger={batch.ledger} takes={takes} estimate={batch.estimate} demo={demo} className="mb-4 border-b border-line pb-4" />
      <ol className="space-y-2" aria-label="Takes in the queue">
        {takes.map((t) => {
          const lk = t.result?.video ? likeness[t.result.video.url] : undefined;
          return (
            <li key={t.id}>
              <button
                type="button"
                onClick={() => {
                  onSelect(t.id);
                  revealMonitor();
                }}
                aria-current={t.id === selectedId ? "true" : undefined}
                className={cx("w-full rounded-lg border p-3 text-left", t.id === selectedId ? "border-paper bg-raised" : "border-line hover:border-line-strong")}
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate font-medium">
                    <span className="num mr-2 text-[12px] text-faint">{t.day}</span>
                    {t.title}
                  </span>
                  <StatusPill take={t} stale={isStale(t, twin)} />
                </span>
                <span className="mt-1 block text-[12.5px] text-faint">{engineById(t.engine).name}</span>
                {t.steps.length > 0 && t.status !== "done" && (
                  <span className="mt-2 flex gap-1" aria-hidden>
                    {t.steps.map((s, i) => (
                      <span
                        key={i}
                        className={cx(
                          "h-1 flex-1 rounded-full",
                          s.state === "done" ? "bg-paper" : s.state === "running" || s.state === "queued" ? "tally-live bg-tally-hot" : s.state === "failed" ? "bg-drift" : s.state === "skipped" && t.status === "held" ? "hatch text-faint" : "bg-raised",
                        )}
                      />
                    ))}
                  </span>
                )}
                {lk?.summary && (
                  <span className={cx("mt-1.5 block text-[12px]", lk.summary.verdict === "holds" ? "text-match" : "text-drift")}>
                    Likeness {lk.summary.counts.match}/{lk.summary.frames} frames
                  </span>
                )}
                {t.status === "held" && (
                  <span className="mt-1.5 block text-[12px] text-drift">
                    Held: <Money value={avoidedCost(t, twin, { demo })} /> not spent
                  </span>
                )}
                {t.status === "pick" && <span className="mt-1.5 block text-[12px] text-paper">{pickLine(t)}</span>}
                {t.error && t.status !== "held" && <span className="mt-1.5 block text-[12px] leading-snug text-drift">{t.error}</span>}
              </button>
            </li>
          );
        })}
      </ol>
      {batch.stopped && batch.stopped.code !== "cancelled" && (
        <p role="alert" className="mt-3 text-[13px] text-drift">
          Batch stopped: {batch.stopped.reason}
        </p>
      )}
      {!batch.running && plan.candidates > 1 && (
        <>
          <Button variant="primary" className="mt-4 w-full" disabled={plan.run.length === 0} onClick={() => void batch.shoot([...plan.run, ...plan.over])}>
            <Clapperboard className="size-4" aria-hidden /> {shootLabel({ ...plan, all: takes.length })}
          </Button>
        </>
      )}
    </Card>
  );
}

/**
 * On a narrow screen the queue sits above the monitor: after choosing a take there, bring
 * the monitor (and a pick's buttons) into view instead of leaving it under the fold.
 */
function revealMonitor() {
  requestAnimationFrame(() => {
    const el = document.getElementById("monitor");
    if (!el || window.matchMedia("(min-width: 1024px)").matches) return;
    el.scrollIntoView({ block: "start" });
  });
}

/** "#2 recommended" under a take waiting for your pick. */
function pickLine(t: Take): string {
  const still = t.steps.find((s) => s.kind === "still");
  const n = t.result?.stills.length ?? 0;
  return still?.pick != null ? `#${still.pick + 1} recommended` : `${n} stills`;
}

/** Captions for a take: transcribed word timings if any, otherwise spread over the speech. */
function captionsFor(take: Take, duration: number | null): Captions | null {
  const script = stripCues(take.script);
  if (!script) return null;
  if (take.result?.words?.length) return buildCaptions("transcribed", take.result.words);
  if (!duration) return null;
  // Speech starts a beat in and ends just before the clip does.
  return buildCaptions("estimated", estimateWordTimings(take.script, 0.2, Math.max(0.5, duration - 0.3)));
}

function Monitor(props: {
  take: Take;
  twin: Twin;
  demo: boolean;
  reference: FaceReference | null;
  likeness: Likeness | undefined;
  batch: Batch;
  onEditScript: () => void;
  onPatch: (p: Partial<Take>) => void;
}) {
  const { take, twin, demo, reference, likeness, batch, onEditScript } = props;
  const video = useRef<HTMLVideoElement>(null);
  const [platformId, setPlatformId] = useState<PlatformId>("tiktok");
  const [showUi, setShowUi] = useState(true);
  const [showSafe, setShowSafe] = useState(false);
  const [showCaptions, setShowCaptions] = useState(true);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(true);
  const platform = platformById(platformId);
  const src = take.result?.video?.url ?? null;
  const recommended = take.steps.find((s) => s.kind === "still")?.pick;
  const stillIndex = take.result?.pickedStill ?? (take.status === "pick" ? recommended : null);
  const still = take.result && stillIndex != null ? (take.result.stills[stillIndex] ?? null) : null;
  const captions = useMemo(() => (showCaptions ? captionsFor(take, duration) : null), [take, duration, showCaptions]);
  // Captions sit where no platform covers them: the clip is the same whichever preview is on.
  const insets = sharedInsets(PLATFORMS);
  const est = takeEstimate(take, twin, { demo });
  const running = take.status === "shooting" || take.status === "queued";
  const run = usePreset();
  const { canPay } = useKey();
  const ctx = useMemo(() => twinContext(twin, demo, CHECK_ORIGIN), [twin, demo]);
  const blocker = running ? null : shootBlocker(take, ctx, run, reference, batch.autoFilm, canPay);
  const recoverable = !running && isRecoverable(take);
  const stuck = take.steps.find((s) => s.errorCode === "timeout" && s.submitted);
  const stale = isStale(take, twin);

  // Smooth playhead while playing; a frame-accurate time also drives the captions.
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = () => {
      if (video.current) setTime(video.current.currentTime);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  const seek = useCallback((t: number) => {
    const v = video.current;
    if (!v) return;
    v.pause();
    v.currentTime = Math.max(0, Math.min(t, (v.duration || t) - 0.05));
    setTime(v.currentTime);
  }, []);

  const toggle = () => {
    const v = video.current;
    if (!v) return;
    if (v.paused) void v.play();
    else v.pause();
  };

  // At your pick the stills are what's judged: they take the phone's place, full size and
  // with nothing written over them, and the phone comes back once a still is filmed.
  const picking = take.status === "pick" && !running;

  return (
    <section id="monitor" aria-labelledby="monitor-title" className="min-w-0 scroll-mt-20">
      <h2 id="monitor-title" className="sr-only">
        Preview of {take.title}
      </h2>
      {picking ? (
        <PickPanel key={take.result?.stills.join("|")} take={take} twin={twin} demo={demo} batch={batch} stale={stale} />
      ) : (
        <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="radiogroup" aria-label="Preview on" className="flex gap-1 rounded-lg border border-line p-1">
          {PLATFORMS.map((p) => (
            <button
              key={p.id}
              type="button"
              role="radio"
              aria-checked={platformId === p.id}
              onClick={() => setPlatformId(p.id)}
              className={cx("h-8 rounded-md px-3 text-[13px]", platformId === p.id ? "bg-raised text-paper" : "text-soft hover:text-paper")}
            >
              {p.name}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Toggle on={showUi} set={setShowUi}>
            App overlay
          </Toggle>
          <Toggle on={showSafe} set={setShowSafe}>
            Safe area
          </Toggle>
          <Toggle on={showCaptions} set={setShowCaptions}>
            <Subtitles className="size-3.5" aria-hidden /> Captions
          </Toggle>
        </div>
      </div>

      <div className="mt-5">
        <PhoneFrame platform={platform} showUi={showUi} showSafe={showSafe} captions={src ? captions : null} captionInsets={insets} time={time} handle={`@${twin.name.toLowerCase().replace(/\s+/g, "")}`} caption={[take.caption, take.hashtags.join(" ")].filter(Boolean).join(" ")}>
          {src ? (
            <video
              ref={video}
              src={src}
              className="size-full object-cover"
              playsInline
              muted={muted}
              loop
              preload="auto"
              onClick={toggle}
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
              onTimeUpdate={(e) => !playing && setTime(e.currentTarget.currentTime)}
              aria-label={`${take.title}, generated video`}
            />
          ) : (
            <Placeholder take={take} running={running} still={still} />
          )}
        </PhoneFrame>
      </div>
        </>
      )}

      {src && (
        <div className="mx-auto mt-4 flex w-[min(300px,78vw)] items-center justify-between gap-2">
          <Button size="sm" onClick={toggle} aria-label={playing ? "Pause" : "Play"}>
            {playing ? <Pause className="size-4" aria-hidden /> : <Play className="size-4" aria-hidden />}
            {playing ? "Pause" : "Play"}
          </Button>
          <span className="num text-[12.5px] text-soft">
            {time.toFixed(1)} / {(duration ?? 0).toFixed(1)} s
          </span>
          <Button size="sm" variant="ghost" onClick={() => setMuted((m) => !m)} aria-label={muted ? "Unmute" : "Mute"} aria-pressed={!muted}>
            {muted ? <VolumeX className="size-4" aria-hidden /> : <Volume2 className="size-4" aria-hidden />}
          </Button>
        </div>
      )}
      {src && captions && (
        <p className="mx-auto mt-2 w-[min(300px,78vw)] text-center text-[12px] text-faint">
          {captions.source === "estimated" ? "Captions: estimated timing" : "Captions: transcribed timing"}
        </p>
      )}

      {src && stale && (
        <div role="status" className="mx-auto mt-5 w-[min(420px,92vw)] rounded-lg border border-drift/40 bg-sunk p-3 text-[13px]">
          <p className="font-medium text-drift">Edited since shot</p>
          <p className="mt-1 text-soft">This video is of the previous version.</p>
          {blocker && (
            <div className="mt-2">
              <BlockerNote blocker={blocker} onRepair={props.onPatch} />
            </div>
          )}
          <div className="mt-2">
            <ReshootButton size="sm" cost={est.total} onConfirm={() => void batch.shoot([take])} disabled={batch.running || !!blocker} />
          </div>
        </div>
      )}

      {src && (
        <div className="mt-6 rounded-xl border border-line bg-panel p-4">
          <LikenessStrip likeness={likeness} time={time} duration={duration ?? take.result?.video?.seconds ?? 1} onSeek={seek} reference={reference} />
          {!likeness && <p className="text-[13px] text-soft">Likeness: waiting for the photo check (Twin).</p>}
        </div>
      )}

      {src && !stale && take.status === "done" && (
        <div className="mx-auto mt-4 flex w-[min(420px,92vw)] justify-center">
          <ReshootButton size="sm" cost={est.total} onConfirm={() => void batch.shoot([take])} disabled={batch.running || !!blocker} />
        </div>
      )}

      {take.status === "held" && <HeldNote take={take} twin={twin} demo={demo} />}

      {!src && !running && take.status !== "pick" && (
        <div className="mx-auto mt-5 flex w-[min(340px,86vw)] flex-col gap-2">
          {recoverable && (
            <div className="rounded-lg border border-line-strong bg-sunk p-3 text-[13px] text-soft" role="status">
              {stuck ? (
                <>
                  Still running on fal.ai (request <span className="num break-all text-paper">{stuck.submitted!.requestId}</span>).
                </>
              ) : (
                <>Interrupted by a reload. Resume without paying twice.</>
              )}
              <Button size="sm" className="mt-2" onClick={() => void batch.resume([take])} disabled={batch.running}>
                <RefreshCw className="size-4" aria-hidden /> {stuck ? "Check again" : "Resume"}
              </Button>
            </div>
          )}
          {blocker && <BlockerNote blocker={blocker} onRepair={props.onPatch} />}
          <Button variant="primary" size="lg" onClick={() => void batch.shoot([take])} disabled={batch.running || !!blocker}>
            <Clapperboard className="size-5" aria-hidden /> {take.status === "held" ? "Shoot again" : "Shoot"} · <Money value={est.total} />
          </Button>
          <Button variant="ghost" size="sm" onClick={onEditScript}>
            Edit the script
          </Button>
        </div>
      )}
    </section>
  );
}

/** A take the likeness check stopped: what it didn't spend, and why. */
function HeldNote({ take, twin, demo }: { take: Take; twin: Twin; demo: boolean }) {
  const skipped = take.steps.filter((s) => s.state === "skipped");
  const next = skipped[0]?.kind;
  return (
    <div className="mx-auto mt-5 w-[min(340px,86vw)] rounded-lg border border-drift/40 bg-sunk p-3 text-[13px]" role="status">
      <p className="flex items-center gap-2 font-medium text-paper">
        <ShieldCheck className="size-4 text-match" aria-hidden />
        Stopped before {next ? (VIDEO_MODEL[next] ?? STEP_LABEL[next]) : "the video"}: <Money value={avoidedCost(take, twin, { demo })} /> not spent
      </p>
      <p className="mt-1 text-soft">{take.error}</p>
    </div>
  );
}

/**
 * Your pick: the human checkpoint before the video is paid for. Each still with the
 * check's verdict (crossed out with its reason, or its score), the recommended one
 * selected, and three ways out: film it, roll new stills, or drop the take.
 */
function PickPanel({ take, twin, demo, batch, stale }: { take: Take; twin: Twin; demo: boolean; batch: Batch; stale: boolean }) {
  const step = take.steps.find((s) => s.kind === "still");
  const stills = take.result?.stills ?? [];
  const checks = step?.checks ?? take.result?.stillChecks ?? null;
  const threshold = step?.threshold ?? take.result?.threshold ?? null;
  const verdicts = checks && threshold != null ? chooseStill(checks, threshold).verdicts : null;
  const [selected, setSelected] = useState<number | null>(step?.pick ?? null);
  const est = takeEstimate(take, twin, { demo });
  const after = take.steps.filter((s) => s.kind !== "still" && s.state !== "done").map((s) => s.kind);
  const videoCost = costOfSteps(est, after);
  const stillsCost = costOfSteps(est, ["still"]);
  const run = usePreset();
  const ctx = useMemo(() => twinContext(twin, demo, CHECK_ORIGIN), [twin, demo]);
  // The preset films only the still its run really animated; the others say so before any click.
  const replay = run && selected != null && stills[selected] ? demoFilmCheck(run, take, ctx, stills[selected]) : null;
  const refused = replay && !replay.ok ? replay.reason : null;
  // Filming and re-rolling are paid: without a key they wait (the replay needs none).
  const { canPay } = useKey();
  const keyMissing = !run && !canPay;
  // The cap is the week's: filming spends the rest of this take on top of what the week
  // already spent and what other picks hold (the same count runBatch makes).
  const committed = committedBefore(batch.ledger, new Set([take.id]));
  const left = batch.cap == null ? null : Math.max(0, batch.cap - committed);
  const filmOver = left != null && videoCost > left + 1e-9;
  const rerollOver = left != null && est.total > left + 1e-9;
  const headline = checks && threshold != null ? refusedAbove(checks, threshold, step?.pick) : null;
  // The panel replaces the phone: on a narrow screen, bring it up from under the queue.
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    const r = panel.current?.getBoundingClientRect();
    if (r && (r.top < 56 || r.bottom > window.innerHeight)) panel.current?.scrollIntoView({ block: "start" });
  }, [take.id]);
  // Two stills stay the size of three: each is judged at the same scale.
  const cols = Math.max(3, stills.length);

  return (
    <section ref={panel} aria-labelledby="pick-title" className="mx-auto w-full max-w-[560px] scroll-mt-20 rounded-xl border border-line-strong bg-panel p-4">
      <div className="flex items-baseline justify-between gap-3">
        <h3 id="pick-title" className="text-[15px] font-semibold tracking-tight">
          Your pick
          <span className="ml-2 font-normal text-soft">{take.title}</span>
        </h3>
        {threshold != null && <span className="num shrink-0 text-[12px] text-faint" title={LIKENESS_LINE_HELP}>line {threshold.toFixed(2)}</span>}
      </div>
      {headline && <p className="mt-1 text-[13px] text-paper">{headline}</p>}
      <fieldset className="mt-3">
        <legend className="sr-only">Still to film</legend>
        <div className="mx-auto grid gap-3" style={{ gridTemplateColumns: `repeat(${stills.length}, minmax(0, 1fr))`, maxWidth: `${(stills.length / cols) * 100}%` }}>
          {stills.map((u, i) => {
            const v = verdicts?.[i];
            const out = !!v && !v.ok;
            const sim = checks?.[i]?.similarity;
            return (
              <label
                key={u}
                className={cx(
                  "block overflow-hidden rounded-md border has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-paper",
                  out ? "cursor-not-allowed border-line" : "cursor-pointer",
                  selected === i ? "border-paper ring-1 ring-paper" : !out && "border-line hover:border-line-strong",
                )}
              >
                <input type="radio" name={`pick-${take.id}`} className="sr-only" checked={selected === i} disabled={out} onChange={() => setSelected(i)} aria-describedby={`pick-${take.id}-${i}`} />
                <span className="relative block">
                  {/* eslint-disable-next-line @next/next/no-img-element -- generated stills */}
                  <img src={u} alt={`Still ${i + 1}`} className={cx("aspect-[9/16] w-full object-cover", out && "opacity-40 grayscale")} />
                  {out && (
                    <span aria-hidden className="absolute inset-0 flex items-center justify-center">
                      <Ban className="size-8 text-paper drop-shadow-[0_1px_3px_rgba(0,0,0,0.8)]" />
                    </span>
                  )}
                </span>
                <span id={`pick-${take.id}-${i}`} className="block px-1.5 py-1 text-[11px] leading-snug">
                  <span className="flex items-center justify-between gap-1">
                    <span className={out ? "text-soft line-through" : "font-medium text-paper"}>#{i + 1}</span>
                    <span className="num text-soft">{sim != null ? sim.toFixed(2) : "—"}</span>
                  </span>
                  {out ? <span className="block text-drift">{v.text}</span> : i === step?.pick ? <span className="block text-match">Recommended</span> : <span className="block text-faint">Passes</span>}
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>
      {stale && <p className="mt-3 text-[12.5px] text-drift">Edited since these stills: re-roll them.</p>}
      {refused && (
        <p role="status" className="mt-3 text-[12.5px] text-drift">
          Not in the preset: {refused}
        </p>
      )}
      {keyMissing && <KeyLine className="mt-3" />}
      <div className="mt-3 flex flex-col gap-2">
        <Button variant="primary" onClick={() => selected != null && void batch.film(take, selected)} disabled={batch.running || selected == null || !!refused || stale || filmOver || keyMissing}>
          <Clapperboard className="size-4" aria-hidden />
          {filmOver ? (
            <span className="whitespace-nowrap">
              Over your cap: <Money value={videoCost} /> needed, <Money value={left} /> left
            </span>
          ) : (
            <span className="whitespace-nowrap">
              {selected != null ? `Film #${selected + 1}` : "Film"} · <Money value={videoCost} />
            </span>
          )}
        </Button>
        <div className="flex flex-wrap justify-center gap-2">
          <Button size="sm" onClick={() => void batch.shoot([take])} disabled={batch.running || rerollOver || keyMissing} title={rerollOver ? "Over your cap for the week" : undefined}>
            <RefreshCw className="size-4" aria-hidden />
            <span className="whitespace-nowrap">
              Re-roll stills · <Money value={stillsCost} />
            </span>
          </Button>
          <Button size="sm" variant="ghost" onClick={() => batch.drop(take)} disabled={batch.running}>
            <X className="size-4" aria-hidden />
            <span className="whitespace-nowrap">
              Drop the take · <Money value={videoCost} /> not spent
            </span>
          </Button>
        </div>
      </div>
    </section>
  );
}

function Toggle({ on, set, children }: { on: boolean; set: (v: boolean) => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-pressed={on} onClick={() => set(!on)} className={cx("inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-[12.5px]", on ? "border-paper text-paper" : "border-line text-soft hover:text-paper")}>
      {on ? <Check className="size-3.5" aria-hidden /> : <X className="size-3.5 opacity-60" aria-hidden />}
      {children}
    </button>
  );
}

function Placeholder({ take, running, still }: { take: Take; running: boolean; still: string | null }) {
  const scene = take.customScene ? "Your scene" : (sceneById(take.sceneId)?.name ?? "");
  const step = take.steps.find((s) => s.state === "running" || s.state === "queued");
  const checking = take.steps.find((s) => s.kind === "still" && s.state === "done" && s.pick === undefined);
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 py-6 pl-6 pr-14 text-center">
      {still && (
        // eslint-disable-next-line @next/next/no-img-element -- generated still, shown while the video is made
        <img src={still} alt="" className="absolute inset-0 size-full object-cover opacity-50" />
      )}
      <div className="relative">
        {running ? (
          <p className="flex items-center justify-center gap-2 text-[13px] font-semibold uppercase tracking-[0.14em] text-tally-text">
            <Tally live /> {step || checking ? "Rec" : "Queued"}
          </p>
        ) : take.status === "held" ? (
          <p className="flex items-center justify-center gap-1.5 text-[12px] font-semibold uppercase tracking-[0.14em] text-drift">
            <Ban className="size-3.5" aria-hidden /> Held
          </p>
        ) : take.status === "interrupted" ? (
          <p className="text-[12px] uppercase tracking-[0.14em] text-soft">Interrupted</p>
        ) : (
          <p className="text-[12px] uppercase tracking-[0.14em] text-faint">Not shot yet</p>
        )}
        <p className="mt-2 text-lg font-semibold">{take.title}</p>
        <p className="mt-1 text-[13px] text-soft">
          {scene} · {engineById(take.engine).name}
        </p>
        {step && <p className="mt-3 text-[13px] text-paper">{STEP_LABEL[step.kind]}…</p>}
        {!step && checking && running && <p className="mt-3 text-[13px] text-paper">Checking stills…</p>}
      </div>
    </div>
  );
}

function Details({ take, twin, demo, reference }: { take: Take; twin: Twin; demo: boolean; reference: FaceReference | null }) {
  const est = takeEstimate(take, twin, { demo });
  const steps: StepRecord[] = take.steps;
  const r = take.result;
  const slug = `sosie-${take.day.toLowerCase()}-${take.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`;
  const prompts = steps.filter((s) => s.submitted?.prompt);
  const lineFor = (s: StepRecord) => est.lines.find((l) => l.step === s.kind);

  return (
    <div className="space-y-6 lg:col-span-2 xl:col-span-1">
      <Card id="steps" title="Steps and cost">
        <ol className="space-y-2.5 text-[13px]">
          {steps.map((s, i) => (
            <li key={i} className="flex items-start justify-between gap-3">
              <span className="flex min-w-0 items-start gap-2">
                <StepIcon state={s.state} />
                <span className="min-w-0">
                  {/* The cost line's label; the still step says "#2 recommended" at your pick and "#2 kept" once filmed. */}
                  <span className={s.state === "skipped" ? "text-soft line-through decoration-faint" : "text-paper"}>
                    {s.kind === "still" && lineFor(s) ? stillStepLabel(lineFor(s)!.label, take) : (lineFor(s)?.label ?? STEP_LABEL[s.kind])}
                  </span>
                  <span className="block truncate text-[11.5px] text-faint">
                    {s.submitted?.endpoint ?? lineFor(s)?.model}
                    {s.state === "queued" && s.position != null && <> · position {s.position}</>}
                    {s.state === "running" && s.progress != null && <> · {Math.round(s.progress * 100)}%</>}
                    {s.state === "skipped" && take.status === "held" && <> · not paid</>}
                  </span>
                  {s.error && <span className="block text-[12px] text-drift">{s.error}</span>}
                </span>
              </span>
              <Money value={s.state === "skipped" ? 0 : (s.cost ?? lineFor(s)?.usd ?? null)} estimated={s.cost == null} className={s.state === "skipped" ? "text-faint line-through" : "text-soft"} />
            </li>
          ))}
          {steps.length === 0 &&
            est.lines.map((l, i) => (
              <li key={i} className="flex items-start justify-between gap-3">
                <span className="min-w-0 text-soft">
                  {l.label}
                  <span className="block truncate text-[11.5px] text-faint">{l.model}</span>
                </span>
                <Money value={l.usd} className="text-soft" />
              </li>
            ))}
        </ol>
        <p className="mt-3 flex items-baseline justify-between border-t border-line pt-3 text-sm font-medium">
          Total <Money value={est.total} />
        </p>
        <PriceDate prices={PRICES} className="mt-1 block" />
      </Card>

      {r && r.stills.length > 0 && take.status !== "pick" && <Stills urls={r.stills} picked={r.pickedStill} stored={r.stillChecks ?? null} threshold={r.threshold ?? null} reference={reference} />}

      {r && r.video && (
        <Card id="files" title="Files">
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => r.video && void download(r.video.url, `${slug}.mp4`)}>
              <Download className="size-4" aria-hidden /> MP4
            </Button>
            <Button size="sm" onClick={() => saveText([take.caption, "", take.hashtags.join(" ")].join("\n").trim() + "\n", `${slug}-caption.txt`)}>
              <FileText className="size-4" aria-hidden /> Post caption
            </Button>
          </div>
          {r.notes.length > 0 && (
            <ul className="mt-3 space-y-1.5">
              {r.notes.map((n) => (
                <li key={n}>
                  <Note>{n}</Note>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {prompts.length > 0 && (
        <Card id="prompts" title="Prompts sent">
          {prompts.map((s, i) => (
            <details key={i} className="group border-b border-line py-2 last:border-0">
              <summary className="cursor-pointer text-[13px] text-soft hover:text-paper">
                {STEP_LABEL[s.kind]} {s.submitted?.promptSource === "recorded" && <Pill className="ml-1">recorded</Pill>}
              </summary>
              <p className="mt-2 whitespace-pre-wrap text-[12.5px] leading-relaxed text-soft">{s.submitted?.prompt}</p>
            </details>
          ))}
        </Card>
      )}
    </div>
  );
}

function StepIcon({ state }: { state: StepRecord["state"] }) {
  if (state === "done") return <Check className="mt-0.5 size-4 shrink-0 text-match" aria-label="done" />;
  if (state === "running" || state === "queued") return <Tally live className="mt-1.5" />;
  if (state === "failed") return <X className="mt-0.5 size-4 shrink-0 text-drift" aria-label="failed" />;
  if (state === "skipped") return <Ban className="mt-0.5 size-4 shrink-0 text-faint" aria-label="skipped" />;
  return <span role="img" className="mt-1.5 inline-block size-2 shrink-0 rounded-full border border-faint" aria-label={state} />;
}

/**
 * The stills of a take, each with its verdict: filmed, passed, or excluded with the
 * reason (several faces, too far from you). The verdicts are the ones that decided
 * the take, stored with it; older takes are measured again here.
 */
function Stills(props: { urls: string[]; picked: number | null; stored: StillCheck[] | null; threshold: number | null; reference: FaceReference | null }) {
  const { urls, picked, stored, reference } = props;
  const [measured, setMeasured] = useState<StillCheck[] | null>(null);
  const key = urls.join("|");
  useEffect(() => {
    if (stored || !reference) return;
    let off = false;
    void stillChecks(urls, reference.vector).then((s) => !off && setMeasured(s));
    return () => {
      off = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, reference, stored]);
  const checks = stored ?? measured;
  const threshold = props.threshold ?? reference?.threshold.match ?? null;
  const verdicts = checks && threshold != null ? chooseStill(checks, threshold).verdicts : null;
  return (
    <Card id="stills" title="Stills" aside={threshold != null ? <span className="num text-[12px] text-faint" title={LIKENESS_LINE_HELP}>line {threshold.toFixed(2)}</span> : null}>
      <ul className="grid grid-cols-3 gap-2">
        {urls.map((u, i) => {
          const v = verdicts?.[i];
          const out = v && !v.ok;
          return (
            <li key={u} className={cx("overflow-hidden rounded-md border", i === picked ? "border-paper" : "border-line")}>
              <div className="relative">
                {/* eslint-disable-next-line @next/next/no-img-element -- generated stills */}
                <img src={u} alt={`Still ${i + 1}${i === picked ? ", filmed" : out ? ", excluded" : ""}`} className={cx("aspect-[9/16] w-full object-cover", out && "opacity-40 grayscale")} />
                {out && (
                  <span aria-hidden className="absolute inset-0 flex items-center justify-center">
                    <Ban className="size-8 text-paper drop-shadow-[0_1px_3px_rgba(0,0,0,0.8)]" />
                  </span>
                )}
              </div>
              <p className="flex items-center justify-between px-1.5 py-1 text-[11px]">
                <span className={i === picked ? "font-medium text-paper" : out ? "text-soft line-through" : "text-faint"}>{i === picked ? "Filmed" : `#${i + 1}`}</span>
                <span className="num text-soft" title="Likeness to your photos">
                  {checks?.[i]?.similarity != null ? checks[i].similarity!.toFixed(2) : checks ? "—" : "…"}
                </span>
              </p>
              {v && !v.ok && <p className="px-1.5 pb-1.5 text-[11px] leading-snug text-drift">{v.text}</p>}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
