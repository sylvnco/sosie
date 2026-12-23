/**
 * Every model, price, platform and scene Sosie knows, in one place. Prices are fal.ai
 * list prices (December 2026); the queue endpoints don't report a cost for most of
 * these models, so every number derived from here is an estimate and is labelled so.
 */

export const MODELS = {
  museReference: "meta/muse-video-2/reference-to-video",
  museImage: "meta/muse-video-2/image-to-video",
  stillRefs: "google/nano-banana-3/edit",
  stillLora: "fal-ai/flux-lora",
  loraTrainer: "fal-ai/flux-lora-portrait-trainer",
  ttsMinimax: "fal-ai/minimax/speech-2.8-hd",
  ttsEleven: "elevenlabs/tts/eleven-v4",
  voiceClone: "fal-ai/minimax/voice-clone",
  lipsync: "heygen/avatar-6/image-to-video",
  broll: "fal-ai/kling-video/v3/pro/image-to-video",
  stt: "fal-ai/elevenlabs/speech-to-text/scribe-v2",
  llm: "openrouter/router",
} as const;

export type ModelId = (typeof MODELS)[keyof typeof MODELS];

/** Endpoints the browser may poll or cancel through /api/jobs. Anything else is refused. */
export const QUEUE_ENDPOINTS: readonly ModelId[] = [
  MODELS.museReference,
  MODELS.museImage,
  MODELS.stillRefs,
  MODELS.stillLora,
  MODELS.loraTrainer,
  MODELS.ttsMinimax,
  MODELS.ttsEleven,
  MODELS.voiceClone,
  MODELS.lipsync,
  MODELS.broll,
  MODELS.stt,
];

export const LLM_MODEL = "google/gemini-3.8-flash";

/** A dated set of list prices in USD. */
export type PriceBook = {
  /** ISO date the prices were read. */
  asOf: string;
  /** "fal.ai list prices": said next to every estimate. */
  label: string;
  museReferencePerSecond: number;
  museImagePerSecond: number;
  stillRefsPerImage: number;
  /** flux-lora is billed per megapixel; a 9:16 still is about 1.1 MP. */
  stillLoraPerMegapixel: number;
  stillLoraMegapixels: number;
  loraTrainerPer10Steps: number;
  ttsMinimaxPer1000Chars: number;
  ttsElevenPer1000Chars: number;
  voiceClone: number;
  lipsyncPerSecond: number;
  /** How the lip-sync price is counted, shown under every HeyGen line. */
  lipsyncBasis: string;
  brollPerSecond: number;
  sttPerMinute: number;
};

/**
 * fal.ai's list prices as read on its model pages on 22 Dec 2026. Every estimate uses
 * these, the demo preset's included (its run.json says which date it was made with, and
 * the cost fal.ai reported per call where it did). This is the one place to update.
 */
export const PRICES: PriceBook = {
  asOf: "2026-12-22",
  label: "fal.ai list prices",
  museReferencePerSecond: 0.08,
  museImagePerSecond: 0.08,
  stillRefsPerImage: 0.13,
  stillLoraPerMegapixel: 0.035,
  stillLoraMegapixels: 1.1,
  loraTrainerPer10Steps: 0.024,
  ttsMinimaxPer1000Chars: 0.1,
  ttsElevenPer1000Chars: 0.08,
  voiceClone: 1.5,
  lipsyncPerSecond: 0.1,
  lipsyncBasis: "per second at 1080p",
  brollPerSecond: 0.112,
  sttPerMinute: 0.008,
};

/** "22 Dec 2026" */
export function formatDay(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${d} ${months[m - 1]} ${y}`;
}

export const LORA_STEPS = 2500;
/** Trigger word for a twin trained here: rare enough not to mean anything to the model already. */
export const NEW_TWIN_TRIGGER = "sosie_twin";

/** Clip lengths each video engine accepts (fal.ai model pages, read 22 Dec 2026). */
export const MODEL_LIMITS = {
  museMaxSeconds: 30,
  museMinSeconds: 4,
  lipsyncMaxSeconds: 60,
  brollSeconds: [5, 10] as const,
} as const;

export const MAX_REFERENCE_IMAGES = 20;
export const MAX_REFERENCE_AUDIO = 5;
/** How many of the twin's photos go with each "reference photos" generation. */
export const REFERENCES_PER_GENERATION = 4;

// ---------------------------------------------------------------------------------------
// Platforms

export type PlatformId = "tiktok" | "reels" | "shorts";

/**
 * Insets of the area the platform's own UI covers, as fractions of a 9:16 frame.
 * Approximations from each platform's creator guidance and current app layouts; the
 * apps move their buttons between versions, so the overlay is a guide, not a contract.
 */
export type SafeInsets = { top: number; right: number; bottom: number; left: number };

/** A rectangle on the 9:16 frame, as fractions of its width (x, w) and height (y, h). */
export type FrameRect = { x: number; y: number; w: number; h: number };

export type Platform = {
  id: PlatformId;
  name: string;
  safe: SafeInsets;
  /**
   * Where the phone frame draws the app's own UI (top bar, button rail, caption block).
   * The phone frame positions its overlay with these, and a test checks that the safe
   * area never crosses them.
   */
  chrome: { top: FrameRect; rail: FrameRect; bottom: FrameRect };
};

export const PLATFORMS: readonly Platform[] = [
  {
    id: "tiktok",
    name: "TikTok",
    safe: { top: 0.1, right: 0.14, bottom: 0.2, left: 0.05 },
    chrome: { top: { x: 0.2, y: 0.055, w: 0.6, h: 0.04 }, rail: { x: 0.865, y: 0.43, w: 0.115, h: 0.4 }, bottom: { x: 0.04, y: 0.815, w: 0.8, h: 0.165 } },
  },
  {
    id: "reels",
    name: "Reels",
    safe: { top: 0.11, right: 0.13, bottom: 0.22, left: 0.05 },
    chrome: { top: { x: 0.04, y: 0.055, w: 0.92, h: 0.045 }, rail: { x: 0.875, y: 0.5, w: 0.105, h: 0.33 }, bottom: { x: 0.04, y: 0.795, w: 0.82, h: 0.185 } },
  },
  {
    id: "shorts",
    name: "Shorts",
    safe: { top: 0.1, right: 0.14, bottom: 0.24, left: 0.05 },
    chrome: { top: { x: 0.6, y: 0.055, w: 0.36, h: 0.04 }, rail: { x: 0.865, y: 0.4, w: 0.115, h: 0.42 }, bottom: { x: 0.04, y: 0.775, w: 0.8, h: 0.2 } },
  },
];

export const platformById = (id: PlatformId): Platform => PLATFORMS.find((p) => p.id === id)!;

// ---------------------------------------------------------------------------------------
// Scenes

export type Scene = { id: string; name: string; prompt: string };

/** Week days in order, for laying out a batch. */
export const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

/** Scene descriptions written for vertical, handheld, creator-style footage, about "he" (prompts.ts adapts them). */
export const SCENES: readonly Scene[] = [
  {
    id: "home-office",
    name: "Home office desk",
    prompt:
      "He is sitting at a wooden desk in a bright, cozy home office, looking straight into the camera and talking, mid-sentence, friendly and enthusiastic expression. A brand new silver MacBook Pro laptop is open on the desk in front of him, we see the BACK of the laptop screen (the lid), facing the camera. An open white cardboard box and some packaging are on the desk next to the laptop (unboxing). Natural daylight from a window on the side, plants and shelves softly blurred in the background. He wears a plain black t-shirt. Framing: vertical 9:16 selfie-video style, camera at eye level placed just behind the laptop, head and upper body visible, typical TikTok / Instagram UGC creator video still. Realistic, shot on iPhone, natural skin texture.",
  },
  {
    id: "sofa-selfie",
    name: "Sofa selfie",
    prompt:
      "Vertical selfie video filmed with the front camera of an iPhone he holds in one hand, arm extended towards the lens. He is lying lazily stretched out lengthwise on a grey fabric sofa at home, slumped, head resting on a cushion, his other arm folded behind his head. Relaxed Sunday afternoon mood, plain grey t-shirt. Real handheld phone footage: slight wobble and micro movements of the camera following his arm, slightly wide selfie lens, soft natural daylight from a window, living room softly visible behind him.",
  },
  {
    id: "cafe-terrace",
    name: "Café terrace",
    prompt:
      "He is sitting at a café terrace in Paris, holding an espresso cup, black hoodie, golden hour light, people walking in the blurred background, candid vertical iPhone framing.",
  },
  {
    id: "walking-street",
    name: "Walking down the street",
    prompt:
      "He walks down a lively city street holding the phone at arm's length in selfie mode, talking to the camera, slight bounce of each step, shop fronts and passers-by softly blurred behind him, overcast daylight.",
  },
  {
    id: "kitchen",
    name: "Kitchen counter",
    prompt:
      "He stands at a home kitchen counter, phone propped against a jar, talking to the camera, morning light from a window, a coffee mug and a cutting board on the counter, warm and lived-in.",
  },
  {
    id: "car-parked",
    name: "Parked car",
    prompt:
      "He sits in the driver's seat of a parked car, phone mounted on the dashboard filming him, seatbelt off, daylight through the windscreen, talking casually to the camera.",
  },
  {
    id: "gym",
    name: "Gym, between sets",
    prompt:
      "He sits on a gym bench between sets, slightly out of breath, phone propped on a dumbbell rack filming him, plain grey t-shirt, gym equipment softly blurred behind him, fluorescent light.",
  },
];

export const sceneById = (id: string): Scene | undefined => SCENES.find((s) => s.id === id);

// ---------------------------------------------------------------------------------------
// Engines

export type EngineId = "one-take" | "one-take-still" | "studio" | "broll";

export type Engine = {
  id: EngineId;
  /** Says the two things that set the engines apart: whether you choose the image, and where the speech comes from. */
  name: string;
  summary: string;
  /** The models behind it, in the order they run. */
  models: readonly string[];
  /** Does the person speak in the result? */
  speaks: boolean;
};

const STILL_MODELS = "Images: Nano Banana 3 (or your FLUX LoRA)";

export const ENGINES: readonly Engine[] = [
  {
    id: "one-take",
    name: "Direct, voice by the video model",
    summary: "Your photos and script go straight to the video model: no image to choose. It makes the voice itself (from your voice memo, if you recorded one) and may stray from your words.",
    models: ["Video and voice: Muse Video 2, reference-to-video"],
    speaks: true,
  },
  {
    id: "one-take-still",
    name: "Your image, voice by the video model",
    summary: "You pick one of the generated images first. The video model animates it and makes the voice itself: it may stray from your words.",
    models: [STILL_MODELS, "Video and voice: Muse Video 2, image-to-video"],
    speaks: true,
  },
  {
    id: "studio",
    name: "Your image, script word for word",
    summary: "You pick one of the generated images first. A separate voice (a preset, or your clone) reads your script exactly, then the lips are synced to it.",
    models: [STILL_MODELS, "Voice: ElevenLabs v4 (MiniMax 2.8 HD for your clone)", "Lip-sync: HeyGen Avatar 6"],
    speaks: true,
  },
  {
    id: "broll",
    name: "Silent clip, no speech",
    summary: "One generated image, animated. Nobody speaks: a cut-away between talking takes.",
    models: [STILL_MODELS, "Video: Kling 3 Pro, image-to-video"],
    speaks: false,
  },
];

export const engineById = (id: EngineId): Engine => ENGINES.find((e) => e.id === id)!;

export type VoiceEngine = "eleven" | "minimax";
