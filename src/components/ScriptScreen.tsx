"use client";

import { Plus, Sparkles, Trash2, Undo2 } from "lucide-react";
import { useMemo, useState } from "react";
import { ENGINES, MODEL_LIMITS, PRICES, SCENES, engineById, type EngineId } from "@/lib/catalog";
import { ApiFailure, api } from "@/lib/client";
import type { PresetRun } from "@/lib/demo";
import { demoRepair, demoReplayCheck, recordedScenes, type Repair } from "@/lib/demo-check";
import { checkDuration, clipSecondsFor, estimateSpeech, extractCues } from "@/lib/duration";
import type { TwinContext } from "@/lib/pipeline";
import { joinScript } from "@/lib/prompts";
import { committedBefore } from "@/lib/ledger";
import { batchPlan, capNote, isStale, newTake, pendingParts, takeEstimate, type Take } from "@/lib/takes";
import { twinContext, type Twin } from "@/lib/twin";
import { DurationMeter } from "./DurationMeter";
import { KeyLine, useKey } from "./KeyContext";
import { usePreset } from "./PresetContext";
import { Button, Card, CostLines, Money, Note, Pill, PriceDate, Tally, cx } from "./ui";
import type { FaceReference, useBatch } from "./useStudio";
import { WeekLedger } from "./WeekLedger";

type Batch = ReturnType<typeof useBatch>;

/** Matching a demo take against the recording only looks at paths: any origin will do. */
const CHECK_ORIGIN = "https://demo.invalid";

export type Blocker = { reason: string; repair: Repair; /** No fal.ai key: the way out is the key dialog. */ key?: true };

/**
 * Why a take can't be shot as it stands, if it can't: the preset has no recording of it,
 * there's no fal.ai key to pay with (`canPay`, see KeyContext), or stills can't be checked yet.
 */
export function shootBlocker(take: Take, ctx: TwinContext, run: PresetRun | null, reference: FaceReference | null, autoFilm = false, canPay = true): Blocker | null {
  if (run) {
    const check = demoReplayCheck(run, take, ctx, { autoFilm });
    return check.ok ? null : { reason: `Not in the preset: ${check.reason}`, repair: demoRepair(run, take, ctx, { autoFilm }) };
  }
  if (hasBlockingIssue(take, ctx.language)) return { reason: "The script is too long for this engine: shorten it (Script).", repair: null };
  if (!canPay) return { reason: "Add your fal.ai key to shoot", repair: null, key: true };
  if (take.engine !== "one-take" && !reference) return { reason: "Waiting for the photo check (Twin).", repair: null };
  return null;
}

export function ScriptScreen(props: {
  demo: boolean;
  twin: Twin;
  takes: Take[];
  setTakes: (fn: (prev: Take[]) => Take[]) => void;
  selectedId: string | null;
  onSelect: (id: string) => void;
  batch: Batch;
  reference: FaceReference | null;
  /** Opens a take on Shoot (a pick waiting for you, a take edited since shot). */
  onOpenInShoot: (id: string) => void;
}) {
  const { demo, twin, takes, setTakes, selectedId, onSelect, batch, reference, onOpenInShoot } = props;
  const run = usePreset();
  const selected = takes.find((t) => t.id === selectedId) ?? null;
  const ctx = useMemo(() => twinContext(twin, demo, CHECK_ORIGIN), [twin, demo]);
  // What Shoot will start: takes not shot yet, in order, cut where the week's spend plus
  // theirs would cross the cap. Nothing is shot from this screen: it only says so.
  const plan = batchPlan(takes, (t) => takeEstimate(t, twin, { demo }).total, batch.cap, {
    committed: committedBefore(batch.ledger, new Set()),
    isStale: (t) => isStale(t, twin),
  });
  const pending = pendingParts(plan);
  const overCap = new Set(plan.over.map((t) => t.id));
  const update = (id: string, patch: Partial<Take>) => setTakes((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)));

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[340px_minmax(0,1fr)]">
      <Card
        id="batch"
        title="This week"
        aside={
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              const t = newTake(takes, twin.engine);
              setTakes((prev) => [...prev, t]);
              onSelect(t.id);
            }}
            disabled={batch.running}
          >
            <Plus className="size-4" aria-hidden /> Add take
          </Button>
        }
        className="min-w-0 self-start lg:sticky lg:top-20"
      >
        <ol className="space-y-2" aria-label="Takes">
          {takes.map((t, i) => {
            const est = takeEstimate(t, twin, { demo });
            const speech = estimateSpeech(t.script, twin.language);
            return (
              <li key={t.id} className="flex items-stretch gap-1">
                <button
                  type="button"
                  onClick={() => onSelect(t.id)}
                  aria-current={t.id === selectedId ? "true" : undefined}
                  className={cx(
                    "min-w-0 flex-1 rounded-lg border p-3 text-left transition-colors",
                    t.id === selectedId ? "border-paper bg-raised" : "border-line hover:border-line-strong",
                  )}
                >
                  <span className={cx("flex items-baseline justify-between gap-2", overCap.has(t.id) && "opacity-55")}>
                    <span className="min-w-0 truncate font-medium">
                      <span className="num mr-2 text-[12px] text-faint">{t.day}</span>
                      {t.title}
                    </span>
                    <Money value={est.total} className={cx("text-[13px] text-soft", overCap.has(t.id) && "line-through")} />
                  </span>
                  <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-faint">
                    <span>{engineById(t.engine).name}</span>
                    <span aria-hidden>·</span>
                    <span className="num">{t.engine === "studio" || t.engine === "broll" ? (speech.words ? `${speech.min.toFixed(0)}–${speech.max.toFixed(0)} s` : `${t.seconds} s`) : `${t.seconds} s`}</span>
                    {t.status !== "draft" && <StatusPill take={t} stale={isStale(t, twin)} />}
                    {overCap.has(t.id) && <span className="text-drift">{capNote(plan, t.id)}</span>}
                  </span>
                  <span className="sr-only">Take {i + 1}</span>
                </button>
                <button
                  type="button"
                  onClick={() => batch.remove(t)}
                  disabled={batch.running}
                  aria-label={`Remove ${t.title}`}
                  title="Remove"
                  className="shrink-0 rounded-lg px-2 text-faint transition-colors hover:bg-raised hover:text-paper disabled:pointer-events-none disabled:opacity-40"
                >
                  <Trash2 className="size-4" aria-hidden />
                </button>
              </li>
            );
          })}
        </ol>
        {takes.length === 0 && <p className="text-sm text-soft">No takes yet.</p>}
        <div className="mt-4 border-t border-line pt-4">
          <WeekLedger ledger={batch.ledger} takes={takes} estimate={batch.estimate} demo={demo} onNewWeek={demo ? undefined : batch.newWeek} running={batch.running} />
          {pending.length > 0 && (
            <p className="mt-3 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[13px]" aria-label="Waiting for you">
              {pending.map((p, i) => (
                <span key={p.kind} className="flex items-center gap-1.5">
                  {i > 0 && (
                    <span aria-hidden className="text-faint">
                      ·
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => onOpenInShoot((p.kind === "pick" ? plan.awaitingPick : plan.stale)[0].id)}
                    className={cx("rounded underline underline-offset-2 hover:text-paper", p.kind === "pick" ? "text-paper" : "text-drift")}
                  >
                    {p.text}
                  </button>
                </span>
              ))}
            </p>
          )}
          <SpendCap batch={batch} />
          <label
            className="mt-2 flex items-start gap-2 text-[13px] text-soft"
            title={batch.autoFilm ? "Stops only if no still is you." : "Stills-first takes stop at your pick, before the video is paid."}
          >
            <input type="checkbox" checked={batch.autoFilm} onChange={(e) => batch.setAutoFilm(e.target.checked)} disabled={batch.running} className="mt-0.5 accent-paper" />
            <span>Auto-film when the check passes</span>
          </label>
        </div>
      </Card>

      {selected ? (
        <TakeEditor
          key={selected.id}
          demo={demo}
          twin={twin}
          ctx={ctx}
          autoFilm={batch.autoFilm}
          blocker={run ? shootBlocker(selected, ctx, run, reference, batch.autoFilm) : null}
          take={selected}
          update={(p) => update(selected.id, p)}
          remove={() => batch.remove(selected)}
          running={batch.running}
        />
      ) : (
        <Card>
          <p className="text-soft">Select a take, or add one.</p>
        </Card>
      )}
    </div>
  );
}

/** "Don't go over $X" this week: a batch stops before a take that would take the week's spend over it. */
function SpendCap({ batch }: { batch: Batch }) {
  // The cap is stored with the takes; the field shows it unless you're typing.
  const [typing, setTyping] = useState<string | null>(null);
  const draft = typing ?? (batch.cap != null ? String(batch.cap) : "");
  const setDraft = setTyping;
  return (
    <label className="mt-3 flex items-center justify-between gap-3 text-[13px] text-soft">
      <span>Weekly cap</span>
      <span className="flex items-center gap-1.5">
        <span className="num text-faint" aria-hidden>
          $
        </span>
        <input
          type="number"
          inputMode="decimal"
          min={0}
          step={0.5}
          value={draft}
          placeholder="no cap"
          aria-label="Spend cap for the week, in dollars"
          onChange={(e) => {
            setDraft(e.target.value);
            const n = Number(e.target.value);
            batch.setCap(e.target.value.trim() === "" || !Number.isFinite(n) || n <= 0 ? null : n);
          }}
          onBlur={() => setTyping(null)}
          disabled={batch.running}
          className="num h-8 w-24 rounded-lg border border-line-strong bg-sunk px-2 text-right text-sm text-paper placeholder:text-faint"
        />
      </span>
    </label>
  );
}

/** What blocks a take, and the one click that fixes it when there is one. */
export function BlockerNote({ blocker, onRepair }: { blocker: Blocker; onRepair: (patch: Partial<Take>) => void }) {
  if (blocker.key) return <KeyLine />;
  return (
    <div role="status" className="rounded-lg border border-drift/40 bg-sunk p-3 text-[13px]">
      <p className="text-drift">{blocker.reason}</p>
      {blocker.repair && (
        <Button size="sm" className="mt-2" onClick={() => onRepair(blocker.repair!.patch)}>
          <Undo2 className="size-4" aria-hidden /> {blocker.repair.label}
        </Button>
      )}
    </div>
  );
}

export function StatusPill({ take, stale = false }: { take: Take; stale?: boolean }) {
  if (stale) return <Pill tone="drift">Edited since shot</Pill>;
  switch (take.status) {
    case "queued":
      return <Pill>Queued</Pill>;
    case "held":
      return <Pill tone="drift">Held</Pill>;
    case "pick":
      return <Pill className="border-paper text-paper">Your pick</Pill>;
    case "interrupted":
      return <Pill>Interrupted</Pill>;
    case "shooting":
      return (
        <Pill tone="tally">
          <Tally live className="size-1.5" /> Shooting
        </Pill>
      );
    case "done":
      return <Pill tone="match">Shot</Pill>;
    case "failed":
      return <Pill tone="drift">Failed</Pill>;
    case "cancelled":
      return <Pill>Cancelled</Pill>;
    default:
      return null;
  }
}

function hasBlockingIssue(t: Take, language: Twin["language"]) {
  return checkDuration(estimateSpeech(t.script, language), t.engine, language).some((i) => i.level === "error");
}

function TakeEditor(props: {
  demo: boolean;
  twin: Twin;
  ctx: TwinContext;
  autoFilm: boolean;
  blocker: Blocker | null;
  take: Take;
  update: (p: Partial<Take>) => void;
  remove: () => void;
  running: boolean;
}) {
  const { demo, twin, ctx, blocker, take, update } = props;
  const run = usePreset();
  const speech = estimateSpeech(take.script, twin.language);
  const issues = checkDuration(speech, take.engine, twin.language);
  const est = takeEstimate(take, twin, { demo });
  const engine = engineById(take.engine);
  const cues = extractCues(take.script);
  const muse = take.engine === "one-take" || take.engine === "one-take-still";
  const [writerOpen, setWriterOpen] = useState(false);
  // Preset: the scenes it recorded for this take as it stands; the others say so.
  const recorded = useMemo(() => (run ? new Set(recordedScenes(run, take, ctx, { autoFilm: props.autoFilm })) : null), [run, take, ctx, props.autoFilm]);
  const stale = isStale(take, twin);


  return (
    <div className="min-w-0 space-y-6">
      <Card id="take" title="Take" aside={<span className="num text-[12.5px] text-faint">{take.day}</span>}>
        <div>
          <label className="block text-[13px] text-soft">
            Title
            <input value={take.title} onChange={(e) => update({ title: e.target.value })} maxLength={60} className="mt-1 h-10 w-full rounded-lg border border-line-strong bg-sunk px-3 text-[15px] text-paper" />
          </label>
        </div>

        <fieldset className="mt-5">
          <legend className="text-[13px] text-soft">Engine</legend>
          <div className="mt-1 grid gap-2 sm:grid-cols-2">
            {ENGINES.map((e) => {
              const c = takeEstimate({ ...take, engine: e.id, identity: e.id === "one-take" ? "references" : take.identity }, twin, { demo });
              return (
                <label
                  key={e.id}
                  className={cx(
                    "cursor-pointer rounded-lg border p-3 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-paper",
                    take.engine === e.id ? "border-paper bg-raised" : "border-line hover:border-line-strong",
                  )}
                >
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="flex items-baseline gap-2 font-medium">
                      <input type="radio" name={`engine-${take.id}`} checked={take.engine === e.id} onChange={() => setEngine(e.id)} className="shrink-0 translate-y-px accent-paper" />
                      {e.name}
                    </span>
                    <Money value={c.total} className="shrink-0 text-[12.5px] text-soft" />
                  </span>
                  <span className="mt-1 block text-[12.5px] leading-relaxed text-soft">{e.summary}</span>
                  <span className="mt-2 block text-[12px] leading-relaxed text-faint">
                    {e.models.map((m, i) => (
                      <span key={m} className="block">
                        <span className="num">{i + 1}.</span> {m}
                      </span>
                    ))}
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>

        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          <label className="block text-[13px] text-soft">
            Scene
            <select value={take.customScene ? "custom" : take.sceneId} onChange={(e) => (e.target.value === "custom" ? update({ customScene: take.customScene || " " }) : update({ sceneId: e.target.value, customScene: undefined }))} className="mt-1 h-10 w-full rounded-lg border border-line-strong bg-sunk px-2 text-sm text-paper">
              {SCENES.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                  {recorded && !recorded.has(s.id) ? " (not in the preset)" : ""}
                </option>
              ))}
              <option value="custom">Describe my own…{demo ? " (not in the preset)" : ""}</option>
            </select>
          </label>
          {(take.engine !== "studio" || take.identity === "lora") && take.engine !== "one-take" && (
            <label className="block text-[13px] text-soft">
              Still from
              <select value={take.identity} onChange={(e) => update({ identity: e.target.value as Take["identity"] })} className="mt-1 h-10 w-full rounded-lg border border-line-strong bg-sunk px-2 text-sm text-paper">
                <option value="references">Reference photos (Nano Banana 3)</option>
                <option value="lora" disabled={!twin.lora}>
                  Trained model (FLUX LoRA){twin.lora ? "" : " · not trained"}
                </option>
              </select>
            </label>
          )}
          {muse && (
            <label className="block text-[13px] text-soft">
              Clip length
              <span className="mt-1 flex items-center gap-2">
                <input
                  type="number"
                  min={MODEL_LIMITS.museMinSeconds}
                  max={MODEL_LIMITS.museMaxSeconds}
                  value={take.seconds}
                  onChange={(e) => update({ seconds: Math.min(MODEL_LIMITS.museMaxSeconds, Math.max(MODEL_LIMITS.museMinSeconds, Number(e.target.value) || MODEL_LIMITS.museMinSeconds)) })}
                  className="num h-10 w-20 rounded-lg border border-line-strong bg-sunk px-2 text-sm text-paper"
                />
                <span className="text-faint">s</span>
                {speech.words > 0 && (
                  <button type="button" className="text-[12.5px] text-soft underline underline-offset-2 hover:text-paper" onClick={() => update({ seconds: clipSecondsFor(speech, { min: MODEL_LIMITS.museMinSeconds, max: MODEL_LIMITS.museMaxSeconds }) })}>
                    Fit to script
                  </button>
                )}
              </span>
            </label>
          )}
        </div>
        {take.customScene !== undefined && (
          <label className="mt-3 block text-[13px] text-soft">
            Your scene
            <textarea value={take.customScene.trimStart()} onChange={(e) => update({ customScene: e.target.value })} rows={3} maxLength={800} placeholder="Place, outfit, light, camera." className="mt-1 w-full rounded-lg border border-line-strong bg-sunk p-3 text-sm text-paper placeholder:text-faint" />
          </label>
        )}
        {take.engine === "broll" && (
          <label className="mt-3 block text-[13px] text-soft">
            Motion
            <textarea value={take.motion ?? ""} onChange={(e) => update({ motion: e.target.value })} rows={2} maxLength={600} placeholder="What moves: a sip, a glance." className="mt-1 w-full rounded-lg border border-line-strong bg-sunk p-3 text-sm text-paper placeholder:text-faint" />
          </label>
        )}
        {blocker && (
          <div className="mt-4">
            <BlockerNote blocker={blocker} onRepair={update} />
          </div>
        )}
      </Card>

      {engine.speaks && (
        <Card
          id="script"
          title="What you say"
          aside={
            <Button size="sm" variant="ghost" aria-expanded={writerOpen} aria-controls={`writer-${take.id}`} onClick={() => setWriterOpen((o) => !o)}>
              <Sparkles className="size-4" aria-hidden /> Write it for me
            </Button>
          }
        >
          {writerOpen && <WriteForMe demo={demo} twin={twin} take={take} update={update} onClose={() => setWriterOpen(false)} />}
          <label className="block">
            <span className="sr-only">Script</span>
            <textarea
              value={take.script}
              onChange={(e) => update({ script: e.target.value })}
              rows={6}
              maxLength={2000}
              placeholder="Hook, one idea, call to action. [gesture] in brackets."
              className="w-full rounded-lg border border-line-strong bg-sunk p-3 text-base leading-relaxed text-paper placeholder:text-faint"
            />
          </label>
          {cues.length > 0 && (
            <p className="mt-2 flex flex-wrap items-center gap-1.5 text-[12.5px] text-soft">
              Gestures:
              {cues.map((c, i) => (
                <Pill key={i}>{c}</Pill>
              ))}
            </p>
          )}
          <DurationMeter speech={speech} engine={take.engine} clipSeconds={muse ? take.seconds : null} />
          {issues.length > 0 && (
            <ul className="mt-3 space-y-1.5 text-[13px]">
              {issues.map((i) => (
                <li key={i.message} className={cx(i.level === "error" ? "text-tally-text" : "text-drift")}>
                  {i.level === "error" ? "Blocks the take · " : ""}
                  {i.message}
                </li>
              ))}
            </ul>
          )}
          {demo && take.captionSource === "demo" && <Note className="mt-3">The preset&apos;s script: edit it and it can&apos;t be replayed.</Note>}
        </Card>
      )}

      <Card id="post" title="Post">
        <label className="block text-[13px] text-soft">
          Caption
          <textarea value={take.caption} onChange={(e) => update({ caption: e.target.value, captionSource: "you" })} rows={2} maxLength={2200} className="mt-1 w-full rounded-lg border border-line-strong bg-sunk p-3 text-sm text-paper" />
        </label>
        <label className="mt-3 block text-[13px] text-soft">
          Hashtags
          <input
            value={take.hashtags.join(" ")}
            onChange={(e) => update({ hashtags: e.target.value.split(/\s+/).filter(Boolean), captionSource: "you" })}
            className="mt-1 h-10 w-full rounded-lg border border-line-strong bg-sunk px-3 text-sm text-paper"
          />
        </label>
        {take.captionSource === "llm" && <Note className="mt-2">Suggested: read it before posting.</Note>}
      </Card>

      <Card id="cost" title="Cost">
        <CostLines lines={est.lines} total={est.total} />
        <PriceDate prices={PRICES} className="mt-2 block" />
        {stale && (
          <p role="status" className="mt-3 rounded-lg border border-drift/40 bg-sunk p-3 text-[13px] text-drift">
            Edited since shot: reshoot it on Shoot to update the video.
          </p>
        )}
        <div className="mt-4">
          <Button variant="ghost" size="sm" onClick={props.remove} disabled={props.running}>
            <Trash2 className="size-4" aria-hidden /> Remove take
          </Button>
        </div>
      </Card>
    </div>
  );

  function setEngine(id: EngineId) {
    const patch: Partial<Take> = { engine: id };
    if (id === "one-take") patch.identity = "references";
    if ((id === "one-take" || id === "one-take-still") && speech.words > 0) patch.seconds = clipSecondsFor(speech, { min: MODEL_LIMITS.museMinSeconds, max: MODEL_LIMITS.museMaxSeconds });
    if (id === "broll") patch.seconds = 5;
    update(patch);
  }
}

/**
 * The script writer, opened inline above the script it would replace (not over it), so
 * the words stay in view while you decide.
 */
function WriteForMe({ demo, twin, take, update, onClose }: { demo: boolean; twin: Twin; take: Take; update: (p: Partial<Take>) => void; onClose: () => void }) {
  const [topic, setTopic] = useState("");
  const [state, setState] = useState<{ busy: boolean; error?: string }>({ busy: false });
  const target = Math.round(take.engine === "studio" ? 20 : take.seconds);
  // The writer is a paid call (an LLM on fal.ai): the same rule as shooting.
  const { canPay } = useKey();
  const keyMissing = !demo && !canPay;

  const write = async () => {
    setState({ busy: true });
    try {
      const { draft } = await api.script({ topic, language: twin.language, seconds: target });
      update({ script: joinScript(draft), caption: draft.caption, hashtags: draft.hashtags, captionSource: "llm" });
      setState({ busy: false });
      onClose();
    } catch (e) {
      setState({ busy: false, error: e instanceof ApiFailure ? e.message : (e as Error).message });
    }
  };

  return (
    <div id={`writer-${take.id}`} className="mb-4 rounded-lg border border-line-strong bg-raised p-4">
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
        <label className="block text-[13px] text-soft">
          Topic
          <input
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            maxLength={600}
            placeholder="What you want to talk about"
            className="mt-1 h-10 w-full rounded-lg border border-line-strong bg-sunk px-3 text-sm text-paper placeholder:text-faint"
          />
        </label>
        <div className="flex gap-2">
          <Button size="sm" variant="ghost" onClick={onClose}>
            Close
          </Button>
          <Button size="sm" onClick={write} disabled={demo || keyMissing || state.busy || topic.trim().length < 3}>
            {state.busy && <Tally live />}
            {state.busy ? "Writing…" : "Write"}
          </Button>
        </div>
      </div>
      {keyMissing ? (
        <KeyLine verb="write it" className="mt-2" />
      ) : (
        <p className="mt-2 text-[12.5px] text-soft">
          {demo ? "Not in the preset." : `About ${target} s in ${twin.language === "fr" ? "French" : "English"}. Replaces the script and caption.`}
        </p>
      )}
      {state.error && (
        <p role="alert" className="mt-2 text-[13px] text-drift">
          {state.error}
        </p>
      )}
    </div>
  );
}
