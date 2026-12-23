# Design

Sosie is a creator's studio at night. The video in a phone frame is the subject, and everything else is the room around it.

## World

- **Warm graphite**, not black or blue-black. Panels sit one step above the ground; inputs sit one step below.
- **Paper-white** text in three strengths: `paper` for content, `soft` for explanations, `faint` for metadata. All three pass 4.5:1 on `panel`.
- **One accent: the tally light.** The red of a camera's "recording" lamp is used only for the primary action on a screen and for live states (a take shooting, a training running). It never decorates.
- **The phone frame is centred** on Shoot and holds the video at 9:16 with the platform's UI drawn over it. That UI is generic shapes, not the apps' artwork, placed inside `platform.chrome` rects. The safe-zone tests check those same rects.

## Tokens (`src/app/globals.css`)

| Token | Value | Use |
|---|---|---|
| `ground` | `#1b1917` | page |
| `panel` / `raised` / `sunk` | `#23201d` / `#2c2825` / `#151412` | cards / chips, selected rows / inputs, inset boxes |
| `line` / `line-strong` | `#3a3531` / `#574f48` | separators / control borders |
| `paper` / `soft` / `faint` | `#f3eee6` / `#c7bfb3` / `#a0968a` | text |
| `tally` (+ `-hover`, `-hot`, `-text`) | `#d9362b` … | primary action, live states |
| `match` | `#6fcf97` | likeness: your face |
| `drift` | `#f2b84b` | likeness: not clearly you (the token keeps its old name); also warnings, held takes, blockers |
| `none` | `#9eabc2` | likeness: no face (hatched as well) |
| `several` | `#c7a2f5` | likeness: several faces, and nothing else |

The four likeness colours are told apart under common colour-vision deficiencies and always come with a word or an icon.

## States that carry meaning

- **Rejected photo.** An inverted chip (`paper` on `ground`) with a "ban" icon, and a grey-scaled photo. It is deliberately not a likeness colour: violet means "several faces" and nothing else.
- **Excluded still.** The still is crossed out with a ban icon and line-through, and gives its reason in a few words ("Not clearly you", "2 faces", "No face"); the score sits next to the still's number.
- **Held take.** The status pill is in `drift`. The queue line reads "Held: $X not spent", the skipped step is struck through in the cost list ("not paid"), and the week's ledger counts it under *Not spent* (in `match`).
- **The week's ledger.** On Script and at the top of the Shoot queue: three mono figures, *Spent*, *Not spent*, *Left of $cap* (or *Over $cap* in `drift`). A "Where it went" disclosure lists each take with its steps and models, earlier shots, money held for a pick, removed takes, and the price book. It replaces the avoided-spend counter; no new colour, no chart.
- **Your pick.** The status pill is outlined in `paper`: a human decision is due, nothing failed and nothing is live, so it is neither `drift` nor `tally`. On Shoot, the stills **replace the phone** in the monitor while the take waits (no extra panel, nothing laid over the images): a headline naming the refusal that matters, the stills as a radio group (each with its score, "Recommended" or its reason for being crossed out, under the image), then the one primary (`tally`) "Film #k · ≈$X" at full width, and "Re-roll stills · ≈$Y" and a ghost "Drop the take · ≈$X not spent" side by side (they wrap, their labels don't). In the demo, a still the run never animated is disabled with the run's own reason, before any click. At 1440×900 and 390×844, Film is on screen without scrolling (e2e-checked); on mobile, picking a take in the queue scrolls the monitor into view.
- **Disabled primary.** A primary button that can't be used is neutral (`raised` fill, `line-strong` border, `soft` text), never a faded red: red means "you can do this".
- **Edited since shot.** A `drift` pill and box on a shot take whose fingerprint changed: the video shown is of the previous version. The only fix offered is *Reshoot · pays again ≈$X*.
- **Reshoot.** The only paid button that asks. It opens inline (no modal) into one sentence ("Pays ≈$X again, replaces …"), a primary "Reshoot, pay again" (focused) and a ghost "Keep it".
- **Over the cap.** The cap is a budget for the week ("Weekly cap"). A take the batch won't start is greyed with its title struck through: the first one says "would go over your cap: not started", the ones after it "not reached: the batch stops before Tue". The shoot button says "Shoot n of m · ≈$X (cap $Y)", or, disabled, "Over your cap: ≈$X left of $Y" once the week has spent it.
- **Waiting on you.** On Script, the line above the takes reads "1 waiting for your pick · 1 edited since shot"; each part is a link that opens that take on Shoot. It replaces the "N takes to shoot" line rather than adding one.
- **Blocked take** (unrecorded in the demo, or no face reference yet). A `drift`-bordered box with the reason and, when one exists, a single repair button. Shoot stays disabled while the cause stands.
- **Still running at fal.ai.** A neutral box with the request id and "Check again" / "Resume". It is never red, because nothing failed.
- **Engines.** Each engine card carries a name that says what differs, one short summary and the models it calls. No adjectives, no "most" or "best": the choice stays yours.
- **The likeness line.** Twin shows the line with one sentence on what it means ("A face scoring at or above this line is read as you…"); on Shoot the strip's header reads "median 0.77 · line 0.55" and the same sentence is the tooltip. There is no calibration page.
- **Prices.** Every total names its price book and date: "Estimated at fal.ai list prices, 22 Dec 2026".

## Drift inspector

Under the likeness strip, each flagged span is a button. It opens a panel with one row per flagged frame:

- the face crop, with a border in its verdict colour, and its time;
- the closest reference photo, with a `match` border, cropped on the face;
- the score against the line (three decimals, so 0.547 never reads "0.55 < 0.55"), the verdict, and the closest photo's own score.

## Type and motion

- UI type is Bricolage Grotesque. Numbers (timecodes, costs, scores) are JetBrains Mono, with the `.num` class. Both are self-hosted by `next/font`.
- Motion is the tally pulse and the caption pop only. Both are off under `prefers-reduced-motion`.
- Focus is a visible outline on every control.

## Layout

- Desktop: Twin and Script are two columns; Shoot has three (queue, phone and likeness, details).
- At 390 px, everything stacks in one column with no horizontal scroll; the e2e checks `scrollWidth === clientWidth` on each screen. Card headers wrap their actions under the title rather than overflowing.
- The app opens on the home page (the bare address, no stepper): a title ("Your twin"), one dashed drop zone ("Add your photos" · "8–20 photos · checked in your browser"), and one button under it: "Use demo preset" (disabled with "Demo preset not generated yet · `pnpm demo:make`" until it exists). Both lead to step 1. A twin already in this browser adds "Continue with your twin · n photos". At 390 × 844 the drop zone fits without scrolling (e2e-checked).
- **The stepper.** Three steps in the header, numbered: Twin, Script, Shoot, joined by a line. The current step's number is a `paper` disc; a step behind you shows a `match` check (Twin only once the twin is ready); the others are outlined. On a phone only the current step keeps its label.
- **Back and next.** Every step ends with a bar that stays at the foot of the screen: the step before on the left as a ghost button (Home, before Twin), and "Next: Script" / "Next: Shoot" on the right, the one `paper`-white button of the page (the `forward` variant: it moves on, it never pays, so it isn't `tally`). While the twin isn't ready the button is disabled and the reason sits next to it ("Add your photos first", "Checking your photos…", "Your twin isn't ready yet"). Script and Shoot, opened anyway, are one card with that title and "Go to Twin".
- **One place to pay.** Script only writes and prices: it has no Shoot button. Every generation starts on Shoot ("Shoot · ≈$X" for the take on screen, "Shoot n remaining" for the queue), the same way for every engine.
- **References pick themselves.** Once every photo is checked, the four references are chosen (sharpest, most frontal) without a click. Stars still toggle them by hand, and "Re-pick references" chooses again; a set emptied by hand is left empty.
- **Use demo preset** is on the home page and at the top of Twin. Each click fills the twin with the preset as it ships: what the demo held before is dropped; your own twin is kept apart and comes back from the home page. There is no Reset and no "exit": the way out of any step is the step before it, or Home.
- **Header.** Logo (home), the stepper, then two labelled ghost buttons: "Library" (opens the folder where every finished video is copied, on the machine that runs Sosie) and "fal.ai key".
- **Platforms** are a preview choice on Shoot only ("Preview on": TikTok, Reels, Shorts). A take has no platforms of its own; captions sit in the area safe on all three.
- The preset says so in one line, in the header: "Demo preset · replayed · nothing is billed". Its twin is named and pilled "Fictional · generated". A `SOSIE_MOCK=1` server says "Demo server · replays the preset only" on your own twin.
- Copy is the strict minimum: short titles, verb + object buttons, 1–4 word verdicts, one line at most; detail goes in a tooltip.
- Pills never wrap (`whitespace-nowrap`, `shrink-0`); the row around them does.
- The drawn Reels and Shorts handle rows keep a gap between the name and "Follow"/"Subscribe"; the e2e checks their boxes don't overlap.
