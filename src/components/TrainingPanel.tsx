"use client";

import { useRef, useState } from "react";
import { LORA_STEPS, NEW_TWIN_TRIGGER, PRICES } from "@/lib/catalog";
import { ApiFailure, api, preparePhoto, runJob } from "@/lib/client";
import { trainingEstimate } from "@/lib/costs";
import { DEMO_DATASET_NAME } from "@/lib/demo";
import { SET_RULES } from "@/lib/photo-gate";
import { trainingCaption, type Twin } from "@/lib/twin";
import { zipStore, type ZipEntry } from "@/lib/zip";
import { KeyLine, useKey } from "./KeyContext";
import { usePreset } from "./PresetContext";
import { Button, CostLines, Note, Tally } from "./ui";

type Job = { phase: "packing" | "uploading" | "queued" | "running"; progress: number | null; position: number | null } | null;

/** Trains the LoRA: zips the photos and captions, uploads, queues, polls; cancellable. */
export function TrainingPanel({ twin, setTwin, demo, usableIds }: { twin: Twin; setTwin: (t: Twin) => void; demo: boolean; usableIds: string[] }) {
  const [job, setJob] = useState<Job>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const ac = useRef<AbortController | null>(null);
  const run = usePreset();
  const estimate = trainingEstimate(LORA_STEPS, PRICES);
  const ids = run ? run.dataset.kept : usableIds;
  const enough = ids.length >= SET_RULES.min;
  // The preset replays its training only if it was made with --lora.
  const unrecorded = demo && !run?.lora;
  // Otherwise it's a paid call: it needs a key.
  const { canPay } = useKey();
  const keyMissing = !demo && !canPay;

  const train = async () => {
    setError(null);
    setNote(null);
    const controller = new AbortController();
    ac.current = controller;
    try {
      setJob({ phase: "packing", progress: null, position: null });
      const trigger = run ? run.person.trigger : NEW_TWIN_TRIGGER;
      const entries: ZipEntry[] = [];
      for (const id of ids) {
        const photo = twin.photos.find((p) => p.id === id);
        if (!photo) continue;
        const blob = run ? await (await fetch(photo.url)).blob() : await preparePhoto(await (await fetch(photo.url)).blob());
        entries.push({ name: `${id}.jpg`, data: new Uint8Array(await blob.arrayBuffer()) });
        // One plain caption per photo: the trigger word and the subject (as pnpm demo:make does).
        entries.push({ name: `${id}.txt`, data: new TextEncoder().encode(trainingCaption(trigger, twin.subject, [])) });
      }
      setJob({ phase: "uploading", progress: null, position: null });
      const zip = new Blob([zipStore(entries)], { type: "application/zip" });
      const { url } = await api.upload(zip, demo ? DEMO_DATASET_NAME : "sosie-dataset.zip", controller.signal);
      const { output } = await runJob(
        { kind: "lora-train", zipUrl: url, trigger, steps: LORA_STEPS },
        {
          signal: controller.signal,
          onTick: (t) => setJob({ phase: t.state, progress: t.progress ?? null, position: t.position }),
        },
      );
      setTwin({ ...twin, lora: run ? { url: null, trigger, steps: LORA_STEPS, recorded: true } : { url: output.lora?.url ?? null, trigger, steps: LORA_STEPS } });
      setNote(output.note ?? null);
    } catch (e) {
      setError(controller.signal.aborted ? "Training cancelled. If it had started, it's billed." : e instanceof ApiFailure || e instanceof Error ? e.message : String(e));
    } finally {
      setJob(null);
      ac.current = null;
    }
  };

  const label =
    job?.phase === "packing"
      ? "Packing photos and captions…"
      : job?.phase === "uploading"
        ? "Uploading the dataset…"
        : job?.phase === "queued"
          ? `Queued${job.position != null ? `, position ${job.position}` : ""}…`
          : job?.phase === "running"
            ? `Training… ${job.progress != null ? Math.round(job.progress * 100) + "%" : ""}`
            : null;

  return (
    <div className="mt-4 border-t border-line pt-4">
      <h3 className="text-sm font-semibold">Trained model</h3>
      {twin.lora && !job ? (
        <p className="mt-2 text-[13px] text-soft">
          Trained · {demo && <><span className="num text-paper">{ids.length}</span> photos · </>}
          <span className="num">{twin.lora.steps}</span> steps
        </p>
      ) : (
        !job && (
          <div className="mt-2">
            <CostLines lines={estimate.lines} total={estimate.total} />
          </div>
        )
      )}
      {job && (
        <div className="mt-2 rounded-lg border border-line bg-sunk p-3" role="status" aria-live="polite">
          <p className="flex items-center gap-2 text-sm">
            <Tally live />
            {label}
          </p>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-raised" aria-hidden>
            <div className="h-full bg-tally-hot transition-[width] duration-500" style={{ width: `${Math.round((job.progress ?? (job.phase === "running" ? 0.02 : 0)) * 100)}%` }} />
          </div>
          {demo && <Note className="mt-2">Replayed 20× faster.</Note>}
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {job ? (
          <Button size="sm" variant="ghost" onClick={() => ac.current?.abort(new Error("Cancelled."))}>
            Cancel training
          </Button>
        ) : (
          <Button size="sm" variant={twin.lora ? "secondary" : "primary"} onClick={train} disabled={!enough || unrecorded || keyMissing}>
            {demo && twin.lora ? "Replay the training" : twin.lora ? "Train again" : "Train my model"} · ≈${estimate.total.toFixed(2)}
          </Button>
        )}
        {unrecorded && !job && <span className="text-[12.5px] text-soft">Not in the preset.</span>}
        {!enough && !unrecorded && !job && <span className="text-[12.5px] text-drift">Needs {SET_RULES.min} usable photos.</span>}
      </div>
      {keyMissing && enough && !job && <KeyLine verb="train" className="mt-2" />}
      {error && (
        <p role="alert" className="mt-2 text-[13px] text-drift">
          {error}
        </p>
      )}
      {note && <Note className="mt-2">{note}</Note>}
    </div>
  );
}
