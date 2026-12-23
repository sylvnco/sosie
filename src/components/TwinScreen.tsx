"use client";

import { AlertTriangle, Ban, Check, ImagePlus, Lock, Plus, Sparkles, Star, Upload, X } from "lucide-react";
import { useRef, useState } from "react";
import { LORA_STEPS, PRICES, REFERENCES_PER_GENERATION } from "@/lib/catalog";
import { loraBreakEvenStills, trainingEstimate, usd } from "@/lib/costs";
import { LIKENESS_LINE_HELP, LIKENESS_THRESHOLDS, THRESHOLD_SOURCE } from "@/lib/likeness";
import { SET_RULES, coverFocus, pickReferences, type GatedPhoto, type PhotoMeasure } from "@/lib/photo-gate";
import type { Twin } from "@/lib/twin";
import { TrainingPanel } from "./TrainingPanel";
import { Button, Card, Money, Pill, cx } from "./ui";
import type { FaceReference, useGate } from "./useStudio";
import { VoiceCard } from "./VoiceCard";

type Gate = ReturnType<typeof useGate>;

/** The demo preset as this screen needs it: its name when there is one (null: none), and whether it's on screen. */
type PresetProps = { presetName: string | null; inPreset: boolean; onUsePreset: () => void };

/** `demo`: the full preset, replayed. `inPreset`: a preset twin is on screen (replayed or photos only). `busy`: a batch is running. */
export function TwinScreen(props: { demo: boolean; twin: Twin; setTwin: (t: Twin) => void; gate: Gate; busy: boolean } & PresetProps) {
  const { demo, twin, setTwin, gate } = props;
  return (
    <div className="space-y-6">
      <Intro {...props} />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 space-y-6">
          <Readiness gate={gate} />
          <Photos twin={twin} setTwin={setTwin} gate={gate} />
        </div>
        <div className="min-w-0 space-y-6">
          <Locks twin={twin} setTwin={setTwin} />
          <EngineCard twin={twin} setTwin={setTwin} demo={demo} gate={gate} />
          <VoiceCard twin={twin} setTwin={setTwin} demo={demo} />
          <Profile twin={twin} setTwin={setTwin} />
        </div>
      </div>
    </div>
  );
}

export const H1 = "text-[28px] font-semibold leading-tight tracking-[-0.02em] sm:text-[34px]";

/** The step's title, and the demo preset one click away: it fills the twin in, whatever was there. */
function Intro({ inPreset, presetName, onUsePreset, busy }: PresetProps & { busy: boolean }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h1 className={H1}>
        {inPreset ? (
          <>
            {presetName ?? "Demo twin"} <Pill className="ml-1 align-middle">Fictional · generated</Pill>
          </>
        ) : (
          "Your twin"
        )}
      </h1>
      {presetName && (
        <Button size="sm" onClick={onUsePreset} disabled={busy}>
          <Sparkles className="size-4" aria-hidden /> Use demo preset
        </Button>
      )}
    </div>
  );
}

/** Photo ids stay unique when photos are removed and added again: p01, p02… after the highest. */
export function withPhotos(twin: Twin, files: Iterable<File>): Twin {
  let n = Math.max(0, ...twin.photos.map((p) => Number(/^p(\d+)$/.exec(p.id)?.[1] ?? 0)));
  const added = [...files].filter((f) => f.type.startsWith("image/")).map((f) => ({ id: `p${String(++n).padStart(2, "0")}`, url: URL.createObjectURL(f) }));
  return added.length ? { ...twin, photos: [...twin.photos, ...added] } : twin;
}

/** Whether a variety chip stands for an unmet requirement (waist-up and full body count together). */
function shortOf(counts: Record<"frontal" | "three-quarter" | "profile" | "close-up" | "medium" | "full-body", number>, k: keyof typeof counts): boolean {
  const w = SET_RULES.wanted;
  if (k === "medium" || k === "full-body") return counts.medium + counts["full-body"] < w["medium-or-full"];
  return counts[k] < w[k];
}

function Readiness({ gate }: { gate: Gate }) {
  const r = gate.gated?.readiness;
  const checking = gate.checked < gate.total;
  return (
    <Card
      id="readiness"
      title="Photo check"
      aside={<span className="text-[12.5px] text-faint">In your browser · nothing uploaded</span>}
    >
      {gate.modelError ? (
        <p role="alert" className="text-sm text-drift" title={gate.modelError}>
          The face model couldn&apos;t start: try another browser.
        </p>
      ) : gate.total === 0 ? (
        <p className="text-sm text-soft">No photos yet. Add 8 to 20.</p>
      ) : (
        <div className="grid gap-5 sm:grid-cols-[auto_minmax(0,1fr)]">
          <div className="min-w-44" role="status" aria-live="polite">
            {checking ? (
              <>
                <p className="text-xl font-semibold tracking-tight text-paper">Checking photos…</p>
                <p className="num mt-1 text-sm text-soft">
                  {gate.checked}/{gate.total}
                </p>
              </>
            ) : (
              <>
                <p className={cx("flex items-center gap-2 text-xl font-semibold tracking-tight", r?.ready ? "text-match" : "text-drift")}>
                  {r?.ready ? <Check className="size-5" aria-hidden /> : <AlertTriangle className="size-5" aria-hidden />}
                  {r?.ready ? "Ready to film" : "Not ready yet"}
                </p>
                <p className="mt-1 text-sm text-soft">
                  <span className="num text-paper">{r?.usable ?? 0}</span> usable of <span className="num">{gate.total}</span>
                </p>
              </>
            )}
          </div>
          {r && !checking && (
            <div className="min-w-0 space-y-3">
              <ul className="flex flex-wrap gap-1.5" aria-label="Variety">
                {(["frontal", "three-quarter", "profile", "close-up", "medium", "full-body"] as const).map((k) => (
                  <li key={k}>
                    <Pill tone={shortOf(r.counts, k) ? "drift" : "neutral"}>
                      {k} <span className="num">{r.counts[k]}</span>
                    </Pill>
                  </li>
                ))}
              </ul>
              {r.missing.length > 0 && (
                <ul className="space-y-1 text-sm text-soft">
                  {r.missing.map((m) => (
                    <li key={m} className="flex gap-2">
                      <Plus className="mt-0.5 size-4 shrink-0 text-faint" aria-hidden />
                      {m}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
      {gate.reference && !checking && <TwinLine reference={gate.reference} />}
    </Card>
  );
}

/**
 * How well the twin's own photos agree with each other, and the likeness line that
 * follows from it (see twinThreshold): the number every still and frame is judged by.
 */
function TwinLine({ reference }: { reference: FaceReference }) {
  const t = reference.threshold;
  const lowPhotos = reference.photos.filter((p) => p.loo != null && p.loo < LIKENESS_THRESHOLDS.match);
  return (
    <div className="mt-4 grid gap-3 border-t border-line pt-4 sm:grid-cols-[auto_minmax(0,1fr)] sm:items-baseline">
      <p className="text-sm text-soft" title={`The line is ${THRESHOLD_SOURCE[t.source]}.`}>
        Likeness line <span className="num text-lg font-semibold text-paper">{t.match.toFixed(2)}</span>
      </p>
      <div className="min-w-0 text-sm text-soft">
        {t.range && (
          <p>
            Photos agree <span className="num text-paper">{t.range[0].toFixed(2)}–{t.range[1].toFixed(2)}</span>
          </p>
        )}
        {t.warning && (
          <p role="alert" className="mt-1 text-drift">
            {t.warning}
            {lowPhotos.length > 0 && <> Under {LIKENESS_THRESHOLDS.match.toFixed(2)}: {lowPhotos.map((p) => `#${p.id} (${p.loo!.toFixed(2)})`).join(", ")}.</>}
          </p>
        )}
      </div>
      <p className="text-[12.5px] text-faint sm:col-span-2">{LIKENESS_LINE_HELP} Every generated image and video frame is checked against it.</p>
    </div>
  );
}

const VERDICT = {
  keep: { label: "Kept", chip: "bg-ground/90 text-match", Icon: Check },
  warn: { label: "Check", chip: "bg-ground/90 text-drift", Icon: AlertTriangle },
  // A verdict on the photo, not a likeness colour: its own inverted chip.
  reject: { label: "Rejected", chip: "bg-paper text-ground", Icon: Ban },
};

function Photos({ twin, setTwin, gate }: { twin: Twin; setTwin: (t: Twin) => void; gate: Gate }) {
  const input = useRef<HTMLInputElement>(null);
  const gatedById = new Map((gate.gated?.photos ?? []).map((p) => [p.id, p]));
  const refs = twin.referenceIds;

  const add = (files: FileList | null) => {
    if (files?.length) setTwin(withPhotos(twin, files));
  };
  const remove = (id: string) =>
    setTwin({ ...twin, photos: twin.photos.filter((p) => p.id !== id), referenceIds: twin.referenceIds.filter((r) => r !== id) });
  const toggleRef = (id: string) =>
    setTwin({ ...twin, referenceIds: refs.includes(id) ? refs.filter((r) => r !== id) : [...refs, id].slice(0, REFERENCES_PER_GENERATION) });
  const autoPick = () => gate.gated && setTwin({ ...twin, referenceIds: pickReferences(gate.gated.photos, REFERENCES_PER_GENERATION) });

  return (
    <Card
      id="photos"
      title={
        <>
          Photos <span className="num text-[13px] font-normal text-faint">{twin.photos.length}</span>
        </>
      }
      aside={
        <div className="flex items-center gap-2">
          <Button size="sm" variant="ghost" onClick={autoPick} disabled={!gate.gated} title="Choose the references again: the sharpest, most frontal photos">
            <Star className="size-4" aria-hidden /> Re-pick references
          </Button>
          <Button size="sm" onClick={() => input.current?.click()}>
            <ImagePlus className="size-4" aria-hidden /> Add photos
          </Button>
          <input ref={input} type="file" accept="image/*" multiple hidden aria-label="Add photos" onChange={(e) => add(e.target.files)} />
        </div>
      }
    >
      <p className="mb-4 text-sm text-soft" title="Sent with every generation">
        <Star className="mr-1 inline size-3.5 fill-paper align-[-2px]" aria-hidden />
        References <span className="num">{refs.length}/{REFERENCES_PER_GENERATION}</span>
        <span className="text-faint"> · picked for you once the photos are checked; tap a star to change them</span>
      </p>
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4" aria-label="Photos">
        {twin.photos.map((p) => (
          <PhotoTile
            key={p.id}
            id={p.id}
            url={p.url}
            focus={focusOf(gate.byUrl[p.url]?.analysed?.measure)}
            gated={gatedById.get(p.id)}
            status={gate.byUrl[p.url]?.status ?? "pending"}
            refIndex={refs.indexOf(p.id)}
            refsFull={refs.length >= REFERENCES_PER_GENERATION}
            onToggleRef={() => toggleRef(p.id)}
            onRemove={() => remove(p.id)}
          />
        ))}
        <li>
          <button
            type="button"
            onClick={() => input.current?.click()}
            className="flex aspect-[3/4] w-full flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-line-strong text-sm text-soft hover:border-soft hover:text-paper"
          >
            <Upload className="size-5" aria-hidden />
            Add photos
          </button>
        </li>
      </ul>
    </Card>
  );
}

/** Thumbnails are cropped to 3:4: keep the detected face in them. */
const TILE_ASPECT = 3 / 4;
const focusOf = (m: PhotoMeasure | undefined) => (m ? coverFocus(m, m.faces.length === 1 ? m.faces[0].box : null, TILE_ASPECT) : undefined);

function PhotoTile(props: {
  id: string;
  url: string;
  focus?: string;
  gated?: GatedPhoto;
  status: "pending" | "done" | "failed";
  refIndex: number;
  refsFull: boolean;
  onToggleRef: () => void;
  onRemove: () => void;
}) {
  const { id, url, gated, status, refIndex } = props;
  const v = gated ? VERDICT[gated.verdict] : null;
  const isRef = refIndex >= 0;
  return (
    <li className="overflow-hidden rounded-lg border border-line bg-sunk">
      <div className="relative aspect-[3/4]">
        {/* eslint-disable-next-line @next/next/no-img-element -- local blobs and demo files, already sized */}
        <img src={url} alt={`Photo ${id}`} style={{ objectPosition: props.focus }} className={cx("size-full object-cover", gated?.verdict === "reject" && "opacity-45 grayscale")} loading="lazy" />
        <div className="absolute inset-x-2 top-2 flex items-start justify-between gap-2">
          {v ? (
            <span className={cx("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] font-medium", v.chip)}>
              <v.Icon className="size-3.5" aria-hidden />
              {v.label}
            </span>
          ) : (
            <span className="rounded-full bg-ground/90 px-2 py-0.5 text-[11.5px] text-soft">{status === "failed" ? "Couldn't open" : "Checking…"}</span>
          )}
          <button
            type="button"
            onClick={props.onToggleRef}
            disabled={!isRef && (props.refsFull || gated?.verdict === "reject")}
            aria-pressed={isRef}
            aria-label={isRef ? `Reference ${refIndex + 1}: photo ${id}. Remove from references` : `Use photo ${id} as a reference`}
            className={cx(
              "inline-flex h-7 items-center gap-1 rounded-full px-2 text-[11.5px] font-medium disabled:opacity-40",
              isRef ? "bg-paper text-ground" : "bg-ground/90 text-soft hover:text-paper",
            )}
          >
            <Star className={cx("size-3.5", isRef && "fill-ground")} aria-hidden />
            {isRef && <span className="num">{refIndex + 1}</span>}
          </button>
        </div>
      </div>
      <div className="space-y-1 p-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="num text-[12.5px] text-paper">#{id}</span>
          <button type="button" onClick={props.onRemove} aria-label={`Remove photo ${id}`} className="rounded p-0.5 text-faint hover:text-paper">
            <X className="size-3.5" aria-hidden />
          </button>
        </div>
        {gated && (
          <p className="text-[12px] text-faint">
            {[gated.pose, gated.framing].filter(Boolean).join(" · ") || "—"}
            {gated.sharpness != null && (
              <span className="num" title="Face sharpness (Laplacian variance)">
                {" "}
                · sharp {Math.round(gated.sharpness)}
              </span>
            )}
          </p>
        )}
        {gated?.reasons.slice(0, 2).map((r) => (
          <p key={r.code} className={cx("flex gap-1 text-[12px] leading-snug", r.level === "reject" ? "text-paper" : "text-drift")}>
            {r.level === "reject" && <Ban className="mt-px size-3.5 shrink-0" aria-hidden />}
            {r.message}
          </p>
        ))}
      </div>
    </li>
  );
}

function Locks({ twin, setTwin }: { twin: Twin; setTwin: (t: Twin) => void }) {
  const [draft, setDraft] = useState("");
  const add = () => {
    const v = draft.trim();
    if (!v || twin.locks.includes(v) || twin.locks.length >= 6) return;
    setTwin({ ...twin, locks: [...twin.locks, v] });
    setDraft("");
  };
  return (
    <Card id="locks" title="Identity locks">
      <p className="text-sm text-soft">Traits kept in every prompt.</p>
      <ul className="mt-3 flex flex-wrap gap-2" aria-label="Identity locks">
        {twin.locks.map((l) => (
          <li key={l} className="inline-flex items-center gap-1.5 rounded-full border border-line-strong bg-raised py-1 pl-3 pr-1.5 text-sm">
            <Lock className="size-3.5 text-faint" aria-hidden />
            {l}
            <button type="button" onClick={() => setTwin({ ...twin, locks: twin.locks.filter((x) => x !== l) })} aria-label={`Remove lock “${l}”`} className="rounded-full p-0.5 text-faint hover:text-paper">
              <X className="size-3.5" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
      <form
        className="mt-3 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <label className="sr-only" htmlFor="lock-input">
          New identity lock
        </label>
        <input
          id="lock-input"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          maxLength={60}
          placeholder="e.g. glasses with thin black frames"
          className="h-9 min-w-0 flex-1 rounded-lg border border-line-strong bg-sunk px-3 text-sm placeholder:text-faint"
        />
        <Button size="sm" type="submit" disabled={!draft.trim() || twin.locks.length >= 6}>
          Add
        </Button>
      </form>
    </Card>
  );
}

function EngineCard({ twin, setTwin, demo, gate }: { twin: Twin; setTwin: (t: Twin) => void; demo: boolean; gate: Gate }) {
  const prices = PRICES;
  const training = trainingEstimate(LORA_STEPS, prices);
  const options = [
    {
      id: "references" as const,
      name: "Reference photos",
      cost: <>$0 upfront</>,
      body: `Your ${REFERENCES_PER_GENERATION} references go with every generation.`,
    },
    {
      id: "lora" as const,
      name: "Trained model (LoRA)",
      cost: (
        <>
          <Money value={training.total} /> once, ~7 min
        </>
      ),
      body: `Stills at ${usd(prices.stillLoraPerMegapixel * prices.stillLoraMegapixels)} instead of ${usd(prices.stillRefsPerImage)}; pays off after ~${loraBreakEvenStills(LORA_STEPS, prices)}.`,
    },
  ];
  return (
    <Card id="engine" title="Identity engine">
      <fieldset className="min-w-0">
        <legend className="sr-only">How Sosie keeps your face</legend>
        <div className="space-y-2">
          {options.map((o) => (
            <label
              key={o.id}
              className={cx(
                "block cursor-pointer rounded-lg border p-3 transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-paper",
                twin.engine === o.id ? "border-paper bg-raised" : "border-line hover:border-line-strong",
              )}
            >
              <span className="flex items-baseline justify-between gap-3">
                <span className="flex items-center gap-2 font-medium">
                  <input type="radio" name="engine" value={o.id} checked={twin.engine === o.id} onChange={() => setTwin({ ...twin, engine: o.id })} className="accent-paper" />
                  {o.name}
                </span>
                <span className="text-[12.5px] text-soft">{o.cost}</span>
              </span>
              <span className="mt-1 block text-[13px] leading-relaxed text-soft">{o.body}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <TrainingPanel twin={twin} setTwin={setTwin} demo={demo} usableIds={(gate.gated?.photos ?? []).filter((p) => p.verdict !== "reject").map((p) => p.id)} />
    </Card>
  );
}

function Profile({ twin, setTwin }: { twin: Twin; setTwin: (t: Twin) => void }) {
  return (
    <Card id="profile" title="Profile">
      <div className="grid grid-cols-2 gap-3">
        <label className="block text-[13px] text-soft">
          Subject
          <select
            value={twin.subject}
            onChange={(e) => setTwin({ ...twin, subject: e.target.value as Twin["subject"] })}
            className="mt-1 h-9 w-full rounded-lg border border-line-strong bg-sunk px-2 text-sm text-paper"
          >
            <option value="man">Man</option>
            <option value="woman">Woman</option>
          </select>
        </label>
        <label className="block text-[13px] text-soft">
          Language
          <select
            value={twin.language}
            onChange={(e) => setTwin({ ...twin, language: e.target.value as Twin["language"] })}
            className="mt-1 h-9 w-full rounded-lg border border-line-strong bg-sunk px-2 text-sm text-paper"
          >
            <option value="fr">French</option>
            <option value="en">English</option>
          </select>
        </label>
      </div>
      <p className="mt-3 text-[12.5px] text-soft">Stored in this browser only.</p>
    </Card>
  );
}
