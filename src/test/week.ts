import type { Take } from "@/lib/takes";
import { emptyTwin, type Twin } from "@/lib/twin";

/**
 * A twin and a week of takes for tests: URLs and words only, no image of anyone.
 * At the list prices, with no transcription: Mon ≈ $1.20, Tue ≈ $1.19, Fri ≈ $1.19,
 * Sat ≈ $0.82, Sun ≈ $0.32.
 */
export const TWIN: Twin = {
  ...emptyTwin(),
  photos: ["01", "02", "03", "04"].map((id) => ({ id, url: `https://v3.fal.media/files/test/${id}.jpg` })),
  referenceIds: ["01", "02", "03", "04"],
  locks: ["round tortoiseshell glasses"],
};

const draft = (over: Partial<Take> & Pick<Take, "id" | "day" | "engine">): Take => ({
  title: over.id,
  identity: "references",
  sceneId: "home-office",
  script: "",
  seconds: 10,
  stills: 3,
  caption: "",
  hashtags: [],
  captionSource: "you",
  status: "draft",
  steps: [],
  result: null,
  error: null,
  ...over,
});

/** 20 words: 8 s at the slow end of the speech estimate. */
const TWENTY_WORDS = "One two three four five six seven eight nine ten one two three four five six seven eight nine ten.";

export const MON = draft({ id: "office-studio", day: "Mon", engine: "studio", script: TWENTY_WORDS });
export const TUE = draft({ id: "office-one-take", day: "Tue", engine: "one-take-still", script: "Short words here." });
export const FRI = draft({ id: "cafe-still", day: "Fri", engine: "one-take-still", sceneId: "cafe-terrace", script: "Short words here." });
export const SAT = draft({ id: "cafe-broll", day: "Sat", engine: "broll", sceneId: "cafe-terrace", seconds: 5, stills: 2, motion: "a sip" });
export const SUN = draft({ id: "sofa", day: "Sun", engine: "one-take", sceneId: "sofa-selfie", seconds: 4, script: "Lazy Sunday." });

export const week = (): Take[] => [MON, TUE, FRI, SAT, SUN].map((t) => ({ ...t }));
