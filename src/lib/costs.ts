import { MODELS, MODEL_LIMITS, PRICES, type EngineId, type ModelId, type PriceBook, type VoiceEngine } from "./catalog";

/**
 * Cost estimates, before anything is paid. Each line names the model, the amount and
 * the arithmetic behind it, so the total on a button can be checked by hand. Every
 * estimate is made with a dated price book: fal.ai's list prices (catalog.ts PRICES),
 * the demo preset's included.
 */

/** The take step a cost line pays for (see pipeline.ts, planSteps). */
export type CostStep = "still" | "tts" | "lipsync" | "muse-r2v" | "muse-i2v" | "broll" | "stt" | "lora-train" | "voice-clone";

export type CostLine = { label: string; model: ModelId; usd: number; basis: string; step: CostStep };
export type Estimate = { lines: CostLine[]; total: number };

export type IdentityEngine = "references" | "lora";

export type TakeCostInput = {
  engine: EngineId;
  identity: IdentityEngine;
  /** Length of the video asked from the model (Muse, Kling) or of the voice (Studio). */
  seconds: number;
  /** Characters sent to text-to-speech (Studio only). */
  spokenChars: number;
  voice: VoiceEngine;
  /** Stills generated to pick from (still-based engines). */
  stills: number;
  /** Transcribe the audio for word-exact captions. */
  transcribe: boolean;
};

const money = (n: number) => `$${n.toFixed(n < 0.1 ? 3 : 2)}`;

export function stillLine(identity: IdentityEngine, count: number, prices: PriceBook = PRICES): CostLine {
  if (identity === "lora") {
    const per = prices.stillLoraPerMegapixel * prices.stillLoraMegapixels;
    return {
      label: `${count} still${count > 1 ? "s" : ""} (your trained model)${count > 1 ? ", 1 kept" : ""}`,
      model: MODELS.stillLora,
      usd: per * count,
      basis: `${count} × ${prices.stillLoraMegapixels} MP × ${money(prices.stillLoraPerMegapixel)}/MP`,
      step: "still",
    };
  }
  return {
    label: `${count} still${count > 1 ? "s" : ""} from your photos${count > 1 ? ", 1 kept" : ""}`,
    model: MODELS.stillRefs,
    usd: prices.stillRefsPerImage * count,
    basis: `${count} × ${money(prices.stillRefsPerImage)} (2K)`,
    step: "still",
  };
}

export function voiceLine(voice: VoiceEngine, chars: number, prices: PriceBook = PRICES): CostLine {
  const rate = voice === "minimax" ? prices.ttsMinimaxPer1000Chars : prices.ttsElevenPer1000Chars;
  return {
    label: voice === "minimax" ? "Voice (your clone, MiniMax)" : "Voice (ElevenLabs preset)",
    model: voice === "minimax" ? MODELS.ttsMinimax : MODELS.ttsEleven,
    usd: (chars / 1000) * rate,
    basis: `${chars} chars × ${money(rate)}/1000`,
    step: "tts",
  };
}

export function estimateTake(t: TakeCostInput, prices: PriceBook = PRICES): Estimate {
  const lines: CostLine[] = [];
  const s = Math.max(0, t.seconds);
  switch (t.engine) {
    case "one-take":
      lines.push({ label: `${s} s video, voice included`, model: MODELS.museReference, usd: s * prices.museReferencePerSecond, basis: `${s} s × ${money(prices.museReferencePerSecond)}/s`, step: "muse-r2v" });
      break;
    case "one-take-still":
      lines.push(stillLine(t.identity, t.stills, prices));
      lines.push({ label: `${s} s video, voice included`, model: MODELS.museImage, usd: s * prices.museImagePerSecond, basis: `${s} s × ${money(prices.museImagePerSecond)}/s`, step: "muse-i2v" });
      break;
    case "studio":
      lines.push(stillLine(t.identity, t.stills, prices));
      lines.push(voiceLine(t.voice, t.spokenChars, prices));
      lines.push({
        label: `${s.toFixed(1)} s lip-sync`,
        model: MODELS.lipsync,
        usd: s * prices.lipsyncPerSecond,
        basis: `${s.toFixed(1)} s × ${money(prices.lipsyncPerSecond)} (${prices.lipsyncBasis})`,
        step: "lipsync",
      });
      break;
    case "broll": {
      const b = s <= MODEL_LIMITS.brollSeconds[0] ? MODEL_LIMITS.brollSeconds[0] : MODEL_LIMITS.brollSeconds[1];
      lines.push(stillLine(t.identity, t.stills, prices));
      lines.push({ label: `${b} s silent motion`, model: MODELS.broll, usd: b * prices.brollPerSecond, basis: `${b} s × ${money(prices.brollPerSecond)}/s`, step: "broll" });
      break;
    }
  }
  if (t.transcribe && t.engine !== "broll") {
    const minutes = Math.max(s, 1) / 60;
    lines.push({ label: "Word timings for captions", model: MODELS.stt, usd: minutes * prices.sttPerMinute, basis: `${s.toFixed(0)} s × ${money(prices.sttPerMinute)}/min`, step: "stt" });
  }
  return { lines, total: sum(lines) };
}

/** What the lines of the given steps would have cost: the money a stopped take didn't spend. */
export function costOfSteps(estimate: Estimate, steps: readonly CostStep[]): number {
  const wanted = new Set(steps);
  return sum(estimate.lines.filter((l) => wanted.has(l.step)));
}

export function trainingEstimate(steps: number, prices: PriceBook = PRICES): Estimate {
  const line: CostLine = {
    label: `Train your model (${steps} steps)`,
    model: MODELS.loraTrainer,
    usd: (steps / 10) * prices.loraTrainerPer10Steps,
    basis: `${steps / 10} × ${money(prices.loraTrainerPer10Steps)} per 10 steps`,
    step: "lora-train",
  };
  return { lines: [line], total: line.usd };
}

export function voiceCloneEstimate(prices: PriceBook = PRICES): Estimate {
  const line: CostLine = { label: "Clone your voice", model: MODELS.voiceClone, usd: prices.voiceClone, basis: "flat fee per clone", step: "voice-clone" };
  return { lines: [line], total: line.usd };
}

/**
 * When a trained model pays for itself against reference photos, counting stills only:
 * training costs once, then each LoRA still is cheaper than a Nano Banana still.
 */
export function loraBreakEvenStills(steps: number, prices: PriceBook = PRICES): number {
  const saving = prices.stillRefsPerImage - prices.stillLoraPerMegapixel * prices.stillLoraMegapixels;
  return Math.ceil(((steps / 10) * prices.loraTrainerPer10Steps) / saving);
}

function sum(lines: CostLine[]): number {
  return Math.round(lines.reduce((a, l) => a + l.usd, 0) * 10_000) / 10_000;
}

/** "$0.82", "<$0.01" for a fraction of a cent, "—" when unknown. */
export function usd(n: number | null | undefined, digits = 2): string {
  if (n == null) return "—";
  const floor = 10 ** -digits;
  return n > 0 && n < floor ? `<$${floor.toFixed(digits)}` : `$${n.toFixed(digits)}`;
}
