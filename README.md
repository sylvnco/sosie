# Sosie

**An AI twin for short-form video.** Give it 8 to 20 photos of one person and a script; it films that person saying it, vertical, for TikTok, Reels and Shorts, then checks frame by frame that the face in the video is still the same one.

Sosie is a technical demo: a Next.js app on top of [fal.ai](https://fal.ai) models, with a face model that runs in the browser. There is no database and no account.

```bash
pnpm install           # also copies the face model into public/vendor (postinstall)
pnpm dev               # http://localhost:3000
```

Generating anything needs a fal.ai key, pasted in the app ("fal.ai key", in the header). Everything before that (the photo check, writing a script by hand, the cost estimates) works without one.

## The flow

The app opens on a home page: add your photos, or load the **demo preset**, a fictional person whose 12 photos are generated. Then three steps, in order, with a stepper in the header and a back / next bar at the foot of each step.

1. **Twin.** Each photo is checked in the browser before anything is uploaded or paid for: one face, face size, sharpness, resolution, near-duplicates, and the variety a twin needs (frontal, three-quarter, profile; close-up and full body). Each photo is *kept*, *warned* or *rejected* with the reason, and the set says what is missing. Once the check has run, the four best photos (sharp, frontal, close) are picked as references; you can change them. Identity locks ("small mole above the left lip") are restated in every prompt. A voice memo is optional.
2. **Script.** Write it, or have an LLM write it from a topic. A live estimate says how long it takes to say and warns when it is too long for the engine. Each take shows its estimated cost. Nothing is generated from this step.
3. **Shoot.** The only place generation starts. Each take is filmed, shown in a phone frame with captions, and checked for likeness. The preview switches between TikTok, Reels and Shorts to show each app's interface over the same clip. Download the mp4 and the post caption; captions are drawn over the preview, not burned into the file.

Every video fal.ai returns is also copied into a `library/` folder next to the app (not versioned), even when a later step of its take failed. **Library**, in the header, opens that folder.

## Engines

Each engine is named after what sets it apart: whether you choose the image, and where the speech comes from.

| Engine | Steps and models |
|---|---|
| **Direct, voice by the video model** (default) | Muse Video 2 reference-to-video, from the reference photos; it makes the voice itself and may stray from the script |
| **Your image, voice by the video model** | Stills (Nano Banana 3, or a FLUX LoRA) → *your pick* → Muse Video 2 image-to-video, which makes the voice itself |
| **Your image, script word for word** | Stills → *your pick* → voice (ElevenLabs v4, or MiniMax for a cloned voice) → HeyGen Avatar 6 lip-sync |
| **Silent clip, no speech** | Still → Kling 3 Pro, no sound |

In the code they are `one-take`, `one-take-still`, `studio` and `broll`.

The two "your image" engines stop after the stills so you choose one before the video is paid for; "Auto-film when the check passes" skips that stop.

The twin itself has two identity engines: **reference photos** (the default, nothing to pay upfront) and a **trained model**, a FLUX LoRA trained on the photos.

## The likeness check

Every half second of a generated clip, the browser finds the face and computes an identity embedding ([Human](https://github.com/vladmandic/human)'s FaceRes), then compares it with the average of the reference photos (cosine similarity, 0 to 1). A frame at or above the line is read as the same person; the strip under the video shows every frame, and a flagged span can be opened to see the frames. Generated stills get the same score before any video is paid for: if none passes, the take is held and the video step is never submitted.

The default line is **0.55**. It was set empirically on a small sample (one person's photos, four strangers), so it is a guide to which frames to look at, not a biometric guarantee: a lookalike would pass, and a covered face can score like someone else. When a set of photos disagrees with itself, the line is lowered for that twin, never below 0.47.

## Costs

Prices are shown before anything is paid.

- An amount prefixed with **≈** is an estimate: a unit price from the price book (`PRICES` in `src/lib/catalog.ts`, fal.ai list prices read on 22 Dec 2026) times the quantity asked for.
- An amount without it is the cost fal.ai reported for that call.

Nothing updates the price book: fal.ai's own billing is the reference. A weekly cap stops a batch before the take that would cross it, and a job already submitted is polled again after a reload rather than paid twice.

| Step | Model | Price book |
|---|---|---|
| Still from the photos | `google/nano-banana-3/edit` | $0.13 per image |
| Still from a trained model | `fal-ai/flux-lora` | $0.035 per megapixel |
| Video with voice | `meta/muse-video-2/reference-to-video`, `/image-to-video` | $0.08 per second |
| Voice, preset | `elevenlabs/tts/eleven-v4` | $0.08 per 1000 characters |
| Voice, cloned | `fal-ai/minimax/speech-2.8-hd` | $0.10 per 1000 characters |
| Lip-sync | `heygen/avatar-6/image-to-video` | $0.10 per second |
| Silent clip | `fal-ai/kling-video/v3/pro/image-to-video` | $0.112 per second |
| Word timings for captions | `fal-ai/elevenlabs/speech-to-text/scribe-v2` | $0.008 per minute |
| Train a model | `fal-ai/flux-lora-portrait-trainer` | $0.024 per 10 steps |
| Clone a voice | `fal-ai/minimax/voice-clone` | $1.50 |
| Write a script | `openrouter/router` (`google/gemini-3.8-flash`) | per token |

## The demo preset

The repo ships 12 generated photos of a fictional woman (`public/demo-preset/photos/`, prompts and costs in `demo/preset/photos.json`). "Use demo preset" opens her as a twin, replacing whatever the demo held: the photo check runs on her photos in your browser, and shooting waits for a fal.ai key, then runs for real.

`pnpm demo:make` can also generate a full recorded run (`demo/preset/run.json`) that the app then replays without billing anything; `pnpm demo:make --dry-run` prints the plan and its estimated cost. `pnpm dev:mock` starts a server that only replays that run.

## Keys and data

- **The fal.ai key** pasted in the app stays in the browser (`localStorage`) and is sent with each request as `x-fal-key`; the server does not store it. The server's own `FAL_KEY` is used only when `SOSIE_ALLOW_SERVER_KEY=1`, which `pnpm dev` sets for local use.
- **Photos** are analysed in the browser. Only the reference photos are uploaded to fal.ai, at the first shoot.
- **The twin and the takes** live in `localStorage`.
- The server validates every job with zod and only accepts media URLs on fal.ai's CDN.

This is a demo meant to run on your own machine; it is not hardened for public hosting.

## Development

```bash
pnpm lint && pnpm typecheck && pnpm test && pnpm build
pnpm e2e               # Playwright: the empty app and the demo preset, with the real face model
```

Next.js 16 (App Router, Cache Components), React 19, TypeScript strict, Tailwind 4, zod, `@fal-ai/client` on the server only.

```
src/lib/            pure logic, tested with vitest
  photo-gate.ts       rules for a photo and a set
  likeness.ts         cosine, centroid, per-frame verdicts, the twin's own line
  face.ts             the face model in the browser
  catalog.ts          engines, models, scenes, the price book
  costs.ts, ledger.ts estimates line by line; the week's spend
  pipeline.ts         a take's steps and a batch (spend gate, resume, weekly cap)
  takes.ts, twin.ts   what is stored, validated on read
  prompts.ts          prompts built from choices
  fal-inputs.ts       Sosie's jobs to each model's fields
  captions.ts         word timings to on-screen cues
  library.ts          the library folder
  demo.ts, mock.ts    the recorded run and its replay
src/app/api/        upload, jobs (submit / status / cancel), script, config, library
src/components/     Home, Twin, Script, Shoot screens; phone frame; likeness strip
e2e/                Playwright
tools/              make-demo-preset, capture, copy-vendor
```

Design rules are in [DESIGN.md](DESIGN.md).

## Limits

- The likeness line rests on a small sample; see above.
- Captions on the two "voice by the video model" engines use timings estimated from the script, not a transcription.
- Photos added from disk are not kept across a reload; the demo preset's are.
- Safe areas approximate each app's current layout.
- One speaker per clip; no music, no editing between takes.

## License

MIT, see [LICENSE](LICENSE). The demo preset's person is fictional: every photo of her is generated.
