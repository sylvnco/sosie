"use client";

import { ArrowRight, ImagePlus, Sparkles } from "lucide-react";
import { useRef, useState } from "react";
import { H1 } from "./TwinScreen";
import { Button, cx } from "./ui";

/**
 * The home page: nothing preloaded. Two ways into step 1: your photos, or the demo
 * preset. A twin already in this browser is one click away.
 * `presetReason`: why there's no preset to open. `busy`: a batch is running.
 */
export function HomeScreen({
  preset,
  presetReason,
  ownPhotos,
  busy,
  onAddPhotos,
  onUsePreset,
  onContinue,
}: {
  preset: boolean;
  presetReason: string | null;
  ownPhotos: number;
  busy: boolean;
  onAddPhotos: (files: FileList) => void;
  onUsePreset: () => void;
  onContinue: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const add = (files: FileList | null | undefined) => !busy && files?.length && onAddPhotos(files);
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <h1 className={H1}>Your twin</h1>
      <button
        type="button"
        id="dropzone"
        disabled={busy}
        onClick={() => input.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          add(e.dataTransfer.files);
        }}
        className={cx(
          "flex w-full flex-col items-center justify-center gap-3 rounded-xl border border-dashed px-6 py-16 text-center transition-colors disabled:cursor-not-allowed disabled:opacity-50",
          over ? "border-paper bg-raised" : "border-line-strong hover:border-soft",
        )}
      >
        <ImagePlus className="size-7 text-soft" aria-hidden />
        <span className="text-xl font-semibold tracking-tight text-paper">Add your photos</span>
        <span className="text-sm text-soft">8–20 photos · checked in your browser</span>
      </button>
      <input ref={input} type="file" accept="image/*" multiple hidden aria-label="Add photos" onChange={(e) => add(e.target.files)} />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button onClick={onUsePreset} disabled={!preset || busy} aria-describedby={preset ? undefined : "preset-missing"}>
          <Sparkles className="size-4" aria-hidden /> Use demo preset
        </Button>
        {!preset && (
          <span id="preset-missing" className="text-[13px] text-soft" title={presetReason ?? undefined}>
            Demo preset not generated yet · <code className="num text-paper">pnpm demo:make</code>
          </span>
        )}
        {ownPhotos > 0 && (
          <Button variant="ghost" className="sm:ml-auto" onClick={onContinue} disabled={busy}>
            Continue with your twin · <span className="num">{ownPhotos}</span> {ownPhotos === 1 ? "photo" : "photos"} <ArrowRight className="size-4" aria-hidden />
          </Button>
        )}
      </div>
    </div>
  );
}
