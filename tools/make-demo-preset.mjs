#!/usr/bin/env node
/**
 * pnpm demo:make — generates the demo preset: a fictional twin (a generated face, no real
 * person) and the run the demo replays. Every file goes to public/demo-preset/, and
 * demo/preset/run.json records each call: endpoint, exact input and prompt, request id,
 * the cost fal.ai reported (usage.cost) when it did, and the estimate.
 *
 *   pnpm demo:make --dry-run   the plan and its estimated cost; nothing is called
 *   pnpm demo:make --yes       runs it (needs FAL_KEY), spends about the estimate
 *   options: --lora (also trains the LoRA, ≈ $6), --no-broll
 *
 * The requests are built by the app's own code (pipeline.ts inputFor, fal-inputs.ts
 * falRequest), so what is recorded is exactly what the app sends when it replays the preset.
 * The plan, the costs and the run.json are pure functions of an injected API, tested with a
 * fake one in src/lib/preset-generator.test.ts.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const OUT_MEDIA = "public/demo-preset";
export const OUT_RUN = "demo/preset/run.json";

// ---------------------------------------------------------------------------------------
// The fictional person and their week

export const PERSON = {
  name: "Demo twin",
  subject: "woman",
  language: "en",
  trigger: "sosie_demo",
  description:
    "an entirely fictional woman in her early thirties, warm olive skin, hazel eyes, shoulder-length dark brown wavy hair, a small mole above the left lip; she does not resemble any celebrity or real person",
  identityLocks: ["shoulder-length dark brown wavy hair", "small mole above the left lip"],
  identityLockWhy: "The two traits a still most often loses: kept in every prompt.",
};

export const FACE_PROMPT = `Realistic smartphone portrait photo of ${PERSON.description}. Frontal close-up, head and shoulders, looking straight at the camera, relaxed natural smile, plain light grey wall, soft window light, natural skin texture, no makeup filter, no text.`;

/** The training set: photo 01 is the face itself; each other one is an edit of it, varied for the photo check (pose, framing, place, light). */
export const SHOTS = [
  { id: "02", shot: "frontal close-up, warm smile, indoors by a window, morning light" },
  { id: "03", shot: "frontal head and shoulders, outdoors in a park, overcast daylight, beige trench coat" },
  { id: "04", shot: "three-quarter view turned to her left, head and shoulders, inside a café, warm light" },
  { id: "05", shot: "three-quarter view turned to her right, close-up, in a kitchen, daylight" },
  { id: "06", shot: "left profile, close-up, against a plain white wall, soft light" },
  { id: "07", shot: "frontal, waist-up, standing in a living room, navy sweater" },
  { id: "08", shot: "full body, frontal, standing on a city sidewalk, jeans and white sneakers, daylight" },
  { id: "09", shot: "frontal close-up, laughing, outdoors at golden hour" },
  { id: "10", shot: "three-quarter view, waist-up, sitting at a desk with a laptop, office light" },
  { id: "11", shot: "frontal head and shoulders, green knit sweater, soft studio light, neutral background" },
  { id: "12", shot: "right profile, waist-up, looking out of a window, daylight" },
];

export const shotPrompt = (shot) =>
  `The same woman as in the reference photo: identical face, hazel eyes, shoulder-length dark brown wavy hair and the small mole above her left lip. ${shot[0].toUpperCase()}${shot.slice(1)}. Realistic smartphone photo, natural skin texture, sharp focus on the face, no text.`;

/** The four photos sent with every generation: frontal close-up, frontal, three-quarter, waist-up. */
export const BEST_REFERENCES = ["01", "03", "04", "07"];

const STUDIO_SCRIPT =
  "[smiles] Okay, it's finally here. New laptop, day one. First thing I noticed: it's silent, completely silent. Battery after a full workday? Still at forty percent. Full review on Friday.";
const ONE_TAKE_SCRIPT = "My Sunday reset: phone on airplane mode, one chapter of a book, then a long walk.";
const BROLL_MOTION = "she lifts the espresso cup, takes a sip and smiles at the street, slight handheld drift";

/** The preset's week. Each take replays only as written here (same scene, words, length). */
export function presetTakes({ broll }) {
  return [
    {
      id: "mon-studio",
      title: "Laptop unboxing",
      day: "Mon",
      engine: "studio",
      identity: "references",
      sceneId: "home-office",
      script: STUDIO_SCRIPT,
      seconds: 12,
      stills: 3,
      caption: "Day one with the new laptop: silent, and the battery won't quit.",
      hashtags: ["#unboxing", "#tech", "#dayone"],
    },
    {
      id: "wed-one-take",
      title: "Sunday reset",
      day: "Wed",
      engine: "one-take",
      identity: "references",
      sceneId: "sofa-selfie",
      script: ONE_TAKE_SCRIPT,
      seconds: 6,
      caption: "The only Sunday routine I keep.",
      hashtags: ["#sundayreset", "#slowliving"],
    },
    ...(broll
      ? [
          {
            id: "sat-broll",
            title: "Café b-roll",
            day: "Sat",
            engine: "broll",
            identity: "references",
            sceneId: "cafe-terrace",
            script: "",
            seconds: 5,
            motion: BROLL_MOTION,
            stills: 2,
            caption: "Saturday, espresso, nowhere to be.",
            hashtags: ["#cafe", "#weekend"],
          },
        ]
      : []),
  ];
}

// ---------------------------------------------------------------------------------------
// The plan: every paid call, with its estimate, before anything runs

const round = (n) => Math.round(n * 10_000) / 10_000;

/**
 * @param {{ lora: boolean, broll: boolean }} opts
 * @param {Lib} lib the app's modules (catalog, costs, duration…)
 */
export function planPreset(opts, lib) {
  const { MODELS, PRICES, LORA_STEPS, stillLine, voiceLine, trainingEstimate, estimateSpeech, stripCues } = lib;
  const takes = presetTakes(opts);
  const studio = takes.find((t) => t.engine === "studio");
  const oneTake = takes.find((t) => t.engine === "one-take");
  const brollTake = takes.find((t) => t.engine === "broll");
  const faceEndpoint = MODELS.stillRefs.replace(/\/edit$/, "");
  const spoken = stripCues(studio.script);
  const speech = estimateSpeech(studio.script, PERSON.language);
  const lipsyncSeconds = Math.round(speech.mid * 10) / 10;

  /** @type {{ id: string, what: string, endpoint: string, basis: string, usd: number }[]} */
  const calls = [];
  const still = (id, what, identity, count, endpoint) => calls.push({ id, what, endpoint, basis: stillLine(identity, count, PRICES).basis, usd: stillLine(identity, count, PRICES).usd });
  still("face", "The face (photo 01)", "references", 1, faceEndpoint);
  for (const s of SHOTS) still(`photo-${s.id}`, `Photo ${s.id}: ${s.shot.split(",")[0]}`, "references", 1, MODELS.stillRefs);
  if (opts.lora) {
    const t = trainingEstimate(LORA_STEPS, PRICES);
    calls.push({ id: "lora", what: `Train the LoRA (${LORA_STEPS} steps)`, endpoint: MODELS.loraTrainer, basis: t.lines[0].basis, usd: t.total });
  }
  still("still-office", `Stills, ${studio.sceneId} (${studio.stills})`, "references", studio.stills, MODELS.stillRefs);
  if (brollTake) still("still-cafe", `Stills, ${brollTake.sceneId} (${brollTake.stills})`, "references", brollTake.stills, MODELS.stillRefs);
  if (opts.lora) still("still-cafe-lora", "Stills, cafe-terrace, LoRA (2)", "lora", 2, MODELS.stillLora);
  const v = voiceLine("eleven", spoken.length, PRICES);
  calls.push({ id: "voice", what: "Voice (ElevenLabs preset Rachel)", endpoint: MODELS.ttsEleven, basis: v.basis, usd: v.usd });
  calls.push({
    id: "video-studio",
    what: `Lip-sync, ~${lipsyncSeconds} s (HeyGen)`,
    endpoint: MODELS.lipsync,
    basis: `~${lipsyncSeconds} s × $${PRICES.lipsyncPerSecond}/s (${PRICES.lipsyncBasis})`,
    usd: lipsyncSeconds * PRICES.lipsyncPerSecond,
  });
  calls.push({
    id: "video-one-take",
    what: `One take from photos, ${oneTake.seconds} s (Muse)`,
    endpoint: MODELS.museReference,
    basis: `${oneTake.seconds} s × $${PRICES.museReferencePerSecond}/s`,
    usd: oneTake.seconds * PRICES.museReferencePerSecond,
  });
  if (brollTake) {
    calls.push({ id: "video-broll", what: `B-roll, ${brollTake.seconds} s (Kling)`, endpoint: MODELS.broll, basis: `${brollTake.seconds} s × $${PRICES.brollPerSecond}/s`, usd: brollTake.seconds * PRICES.brollPerSecond });
  }
  for (const c of calls) c.usd = round(c.usd);
  return { opts, takes, faceEndpoint, calls, totalUsd: round(calls.reduce((a, c) => a + c.usd, 0)), pricesAsOf: PRICES.asOf };
}

const money = (n) => `$${n.toFixed(2)}`;

export function formatPlan(plan) {
  const w = Math.max(...plan.calls.map((c) => c.what.length));
  const e = Math.max(...plan.calls.map((c) => c.endpoint.length));
  const lines = [
    `Demo preset: ${plan.calls.length} calls to fal.ai${plan.opts.lora ? " (with --lora)" : ""}`,
    "",
    ...plan.calls.map((c) => `  ${c.what.padEnd(w)}  ${c.endpoint.padEnd(e)}  ${money(c.usd).padStart(6)}   ${c.basis}`),
    "",
    `  Estimated total: ${money(plan.totalUsd)} (fal.ai list prices of ${plan.pricesAsOf}; the run records usage.cost where fal.ai reports it)`,
    `  Writes ${OUT_MEDIA}/ and ${OUT_RUN}.`,
  ];
  return lines.join("\n");
}

// ---------------------------------------------------------------------------------------
// Running the plan

/**
 * @typedef {{
 *   run: (endpoint: string, input: Record<string, unknown>) => Promise<{ data: any, requestId: string | null }>,
 *   upload: (bytes: Uint8Array, name: string, type: string) => Promise<string>,
 *   download: (url: string) => Promise<{ bytes: Uint8Array, type: string | null }>,
 *   save: (file: string, bytes: Uint8Array | string) => Promise<void>,
 *   now: () => number,
 *   log?: (line: string) => void,
 * }} Api
 */

const EXT = { "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "audio/mpeg": ".mp3", "audio/wav": ".wav", "video/mp4": ".mp4" };
const extOf = (url, type, fallback) => EXT[type ?? ""] ?? (/\.(jpe?g|png|webp|mp3|wav|mp4)(?:\?|$)/i.exec(url)?.[0].replace(/\?$/, "").toLowerCase().replace(".jpeg", ".jpg") ?? fallback);

/**
 * Runs every call of the plan in order and returns the run (also saved as run.json, last:
 * a run cut short leaves no run.json, so the app never sees a half-made preset).
 * @param {ReturnType<typeof planPreset>} plan
 * @param {Api} api
 * @param {Lib} lib
 */
export async function executePlan(plan, api, lib) {
  const { MODELS, LORA_STEPS, falRequest, readOutput, inputFor, trainingCaption, zipStore, PresetRunSchema, DEMO_DATASET_NAME } = lib;
  const log = api.log ?? (() => {});
  const estimate = Object.fromEntries(plan.calls.map((c) => [c.id, c.usd]));
  const date = new Date(api.now()).toISOString().slice(0, 10);

  /** Downloads a result into public/demo-preset and returns its path from the repo root. */
  const keep = async (url, name, fallbackExt) => {
    const { bytes, type } = await api.download(url);
    const file = `${OUT_MEDIA}/${name}${extOf(url, type, fallbackExt)}`;
    await api.save(file, bytes);
    return file;
  };
  const call = async (id, endpoint, input) => {
    log(`→ ${id}  ${endpoint}`);
    const { data, requestId } = await api.run(endpoint, input);
    return { data, requestId, reported: typeof data?.usage?.cost === "number" ? data.usage.cost : null };
  };
  const provenance = (id, requestId, reported) => ({ requestId, costUsd: reported, estimatedCostUsd: estimate[id] });

  // 1. The face, then the training set, each photo an edit of the face.
  const faceInput = { prompt: FACE_PROMPT, num_images: 1, aspect_ratio: "3:4", resolution: "2K", output_format: "jpeg" };
  const f = await call("face", plan.faceEndpoint, faceInput);
  const faceUrl = f.data?.images?.[0]?.url;
  if (!faceUrl) throw new Error("The face model answered without an image.");
  const faceFile = await keep(faceUrl, "photos/01", ".jpg");
  const photos = [{ id: "01", file: faceFile, prompt: FACE_PROMPT, ...provenance("face", f.requestId, f.reported) }];
  const photoUrl = { "01": faceUrl };
  for (const s of SHOTS) {
    const prompt = shotPrompt(s.shot);
    const r = await call(`photo-${s.id}`, MODELS.stillRefs, { prompt, image_urls: [faceUrl], num_images: 1, aspect_ratio: "3:4", resolution: "2K", output_format: "jpeg" });
    const url = r.data?.images?.[0]?.url;
    if (!url) throw new Error(`Photo ${s.id}: the model answered without an image.`);
    photoUrl[s.id] = url;
    photos.push({ id: s.id, file: await keep(url, `photos/${s.id}`, ".jpg"), prompt, ...provenance(`photo-${s.id}`, r.requestId, r.reported) });
  }

  // What the app's pipeline knows of the twin, with the photos where fal.ai can read them.
  const ctx = {
    referenceUrls: BEST_REFERENCES.map((id) => photoUrl[id]),
    voiceSampleUrl: null,
    loraUrl: null,
    loraTrigger: PERSON.trigger,
    locks: PERSON.identityLocks,
    subject: PERSON.subject,
    voice: { engine: "eleven", voiceId: "Rachel" },
    language: PERSON.language,
    transcribe: false,
  };

  // 2. Optional: the LoRA, trained on the whole set (weights are not shipped).
  let lora = null;
  if (plan.opts.lora) {
    const entries = [];
    for (const p of photos) {
      entries.push({ name: `${p.id}.jpg`, data: (await api.download(photoUrl[p.id])).bytes });
      entries.push({ name: `${p.id}.txt`, data: new TextEncoder().encode(trainingCaption(PERSON.trigger, PERSON.subject, [])) });
    }
    const zipUrl = await api.upload(zipStore(entries), DEMO_DATASET_NAME, "application/zip");
    const req = falRequest({ kind: "lora-train", zipUrl, trigger: PERSON.trigger, steps: LORA_STEPS });
    const started = api.now();
    const r = await call("lora", req.endpoint, req.input);
    ctx.loraUrl = readOutput(req.endpoint, r.data).output.lora?.url ?? null;
    if (!ctx.loraUrl) throw new Error("The trainer answered without weights.");
    lora = {
      endpoint: req.endpoint,
      input: { trigger_phrase: PERSON.trigger, steps: LORA_STEPS },
      queuedToCompletedMinutes: Math.round(((api.now() - started) / 60_000) * 10) / 10,
      weightsShipped: false,
      ...provenance("lora", r.requestId, r.reported),
    };
  }

  // 3. Stills, exactly as the app asks for them.
  const stills = [];
  const stillUrls = {};
  const makeStills = async (id, take, identity, recordedPick) => {
    const input = inputFor("still", { ...take, identity }, ctx, {});
    const req = falRequest(input);
    const r = await call(`still-${id}`, req.endpoint, req.input);
    const urls = readOutput(req.endpoint, r.data).output.images?.map((i) => i.url) ?? [];
    if (urls.length !== input.count) throw new Error(`Stills ${id}: asked for ${input.count}, got ${urls.length}.`);
    stillUrls[id] = urls;
    const files = [];
    for (const [i, u] of urls.entries()) files.push(await keep(u, `stills/${id}-${i + 1}`, ".jpg"));
    stills.push({
      id,
      sceneId: take.sceneId,
      identity,
      endpoint: req.endpoint,
      prompt: req.prompt,
      input: req.input,
      references: identity === "references" ? [...BEST_REFERENCES] : [],
      files,
      recordedPick,
      ...provenance(`still-${id}`, r.requestId, r.reported),
    });
  };
  const studio = plan.takes.find((t) => t.engine === "studio");
  const oneTake = plan.takes.find((t) => t.engine === "one-take");
  const brollTake = plan.takes.find((t) => t.engine === "broll");
  await makeStills("office", studio, "references", 0);
  if (brollTake) await makeStills("cafe", brollTake, "references", 0);
  if (plan.opts.lora) await makeStills("cafe-lora", { ...(brollTake ?? studio), sceneId: "cafe-terrace", stills: 2 }, "lora", null);

  // 4. The voice, then the videos.
  const tts = inputFor("tts", studio, ctx, {});
  const vreq = falRequest(tts);
  const vr = await call("voice", vreq.endpoint, vreq.input);
  const audio = readOutput(vreq.endpoint, vr.data).output.audio;
  const voice = {
    endpoint: vreq.endpoint,
    voice: ctx.voice.voiceId,
    language_code: PERSON.language,
    script: studio.script,
    input: vreq.input,
    file: await keep(audio.url, "voice/studio", ".mp3"),
    durationS: audio.seconds ?? null,
    ...provenance("voice", vr.requestId, vr.reported),
  };

  const talkingVideos = [];
  const film = async (id, kind, take, input, extra) => {
    const req = falRequest(input);
    const r = await call(`video-${id}`, req.endpoint, req.input);
    const video = readOutput(req.endpoint, r.data).output.video;
    talkingVideos.push({
      id,
      kind,
      endpoint: req.endpoint,
      pipeline: extra.pipeline,
      sceneId: take.sceneId,
      from: extra.from,
      references: extra.references,
      prompt: req.prompt,
      script: take.script || null,
      motion: "motion" in input ? input.motion : null,
      seconds: "seconds" in input ? input.seconds : (voice.durationS ?? take.seconds),
      durationS: video.seconds ?? null,
      file: await keep(video.url, `videos/${id}`, ".mp4"),
      input: req.input,
      ...provenance(`video-${id}`, r.requestId, r.reported),
    });
  };
  await film("studio", "lipsync", studio, inputFor("lipsync", studio, ctx, { still: stillUrls.office[0], audio: audio.url }), {
    pipeline: "Studio: still (Nano Banana 3) → voice (ElevenLabs) → lip-sync (HeyGen avatar-6)",
    from: { still: "office", index: 0 },
    references: null,
  });
  await film("one-take", "muse-r2v", oneTake, inputFor("muse-r2v", oneTake, ctx, {}), {
    pipeline: "One take: Muse reference-to-video from the four reference photos, its own voice",
    from: null,
    references: [...BEST_REFERENCES],
  });
  if (brollTake) {
    await film("broll", "broll", brollTake, inputFor("broll", brollTake, ctx, { still: stillUrls.cafe[0] }), {
      pipeline: "B-roll: still (Nano Banana 3) → Kling image-to-video, no sound",
      from: { still: "cafe", index: 0 },
      references: null,
    });
  }

  const entries = [...photos, ...stills, voice, ...talkingVideos, ...(lora ? [lora] : [])];
  const reported = entries.filter((e) => e.costUsd != null);
  const run = {
    note: "The demo preset: a fictional twin and the run that made it. Every face in it is generated; none is a real person. The demo replays this run and nothing else.",
    date,
    generator: "tools/make-demo-preset.mjs",
    pricesAsOf: plan.pricesAsOf,
    fictional: true,
    person: { ...PERSON, identityLocks: [...PERSON.identityLocks] },
    face: { endpoint: plan.faceEndpoint, prompt: FACE_PROMPT, input: faceInput, file: faceFile, ...provenance("face", f.requestId, f.reported) },
    dataset: {
      endpoint: MODELS.stillRefs,
      photos,
      kept: photos.map((p) => p.id),
      rejected: [],
      rejectedWhy: null,
      bestReferences: [...BEST_REFERENCES],
    },
    lora,
    stills,
    voice,
    talkingVideos,
    takes: plan.takes,
    totals: {
      estimatedUsd: round(entries.reduce((a, e) => a + e.estimatedCostUsd, 0)),
      reportedUsd: round(reported.reduce((a, e) => a + e.costUsd, 0)),
      reportedCalls: reported.length,
      calls: entries.length,
    },
    findings: [
      "Generated by pnpm demo:make: the face and every photo are generated.",
      "The generator doesn't run the photo check: the Twin screen measures the set in the browser.",
    ],
    notRecorded: [
      "Transcription: captions use estimated timing.",
      "Voice cloning: the voice is an ElevenLabs preset.",
      "The script writer: the preset's scripts were written by hand.",
      ...(lora ? ["LoRA weights: trained, not shipped; LoRA stills replay, videos from them don't."] : ["Training: made without --lora."]),
    ],
  };
  const parsed = PresetRunSchema.parse(run);
  await api.save(OUT_RUN, JSON.stringify(parsed, null, 2) + "\n");
  log(`✓ ${OUT_RUN}: ${run.totals.calls} calls, estimated ${money(run.totals.estimatedUsd)}, reported ${money(run.totals.reportedUsd)} on ${run.totals.reportedCalls}.`);
  return parsed;
}

// ---------------------------------------------------------------------------------------
// Command line

export function parseArgs(argv) {
  const known = new Set(["--dry-run", "--yes", "--lora", "--no-broll", "--help"]);
  const unknown = argv.filter((a) => !known.has(a));
  if (unknown.length) throw new Error(`Unknown option ${unknown[0]}. Options: --dry-run, --yes, --lora, --no-broll.`);
  return { dryRun: argv.includes("--dry-run"), yes: argv.includes("--yes"), lora: argv.includes("--lora"), broll: !argv.includes("--no-broll"), help: argv.includes("--help") };
}

/** The real API: fal.ai's client, fetch, and the repo's folders. */
async function falApi(root, key, log) {
  const { fal } = await import("@fal-ai/client");
  fal.config({ credentials: key });
  return {
    log,
    now: () => Date.now(),
    run: async (endpoint, input) => {
      const r = await fal.subscribe(endpoint, { input, logs: false });
      return { data: r.data, requestId: r.requestId ?? null };
    },
    upload: (bytes, name, type) => fal.storage.upload(new File([bytes], name, { type })),
    download: async (url) => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Download failed (${res.status}): ${url}`);
      return { bytes: new Uint8Array(await res.arrayBuffer()), type: res.headers.get("content-type")?.split(";")[0] ?? null };
    },
    save: async (file, bytes) => {
      const out = path.join(root, file);
      mkdirSync(path.dirname(out), { recursive: true });
      writeFileSync(out, bytes);
    },
  };
}

/**
 * The app's modules, loaded from src/lib (TypeScript, transpiled on the fly).
 * @typedef {Awaited<ReturnType<typeof loadLib>>} Lib
 */
export async function loadLib() {
  const { registerHooks } = await import("node:module");
  const ts = (await import("typescript")).default;
  registerHooks({
    resolve(specifier, context, next) {
      if (/^\.\.?\//.test(specifier) && context.parentURL?.endsWith(".ts") && !/\.[cm]?[jt]s$/.test(specifier)) return next(`${specifier}.ts`, context);
      return next(specifier, context);
    },
    load(url, context, next) {
      if (!url.startsWith("file:") || !url.endsWith(".ts")) return next(url, context);
      const source = readFileSync(fileURLToPath(url), "utf8");
      const out = ts.transpileModule(source, { fileName: fileURLToPath(url), compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, verbatimModuleSyntax: false } });
      return { format: "module", source: out.outputText, shortCircuit: true };
    },
  });
  const src = (m) => import(new URL(`../src/lib/${m}.ts`, import.meta.url).href);
  const [catalog, costs, duration, falInputs, pipeline, prompts, twin, zip, demo] = await Promise.all(["catalog", "costs", "duration", "fal-inputs", "pipeline", "prompts", "twin", "zip", "demo"].map(src));
  return {
    MODELS: catalog.MODELS,
    PRICES: catalog.PRICES,
    LORA_STEPS: catalog.LORA_STEPS,
    stillLine: costs.stillLine,
    voiceLine: costs.voiceLine,
    trainingEstimate: costs.trainingEstimate,
    estimateSpeech: duration.estimateSpeech,
    stripCues: duration.stripCues,
    falRequest: falInputs.falRequest,
    readOutput: falInputs.readOutput,
    inputFor: pipeline.inputFor,
    DEFAULT_LIPSYNC_MOTION: prompts.DEFAULT_LIPSYNC_MOTION,
    trainingCaption: twin.trainingCaption,
    zipStore: zip.zipStore,
    PresetRunSchema: demo.PresetRunSchema,
    DEMO_DATASET_NAME: demo.DEMO_DATASET_NAME,
  };
}

const HELP = `pnpm demo:make [--dry-run | --yes] [--lora] [--no-broll]

  --dry-run   print the plan and its estimated cost, call nothing
  --yes       generate the preset (needs FAL_KEY; spends about the estimate)
  --lora      also train the LoRA (≈ $6) and make LoRA stills
  --no-broll  skip the Kling b-roll`;

/**
 * @param {string[]} argv
 * @param {{ lib?: Lib, api?: Api, root?: string, env?: Record<string, string | undefined>, out?: (s: string) => void }} deps
 * @returns {Promise<number>} exit code
 */
export async function main(argv, deps = {}) {
  const out = deps.out ?? ((s) => process.stdout.write(s + "\n"));
  let args;
  try {
    args = parseArgs(argv);
  } catch (e) {
    out(e.message);
    return 2;
  }
  if (args.help) {
    out(HELP);
    return 0;
  }
  const lib = deps.lib ?? (await loadLib());
  const plan = planPreset(args, lib);
  out(formatPlan(plan));
  if (args.dryRun) {
    out("\nDry run: nothing was called.");
    return 0;
  }
  if (!args.yes) {
    out(`\nNothing was called. Run again with --yes to generate it (≈ ${money(plan.totalUsd)}).`);
    return 1;
  }
  const root = deps.root ?? process.cwd();
  const env = deps.env ?? process.env;
  // The key comes from the environment; .env.local is read only for a real run.
  if (!env.FAL_KEY && !deps.env && existsSync(path.join(root, ".env.local"))) process.loadEnvFile(path.join(root, ".env.local"));
  const key = env.FAL_KEY;
  if (!key && !deps.api) {
    out("\nFAL_KEY is not set: export it, or put it in .env.local.");
    return 2;
  }
  const api = deps.api ?? (await falApi(root, key, out));
  await executePlan(plan, api, lib);
  out("\nDone. Open the app: Twin → Use demo preset.");
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (e) => {
      process.stderr.write(`${e?.stack ?? e}\n`);
      process.exit(1);
    },
  );
}
