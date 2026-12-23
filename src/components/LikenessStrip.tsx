"use client";

import { ScanSearch } from "lucide-react";
import { useState } from "react";
import { LIKENESS_LINE_HELP, LIKENESS_THRESHOLDS, formatSpan, type FrameVerdict, type Span } from "@/lib/likeness";
import { Pill, cx } from "./ui";
import type { CheckedFrame, FaceReference, Likeness } from "./useStudio";


const VERDICT_STYLE: Record<FrameVerdict, { label: string; className: string; tone: "match" | "drift" | "none" | "several" }> = {
  match: { label: "Your face", className: "bg-match", tone: "match" },
  drift: { label: "Not clearly you", className: "bg-drift", tone: "drift" },
  none: { label: "No face", className: "hatch text-none", tone: "none" },
  several: { label: "Several faces", className: "bg-several", tone: "several" },
};

const spanKey = (s: Span) => `${s.from}-${s.to}-${s.verdict}`;

/**
 * The likeness check on the video's timeline: one segment per sampled frame, coloured
 * by verdict (and hatched for "no face", so colour isn't the only cue), with the
 * playhead. Clicking the strip seeks; a flagged span opens the frames behind it, each
 * face next to the closest of your photos, with its score.
 */
export function LikenessStrip({ likeness, time, duration, onSeek, reference }: { likeness: Likeness | undefined; time: number; duration: number; onSeek: (t: number) => void; reference: FaceReference | null }) {
  const [open, setOpen] = useState<string | null>(null);
  if (!likeness) return null;
  if (likeness.status === "failed") {
    return (
      <p role="alert" className="text-[13px] text-drift">
        Likeness not checked: {likeness.error}
      </p>
    );
  }
  const d = likeness.duration ?? duration;
  const step = likeness.frames.length > 1 ? likeness.frames[1].t - likeness.frames[0].t : 0.5;
  const s = likeness.summary;
  const line = likeness.threshold;
  const openSpan = s?.spans.find((sp) => spanKey(sp) === open) ?? null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold">Likeness</h3>
        {likeness.status === "running" ? (
          <span className="num text-[12.5px] text-soft" role="status">
            checking frames {likeness.done}/{likeness.total || "…"}
          </span>
        ) : (
          s && (
            <span className="text-[12.5px] text-soft">
              median <span className="num text-paper">{s.median?.toFixed(2) ?? "—"}</span> ·{" "}
              <span title={LIKENESS_LINE_HELP}>
                {line === LIKENESS_THRESHOLDS.match ? "line" : "your line"} <span className="num">{line.toFixed(2)}</span>
              </span>
            </span>
          )
        )}
      </div>
      <div
        className="relative h-7 cursor-pointer overflow-hidden rounded-md bg-raised"
        role="img"
        aria-label={s ? s.sentence : "Checking the likeness of each frame…"}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          onSeek(((e.clientX - r.left) / r.width) * d);
        }}
      >
        {likeness.frames.map((f) => (
          <div
            key={f.t}
            title={`${f.t.toFixed(1)} s · ${VERDICT_STYLE[f.verdict].label}${f.similarity != null ? ` · ${f.similarity.toFixed(2)}` : ""}`}
            className={cx("absolute inset-y-0 border-r border-ground/70", VERDICT_STYLE[f.verdict].className)}
            style={{ left: `${(f.t / d) * 100}%`, width: `${(Math.min(step, d - f.t) / d) * 100 || 1}%` }}
          />
        ))}
        <div aria-hidden className="absolute inset-y-0 w-0.5 bg-paper shadow-[0_0_0_1px_rgba(0,0,0,0.6)]" style={{ left: `${Math.min(100, (time / d) * 100)}%` }} />
      </div>
      <div className="num flex justify-between text-[11px] text-faint" aria-hidden>
        <span>0.0 s</span>
        <span>{(d / 2).toFixed(1)} s</span>
        <span>{d.toFixed(1)} s</span>
      </div>
      {s && (
        <>
          <p className={cx("text-sm", s.verdict === "holds" ? "text-match" : s.verdict === "drifts" ? "text-drift" : "text-several")}>{s.sentence}</p>
          {s.spans.length > 0 && (
            <ul className="flex flex-wrap gap-1.5" aria-label="Flagged moments">
              {s.spans.map((sp) => (
                <li key={spanKey(sp)}>
                  <button
                    type="button"
                    aria-expanded={open === spanKey(sp)}
                    aria-controls="drift-inspector"
                    onClick={() => {
                      onSeek(sp.from);
                      setOpen((o) => (o === spanKey(sp) ? null : spanKey(sp)));
                    }}
                    className="rounded-full focus-visible:outline-2"
                  >
                    <Pill tone={VERDICT_STYLE[sp.verdict].tone}>
                      <ScanSearch className="size-3.5" aria-hidden /> {formatSpan(sp)}
                    </Pill>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {openSpan && <Inspector id="drift-inspector" frames={likeness.frames.filter((f) => f.t >= openSpan.from - 1e-6 && f.t <= openSpan.to + 1e-6)} line={line} reference={reference} onSeek={onSeek} />}
          <ul className="flex flex-wrap gap-x-3 gap-y-1 text-[11.5px] text-faint" aria-label="Legend">
            {(Object.keys(VERDICT_STYLE) as FrameVerdict[]).map((v) => (
              <li key={v} className="flex items-center gap-1.5">
                <span aria-hidden className={cx("inline-block h-3 w-3 rounded-sm", VERDICT_STYLE[v].className)} />
                {VERDICT_STYLE[v].label} <span className="num">{s.counts[v]}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/** The flagged frames, face by face, next to the closest reference photo: why the strip turned that colour. */
function Inspector({ id, frames, line, reference, onSeek }: { id: string; frames: CheckedFrame[]; line: number; reference: FaceReference | null; onSeek: (t: number) => void }) {
  const photo = (pid: string) => reference?.photos.find((p) => p.id === pid);
  return (
    <div id={id} className="rounded-lg border border-line bg-sunk p-3">
      <ul className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-3" aria-label="Flagged frames">
        {frames.map((f) => {
          const ref = f.closest ? photo(f.closest.id) : undefined;
          return (
            <li key={f.t} className="flex items-center gap-3">
              <button type="button" onClick={() => onSeek(f.t)} className="flex shrink-0 gap-1.5 rounded-md" aria-label={`Show the frame at ${f.t.toFixed(1)} s`}>
                <figure className="w-16">
                  {f.faceThumb ? (
                    // eslint-disable-next-line @next/next/no-img-element -- crop drawn in the browser
                    <img src={f.faceThumb} alt="" className={cx("size-16 rounded-md border-2 object-cover", f.verdict === "drift" ? "border-drift" : f.verdict === "several" ? "border-several" : "border-line")} />
                  ) : (
                    <span className="hatch flex size-16 items-center justify-center rounded-md border-2 border-line text-none" />
                  )}
                  <figcaption className="num mt-0.5 text-center text-[11px] text-soft">{f.t.toFixed(1)} s</figcaption>
                </figure>
                {ref && (
                  <figure className="w-16">
                    {/* eslint-disable-next-line @next/next/no-img-element -- the twin's own photo */}
                    <img src={ref.url} alt="" style={{ objectPosition: ref.focus }} className="size-16 rounded-md border-2 border-match object-cover" />
                    <figcaption className="num mt-0.5 text-center text-[11px] text-soft">#{ref.id}</figcaption>
                  </figure>
                )}
              </button>
              <p className="min-w-0 text-[12.5px] leading-snug text-soft">
                {f.similarity != null ? (
                  <>
                    <span className={cx("num text-[15px] font-semibold", f.verdict === "match" ? "text-match" : "text-drift")}>{f.similarity.toFixed(3)}</span>
                    <span className="num"> {f.similarity < line ? "<" : "≥"} {line.toFixed(2)}</span>
                    <span className="block">{VERDICT_STYLE[f.verdict].label.toLowerCase()}{f.faces > 1 ? ` (${f.faces} faces)` : ""}</span>
                    {f.closest && ref && <span className="block text-faint">closest photo #{ref.id}: <span className="num">{f.closest.similarity.toFixed(3)}</span></span>}
                  </>
                ) : (
                  "no face found"
                )}
              </p>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
