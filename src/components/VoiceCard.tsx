"use client";

import { Mic, Square, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { PRICES } from "@/lib/catalog";
import { ApiFailure, api, runJob } from "@/lib/client";
import { voiceCloneEstimate } from "@/lib/costs";
import type { Twin } from "@/lib/twin";
import { keyLine } from "@/lib/server-config";
import { useKey } from "./KeyContext";
import { Button, Card, Money, Tally, cx } from "./ui";

const TARGET = { min: 30, max: 60 };

/** The twin's voice: a preset, or a 30–60 s memo (used by Muse as @Audio1, or cloned for Studio). */
export function VoiceCard({ twin, setTwin, demo }: { twin: Twin; setTwin: (t: Twin) => void; demo: boolean }) {
  const [recording, setRecording] = useState<{ started: number; elapsed: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cloning, setCloning] = useState(false);
  const recorder = useRef<MediaRecorder | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const voice = twin.voice;
  const clone = voiceCloneEstimate(PRICES);
  const { canPay, mock } = useKey();

  useEffect(() => {
    if (!recording) return;
    const t = setInterval(() => setRecording((r) => (r ? { ...r, elapsed: (Date.now() - r.started) / 1000 } : r)), 250);
    return () => clearInterval(t);
  }, [recording]);

  useEffect(() => {
    if (recording && recording.elapsed >= TARGET.max) recorder.current?.stop();
  }, [recording]);

  const keepSample = (blob: Blob, seconds: number) => setTwin({ ...twin, voice: { kind: "sample", sampleUrl: URL.createObjectURL(blob), seconds } });

  const start = async () => {
    setError(null);
    if (typeof MediaRecorder === "undefined") return setError("This browser can't record audio. Upload a memo instead.");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      const started = Date.now();
      rec.ondataavailable = (e) => chunks.push(e.data);
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const seconds = (Date.now() - started) / 1000;
        setRecording(null);
        if (seconds < 10) return setError("Too short: record at least 10 s.");
        keepSample(new Blob(chunks, { type: rec.mimeType || "audio/webm" }), seconds);
      };
      recorder.current = rec;
      rec.start();
      setRecording({ started, elapsed: 0 });
    } catch {
      setError("No microphone access. Allow it in the browser, or upload a memo.");
    }
  };

  const onFile = (f: File | undefined) => {
    if (!f) return;
    const audio = new Audio(URL.createObjectURL(f));
    audio.onloadedmetadata = () => keepSample(f, audio.duration);
    audio.onerror = () => setError("This browser can't read that audio file.");
  };

  const cloneVoice = async () => {
    if (voice.kind === "preset") return;
    setError(null);
    setCloning(true);
    try {
      let url = voice.sampleUrl;
      if (url.startsWith("blob:")) {
        const blob = await (await fetch(url)).blob();
        url = (await api.upload(blob, `voice.${blob.type.includes("mp4") ? "m4a" : "webm"}`)).url;
      }
      const { output } = await runJob({ kind: "voice-clone", audioUrl: url }, {});
      if (!output.voiceId) throw new Error("No voice id came back.");
      setTwin({ ...twin, voice: { kind: "clone", sampleUrl: url, seconds: voice.seconds, voiceId: output.voiceId } });
    } catch (e) {
      setError(e instanceof ApiFailure ? e.message : (e as Error).message);
    } finally {
      setCloning(false);
    }
  };

  return (
    <Card id="voice" title="Voice" aside={<span className="text-[12.5px] text-faint">optional</span>}>
      <div className="space-y-3 text-sm">
        <label className={cx("flex items-center gap-2 rounded-lg border p-3", voice.kind === "preset" ? "border-paper bg-raised" : "border-line")}>
          <input type="radio" name="voice" checked={voice.kind === "preset"} onChange={() => setTwin({ ...twin, voice: { kind: "preset", voiceId: "Liam" } })} className="accent-paper" />
          <span className="flex-1">
            Preset voice <span className="text-soft">· ElevenLabs “{voice.kind === "preset" ? voice.voiceId : "Liam"}”</span>
          </span>
        </label>

        <div className={cx("rounded-lg border p-3", voice.kind !== "preset" ? "border-paper bg-raised" : "border-line")}>
          <p className="font-medium">Your own voice</p>
          <p className="mt-1 text-[13px] text-soft">
            Read anything for {TARGET.min}–{TARGET.max} s.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {recording ? (
              <Button size="sm" variant="primary" onClick={() => recorder.current?.stop()}>
                <Square className="size-3.5 fill-white" aria-hidden /> Stop
              </Button>
            ) : (
              <Button size="sm" onClick={start}>
                <Mic className="size-4" aria-hidden /> Record a memo
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={() => file.current?.click()} disabled={!!recording}>
              <Upload className="size-4" aria-hidden /> Upload
            </Button>
            <input ref={file} type="file" accept="audio/*" hidden aria-label="Upload a voice memo" onChange={(e) => onFile(e.target.files?.[0])} />
            {recording && (
              <span className="flex items-center gap-2 text-[13px]" role="status">
                <Tally live />
                <span className="num">{recording.elapsed.toFixed(0)} s</span>
                <span className="text-faint">/ {TARGET.min}–{TARGET.max} s</span>
              </span>
            )}
          </div>
          {voice.kind !== "preset" && !recording && (
            <div className="mt-3 space-y-2">
              <audio controls src={voice.sampleUrl} className="h-9 w-full" aria-label="Your voice memo" />
              <p className="text-[12.5px] text-soft">
                <span className="num">{voice.seconds.toFixed(0)} s</span> memo
                {voice.kind === "clone" && (
                  <>
                    {" "}
                    · cloned, voice id <span className="num text-paper">{voice.voiceId}</span>
                  </>
                )}
              </p>
              {voice.kind === "sample" && (
                <Button size="sm" onClick={cloneVoice} disabled={cloning || demo || !canPay} title={demo ? "Not in the preset." : !canPay ? keyLine("clone", mock) : undefined}>
                  {cloning ? <Tally live /> : null}
                  {cloning ? "Cloning…" : "Clone for Studio"} · <Money value={clone.total} />
                </Button>
              )}
            </div>
          )}
        </div>
        {error && (
          <p role="alert" className="text-[13px] text-drift">
            {error}
          </p>
        )}
      </div>
    </Card>
  );
}
