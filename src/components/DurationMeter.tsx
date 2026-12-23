"use client";

import { MODEL_LIMITS, type EngineId } from "@/lib/catalog";
import type { SpeechEstimate } from "@/lib/duration";

/**
 * How long the script lasts said aloud (a range: fast to calm delivery), against the
 * clip length asked from the video model.
 */
export function DurationMeter({ speech, engine, clipSeconds }: { speech: SpeechEstimate; engine: EngineId; clipSeconds: number | null }) {
  const scale = Math.max(40, Math.ceil((Math.max(speech.max, clipSeconds ?? 0) * 1.15) / 10) * 10);
  const pct = (s: number) => `${Math.min(100, (s / scale) * 100)}%`;
  const muse = engine === "one-take" || engine === "one-take-still";
  const over = clipSeconds != null && speech.min > clipSeconds;

  return (
    <div className="mt-4">
      <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
        <span>
          <span className="num text-paper">{speech.words}</span> <span className="text-soft">words</span>
        </span>
        {speech.words > 0 && (
          <span className="text-soft" title={`${(speech.words / speech.max).toFixed(1)}–${(speech.words / speech.min).toFixed(1)} words/s`}>
            ≈ <span className="num text-paper">{speech.min.toFixed(1)}–{speech.max.toFixed(1)} s</span> said aloud
          </span>
        )}
      </p>
      <div className="relative mt-3 h-8" role="img" aria-label={`Estimated ${speech.min.toFixed(1)} to ${speech.max.toFixed(1)} seconds${clipSeconds ? `; clip ${clipSeconds} seconds` : ""}.`}>
        <div className="absolute inset-x-0 top-3 h-2 rounded-full bg-raised" />
        {speech.words > 0 && <div className="absolute top-2 h-4 rounded-sm bg-paper" style={{ left: pct(speech.min), width: `max(3px, calc(${pct(speech.max)} - ${pct(speech.min)}))` }} />}
        {clipSeconds != null && (
          <div className={over ? "absolute top-0 h-8 w-0.5 bg-tally-hot" : "absolute top-0 h-8 w-0.5 bg-soft"} style={{ left: pct(clipSeconds) }} />
        )}
        {muse && MODEL_LIMITS.museMaxSeconds <= scale && <div className="absolute top-1 h-6 w-px border-l border-dashed border-faint" style={{ left: pct(MODEL_LIMITS.museMaxSeconds) }} />}
      </div>
      <div className="num flex justify-between text-[11px] text-faint" aria-hidden>
        <span>0 s</span>
        <span>{scale / 2} s</span>
        <span>{scale} s</span>
      </div>
      <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-faint">
        {clipSeconds != null && (
          <span>
            <span className="mr-1 inline-block h-3 w-0.5 bg-soft align-middle" aria-hidden />
            clip <span className="num">{clipSeconds} s</span>
          </span>
        )}
        {muse && (
          <span>
            <span className="mr-1 inline-block h-3 w-0 border-l border-dashed border-faint align-middle" aria-hidden />
            Muse max <span className="num">{MODEL_LIMITS.museMaxSeconds} s</span>
          </span>
        )}
      </p>
      {over && <p className="mt-2 text-[13px] text-tally-text">Longer than the clip: lengthen it or cut words.</p>}
    </div>
  );
}
