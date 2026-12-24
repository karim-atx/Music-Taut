# Taut: project plan

How the app works now, what is still to be built, and the decisions behind both. History, round-by-round measurements and QA reviews are in [docs/history/](history/README.md). Values match the code (`src/gestures/config.ts` `GESTURES`, `src/tracking/config.ts` `TRACKING`); if they disagree, the code is what runs and this file needs fixing.

## Concept and brand

Taut is a browser app for laptops, desktops and phones. The webcam tracks both hands: pinch with both hands to pull a glowing string out of thin air, then flick it to play it like a string instrument. Everything runs on your device; no video leaves the browser.

**Core loop:** pinch with both hands → stretch → let go to pin → flick to play. The instrument comes from the palette (default) or the fingers you pinch; the style from how many fingers (Phase 1b); the pitch from the length; volume and tone from the flick.

- **Name:** Taut, a string under tension. **Tagline:** *Pull music out of thin air.*
- **Logo:** a beamed note (♫) on a cream tile with a thick ink border; two corporate-Memphis hands (lilac, peach) each pinch a note head, pulling the beam, a glowing gold string, taut. Confetti in the corners (not on the favicon). Wordmark: lowercase monoline "taut", one glowing string forming both t crossbars and resting on the a and u like a string over a bridge. Files: `docs/images/logo.svg`; in `public/`: `favicon.svg`, `icon.svg`, `wordmark.svg` (dark backgrounds), `wordmark-light.svg` (light).
- **Look:** a calm, dimmed and desaturated camera view framed by playful Memphis controls, so the neon strings and fingertips carry the colour.

**Art direction: Memphis and corporate Memphis** (everything except strings and the tracking overlay):
- **Colour:** Cobalt #3D5AFE, Coral #FF6B5B, Sun #FFC93C, Mint #22C3A6, Lilac #9B7BFF, Pink #FF8FB8 on Paper #FFF4E2 (light) or deep indigo #15132B (dark), Ink #1D1B3A outlines.
- **Shapes:** 2–3 px ink outlines, rounded corners, a hard offset shadow in an accent colour; a selected instrument chip fills with its colour.
- **Confetti** (squiggles, zigzags, triangles, rings, half circles, dot grids, plus signs) only at the edges of the camera view.
- **People:** flat figures, small heads, long limbs, non-realistic skin (lilac, peach, brown), usually stretching a glowing string.
- **Type:** Space Grotesk Bold (headings, buttons), Inter (body), JetBrains Mono (note readouts); all free.
- **Illustrations** (`public/illustrations/`, WebP, under 100 KB each): `welcome-hero`; `step-pinch`, `step-stretch`, `step-flick` (step cards, help); `problem-camera-blocked`, `problem-too-dark`, `problem-show-hands`; `people-lineup` (help, about); `readme-banner` (README, social preview).

**Camera-view and string tokens.** Dark: background deep indigo #15132B (behind the camera image), Surface #111119, Line #24242F, Ink #F4F2EC, Muted #9C99AA, Core #FFF8E7 (white-hot string centre), Record #FF3B30. Light: background Paper #FFF4E2, Surface #FFFFFF, Line #DEDCD5, Ink #16161D, Muted #5F5C70, Record #E5281E; deeper strings, softer glow, no white core. Panels and buttons use the Memphis palette. Colours are automatic (the device's), light or dark, chosen in Settings (localStorage `taut.theme`): `data-theme` on `<html>` drives the styles, the canvas, the browser's bars and the landing page. `public/theme.js` sets it before the first paint, `src/ui/theme.ts` after that. The six instrument colours (instrument table) share one lightness and glow recipe, so none looks louder.

## Site and hosting

- **Landing page at `/`** (`landing/index.html`, `src/landing/`): a string held by two cartoon hands to flick and stretch, all six instruments in the app's own sound and colours, "Meet the strings" characters that sing when swept, the three moves, a privacy section, and links (app, source, Atraxia, Buy Me a Coffee); light and dark, reduced motion, keyboard control. **The app is at `/play/`**; old links with options (`/?dev=1`) redirect to `/play/?dev=1`.
- **The journey** (`src/landing/journey.ts`): scrolling carries one string through all five sections. The hands let go and it fans out into the six strings; the colour fields lift like a curtain and the guitar's string becomes the washing line for the three moves; the line curls into a lens whose six-coloured shutter opens on the privacy section; the hands pull up the last section by its edge, which ends as a string to play. All sections are layers in a window that stays put (`#view`), so the page never jumps. Reduced motion, and windows too small for a whole section, get the plain page.
- **Source:** the app keeps the root `index.html` (so `npm run dev` opens the app at the root, the landing page at `/landing/`); the build moves each page to its address (`vite.config.ts`, `landingAtRoot`).
- **Hosting:** the live site is https://taut.atraxia.org (Cloudflare Pages, from `main`). GitHub Pages also serves it at `https://karim-atx.github.io/Music-Taut/`, deployed from `main` (`.github/workflows/deploy.yml`), so `vite.config.ts` sets `base: '/Music-Taut/'` (without it nothing loads). Cloudflare Pages builds every pushed branch at `https://<branch>.taut-dki.pages.dev/` (site root, its own build settings) for testing by hand.
- **Offline** (`src/offline`): once hand tracking has loaded in the app, a service worker stores what playing needs (about 27 MB: the module wasm, both models, code, fonts, pictures), so Taut opens and plays without internet, on the home screen too. The landing page alone stores nothing. **Nobody can get stuck on an old version:** pages always come from the network when there is one; only files whose address names their content (`assets/…-hash`, wasm and models with `?v=hash`, `src/tracking/files.ts`) come from the store; the stored pages change only once every file of the new version is stored, so offline there is always one complete version. The big files are fetched again only when they change. Failures (private browsing, no space) change nothing. Not in dev. `?offline=0` on the app's address removes it from a device. To withdraw it for everyone, publish a `sw.js` that unregisters itself (never just delete the file). Browsers may clear it after long disuse (Safari after about a week without a visit); the next online visit stores it again.
- **Download:** the build has the models only packed (`.task.gz`, a quarter smaller; hosts do not compress them), one wasm build for the workers and the page, and fonts only as `.woff2` (the site is 27 MB); the models load alongside the wasm: first start 10.3 MB instead of 12.4, about 1 s sooner at 20 Mbit/s; from the stored copy about 0.6 s of loading instead of 4.5.
- **No third-party requests:** a Content-Security-Policy (`vite.config.ts`) allows only this site. It matters: MediaPipe 1.4.0's built-in logger posts to Google every 60 s, and `connect-src 'self'` blocks it.

## Tech stack and architecture

| Layer | Choice | Why |
| --- | --- | --- |
| Hand tracking | MediaPipe Hand Landmarker (`@mediapipe/tasks-vision`), VIDEO mode, GPU with CPU fallback | 21 points per hand in the image and in metres |
| People | Pose Landmarker lite, only to tell people apart | finds bodies whichever way palms face |
| Frame timing | `requestVideoFrameCallback` per camera frame; `requestAnimationFrame` draws | Chrome 83+, Safari 15.4+, Firefox 132+ |
| Threading | hands in a Web Worker, pose in a second worker; main-thread fallback | detection blocks the UI thread; pose with hands delayed hand results |
| Rendering | Canvas 2D (PixiJS only if glow gets slow) | |
| Audio | Web Audio, one AudioWorklet, Extended Karplus–Strong | Sound design |
| UI | plain TypeScript DOM | small download for phones |
| Model and wasm | bundled in `public/models`, `public/wasm` (SIMD build only), fetched at build by `scripts/fetch-mediapipe.mjs` | no CDN, so "nothing leaves your device" is true |
| Person outline (planned) | MediaPipe selfie segmenter, optional, off on phones | wrong GPU results on iOS Safari (MediaPipe issue 6142) |

**Code layout.** `src/gestures` and `src/model` are pure logic (landmark frames in, events such as `StringCreated` and `Pluck` out; no DOM, camera, canvas or audio), so they are tested without hardware; `tests/unit/pureLogic.test.ts` enforces it. Others: `src/camera`, `src/tracking` (MediaPipe adapter, smoothing, identity, tiers), `src/audio` (tested with `OfflineAudioContext`), `src/render`, `src/ui`, `src/dev` (recorder, replayer, decision log, overlay, guided tests), `src/landing`, `src/record` (videos).

**Frame pipeline**
1. Camera frame → Hand Landmarker in the worker, one frame at a time (frames arriving while busy are skipped, never queued). Pose runs in its own worker on its own schedule.
2. Identity: detections are matched to the previous hands by position (Which hand is which).
3. Two One Euro filters: **contact** landmarks (2.5 Hz, beta 20) for the pinch classifier, so contact isn't delayed; **display** landmarks (1.5 Hz, beta 20; beta 30 in the low tier) for the skeleton, pick and plucking. Speed is measured against the hand's size (`handGain`), so small hands and upright pictures don't lag.
4. Gesture engine → events. Steps 2–4 are one object, `PlayPipeline` (`src/gestures/pipeline.ts`), shared by live play, replays, the decision log and offline tests, so they can't drift apart. Drawing reads hands via `HandPersistence.view()`, which never changes tracking state.
5. Strings update, audio plays, the renderer draws every animation frame.
6. **Glide** (`src/render/glide.ts`): detections come 10–30 times a second, the screen draws 60. Hands and held strings are drawn between detections on along the way they go (from 0.2 hand sizes per second, in full from 1; at most 130 ms ahead), and follow each new one like a critically damped spring (20 ms), so place and speed never jump. A let-go end slides to its pin. Only for the picture and the video: gestures, plucks and notes read the detections. On a real player's clip at 66 ms a detection, the jump from picture to picture fell from 8.7 to 1.0% of a hand (80th percentile) and the drawn hand is 7.1% of a hand from the real one instead of 10.0%.

## Hand tracking

**Tracking configuration** (`src/tracking/config.ts`): MediaPipe's own settings (detection, presence and tracking 0.5; VIDEO mode; 2 hands for one person), short coasting (3 frames or 200 ms, whichever is longer, at most 400 ms), the display filter, plus five additions that cost no smoothness: duplicate dropping, the left/right tie-break, motion-aware coasting, plausibility and the pinch edge cut-off.
- **Tried, left out and removed from the code** (measured; see history): re-find crops, pose seeds and the zoom crop made most phantom hands and took a fifth of the phone's time; bad-frame rejection dropped real hands; longer coasting for every hand raised the phone's wrong-finger rate; the hidden-finger hold gained nothing; drawing every hand ahead of its detections made still hands jitter (the glide below pushes only moving ones); lowered thresholds can only be judged live; confirmation delays new hands.

**Phantom hands** (rules, when on). *Duplicates:* a detection mostly inside or on top of another hand (average landmark distance under 0.25 hand sizes, or its box mostly inside a larger one) is dropped before matching, keeping the larger; no new hand starts within half a hand size of a matched wrist. *Plausibility* (new hands until confirmed): at least 7% of the image's shorter side, at least 40% of another confirmed hand's size, and, when a pose result is under 400 ms old, near one of that person's hands or wrists (1 hand size, growing with the result's age, at least 15% of the image). *Confirmation* (off): shown after 3 detections in a row, or at once if found within 1.5 s and 1.5 hand sizes of where a confirmed hand was lost.

**Coasting and fast moves.** A briefly lost hand coasts (kept, drawn fading) for the short window. A hand lost while fast (palm speed at least 1 hand size/s as a peak decaying over 250 ms; seen in 4+ frames) coasts up to 650 ms along a path decaying with a 100 ms time constant, and that path keeps plucking. A hand found within 1.5 hand sizes of its prediction (plus half the distance it could travel; at most 3 hand sizes and 45% of the image) keeps its id, pinch, pointing and person. Coasting hands never start pinches and keep the one they hold.

**Which hand is which.** By position, frame to frame, one-to-one: a tracked hand gets its own detection first, and a lost hand never takes a detection a tracked hand is nearer to. MediaPipe's left/right label assumes a mirrored image, so it never decides alone; it only breaks ties: when a detection is about as near to two hands (within 0.5 of the matching cost), a hand with a confident smoothed vote (|vote| ≥ 2.5) is less likely to take a detection confidently (score ≥ 0.85) labelled the other way.

*One agreed exception:* palm vs back. A right hand palm-on has the outline of a left hand back-on, so pinch detection combines the label with the direction the palm triangle turns in the image (both flip with mirroring, so the result doesn't depend on it). Never used for instruments, mappings or people. **Orientation guards** (`GESTURES.pinch.orientation`, `handPose.ts`):
- **Label lock:** after 5 confident labels (≥ 0.9), changed only after 1 s of confident contrary labels; reset after coasting.
- **Same label on one player's two hands** (one person, similar sizes): the hand further right in the image is "Left" (mirrored); nothing changes under 0.15 of the image apart.
- **Palm↔back jump guard: tried, removed.** It helped palm/back on the Angles test but cost pinch recall (finger-pair laptop palm-on 86 → 78%, picker 93 → 87%).
- Flipped skeletons are still drawn as returned; the fix is a pose-based palm/back check (to build).

**Several people: the main player.** Only the main player's hands make, pin and pluck strings; others are drawn faded grey and do nothing.
- **One person unless a second body is confirmed** (more than one body in a pose result within 2.5 s); otherwise every hand, even a third, belongs to one person with one id all session. With one person the tracker looks for 2 hands (MediaPipe then skips its palm detector); with a second body, and 5 s after, up to 6.
- **Pose timing:** searching (fewer than 2 hands) and the second-person check run at the slower of the profile's schedule (2 s in `new`) and the tier's; 5 per second while more than 2 hands are in view; never alongside a hand detection.
- **Whose hands:** nearest pose wrist within 2.5 palm lengths; a pose result belongs to whoever owns the hands at its wrists; hands keep their person between results; a new hand pairs by position, closest first, within 9 palm lengths. Recordings save pose results, so replays group people the same way.
- **Main player:** the first person to pinch; a "Main player" tag shows when someone else is in view. **Switch** by tapping another person or **Switch player** (2+ people; cycles left to right): strings clear, sound fades, pinches reset; with strings on screen it asks "Switch to this player? Your strings will be cleared." **Leaving:** out of view 3 s → no longer main, strings stay; the next to pinch takes over (asked if strings are on screen, auto after 8 s; "Keep strings" keeps them). The same person returning is never asked. With strings on screen already (a song, drawn by touch, or after the player left) the only person in view plays at once, without a pinch, until somebody pinches. (One body in view always counts as the same person.)

**Hints** (each Memphis-styled, under the top bar)
- **"Move your hand back a little":** a hand's larger side over 50% of the image's short side or 60% of its area, or a big hand (over 35%) lost and not found; at the image edge (4+ landmarks within 2%) only if over 35%. Shows after 250 ms, hides after 1 s.
- **"Come a bit closer":** a body but no hand for 2 s, or every hand tiny (under 15% of the frame on laptops, 10% on phones) for 1.5 s; hides 0.8 s after.
- **"Looking for your hands…"** with dashed hand outlines until the first hand; kept below the other hints.
- **"Your camera is slowing down — try more light":** under 15 camera fps for 3 s; hides after 2 s at 15+.
- **Side-on hint** (`sideHint.ts`), "Turn your palm a little towards the camera" for 4 s: after 2 side-on near misses in a row (a score reaching 0.3 without a pinch, then under 60% of its peak or up 2.5 s); at most once every 3 minutes; never with the distance hints.
- **Far hands** (1.5–2 m, hands 10–15% of the frame) are found but their pinches are too coarse to see; a zoomed-in crop couldn't fix that, more pixels can (Camera, Far players). **Close range** (hands over about half the frame) is messaged, not fixed.

**Upright and sideways are alike:** every limit on a hand's size is a share of the picture's shorter side. Against the height (until December 2026) an upright phone dropped the hands of a player about 2 m away as phantoms and switched the camera to the larger picture, which stops it for a moment, at a normal distance (`tests/unit/upright.test.ts`).

**Camera.** Front camera, 1280×720 in every tier (upright phones 960×1280, 3:4: front cameras are 4:3, and 9:16 would cut a quarter of the sensor's width, which upright is what both hands need), falling back to 640×480; 60 fps asked on laptops and desktops, 30 on phones (power and heat) (MediaPipe shrinks every frame to 192–224 px, so less resolution saves nothing). The `<video>` is hidden visually, not `display:none` (Safari may stop presenting frames). Phones and tablets, where offered: continuous focus and at least 24 fps against motion blur, undone if the picture goes dark (median of 5 samples under 0.3 and down 25%, rechecked after 2 s); laptop cameras are only read. **Several cameras** (`listCameras`, `startCamera`, `src/ui/cameraPicker.ts`): with more than one, Settings has a Camera list, also while playing. The old camera is turned off before the new one starts (phones can't run two), hands and people start over, strings and undo stay where they are on screen. The choice is remembered (`taut.camera`); one that is gone means the front camera, quietly. If the new one can't start, the one before comes back: "That camera could not start, so the one before is back". A back camera (`facingMode`, else its name) is not mirrored anywhere: picture, hands, strings, taps, pan. No switching during a recording of landmarks, which needs one camera all through. **Far players** (`farSize.ts`): when the largest hand stays under 15% of the picture's height for 4 s, the camera gives 25 fps or more and the tier is not low, the picture goes to 1920×1080 (upright 1440×1920); back to the usual size when a hand is over 22% for 6 s, the camera falls under 25 fps, or the tier drops to low. Once up and once down per camera start; never during a video, a test, a string being pulled or within 1.5 s of a flick; not on cameras already lowered or without the size, and undone if the camera shows another part of the view (strings would move). It waits its turn with rotations and keeps the focus settings. On rotation the running camera gets the matching aspect (`applyConstraints`), no restart; rotations queue and the newest wins. Phones read an upright request in two ways, so an image that comes back the other way round is asked for once more with width and height swapped (`swapAxes`); later settings always repeat the size request. Capabilities and settings are saved in recordings.

**When something fails.** Hand tracking that cannot load never leaves the camera on, and "Try again" loads it again. A camera that stops by itself (unplugged, taken by another app) brings back the start card: "The camera stopped", with Start camera to turn it back on (pinned strings kept). A paused picture plays again on return. Sound suspended while away (iPhone: also "interrupted" by a call) resumes when the page comes back or on any tap; still off after 1.5 s, "Tap or click anywhere to turn the sound back on" shows (`src/ui/soundHint.ts`). One failed frame never stops tracking (main thread too: the frame loop asks for the next frame first). A pose model that cannot load is not asked again (no more pose frames; hands are grouped by position); one failed pose frame changes nothing.

**Capability tiers** (`src/tracking/tiers.ts`, `deviceInfo.ts`)

| tier | chosen when | worker time per frame (first measurement) | pose search / census | display filter | drawing | glow |
|---|---|---|---|---|---|---|
| high | desktop or laptop, not weak | under 40 ms | 250 ms / 1 s | 1.5 Hz / beta 20 | 60 fps | yes |
| medium | phone or tablet; weak desktop | under 80 ms | 2 s / 4 s | 1.5 Hz / beta 20 | 60 fps | yes |
| low | CPU delegate or software GPU; weak phone | slower | 4 s / 8 s | 1.5 Hz / beta 30 | 30 fps | single halo, no blur |

- **Weak:** 3 GB of memory or less; on desktops also 2 cores or fewer. Android tablets (touch, no fine pointer) count as phones.
- **At run time** (`TierController`): set from the median worker time of the first 20 results with a hand in view, which is also the ceiling. Then the last 5 s median is compared with a reference **per hand count** (0/1/2; each from its first 60 results or 30 s), so a second hand isn't read as slowing down: 1.5× → one tier down; all under 1.2× for 60 s → one up; 10 s minimum between changes. **Heat:** Compute Pressure (Chromium) "serious" → one down, "critical" → low.
- **Slow device message:** only while two hands are tracked, under 12 updates a second for 15 s (after the tiers have had time to help): "Hand tracking is a little slow on this device, so quick flicks may be missed. Closing other apps and tabs can help." Shown for 8 s, once per visit (`src/tracking/slowHint.ts`); never with the slow-camera message.
- Dev: `?tier=` fixes the tier (fix it when comparing two versions); `?detectfps=N` caps detections per second for a heat A/B (not default until checked live).

## Gesture system

A new string is made only when **both hands pinch at the same time**; one-hand gestures are tools for strings already on screen. This keeps drawing and editing apart. **Grammar: pinch = choose, point = play.**

**Pointing** (`point.ts`, world landmarks, any angle): index straight (most bent joint under 50°, knuckle under 45°; MediaPipe reads straight as 30–45°); middle, ring and pinky curled (total bend averaging 140°+, each 110°+, on average 80° more than the index; a middle pinch with a straight index bends them only 65–107°); thumb 0.3+ hand sizes from the index's middle-joint-to-tip, in 3D or in the image; thumb 0.06+ from the other tips (closer is a touch, and the pinch wins). Start after 60 ms of the strict limits; stop after 150 ms failing looser ones (60°, 55°, 125°, 95°, 65°, 0.22, 0.05). A held pinch never becomes a point; no pinch starts while pointing or nearly pointing. A sun-yellow pick dot marks the pointing fingertip.

**Pinch detection** (`pinch.ts`, `pinchFeatures.ts`, `pinchModel.ts`). A pinch is the thumb tip touching a fingertip of the same hand. Fixed distances fail when hands turn, so a learned classifier reads each frame and temporal rules decide start and end.
- **Features** (18 per finger), in a hand-local frame (origin wrist, y to the middle knuckle, x across the knuckles, z the palm normal turned the same way for both hands; divided by the rigid palm size): 3D thumb distance to tip, pad and middle joint; image distance to tip and pad (learned depth is noisy); logs of three distances; the three joint bends; tip position from the thumb; gap closing over 300 ms; where the thumb sits along the finger in the image and whether it is hidden; the gap relative to neighbouring fingers. Per hand: facing (+1 palm, −1 back).
- **Classifier:** five classes (none, index, middle, ring, pinky). A small network, the same for every finger (its 18 features, how far each is above the smallest of the other fingers', facing, which finger; 16 hidden units; three nets averaged), softmax with a temperature; pure TypeScript; `pinchModel.json`, rebuilt by `PINCH_TRAIN_SAVE=1 npm run train:pinch`. It replaced a linear model in December 2026. Trained on one device and scored on the other, with the evidence rule below: 92 of 130 finger pinches read right instead of 80, side-on 22 of 48 instead of 13, false pinches 2 instead of 4. About half of the side-on misses left are MediaPipe drawing the fingers apart; no classifier can read those.
- **3D check:** never a pinch on image overlap alone; the thumb must be near the finger's last bone in 3D, over the 3D palm length: index / middle / ring / pinky 0.45 / 0.6 / 0.6 / 0.55 palm- or back-on, 0.6 / 1.0 / 0.9 / 0.6 side-on; side-on ring and pinky need +0.05 score. Stops false side-on Oud pinches, at the cost of some real side-on ones. Side-on that depth is poor, so there a score that stays at 0.5 or more for 800 ms starts the pinch all the same (`sideSure`): 25 of 48 side-on pinches instead of 22 on devices the model never saw, no more false ones.
- **Index by distance (picker mode):** the index also starts at an image thumb–index tip distance of **0.225** hand sizes or less (off at 0.45), gated by the classifier (four finger scores summing to 0.4+). Not for hands under half the largest hand's size. Why: distance beat the classifier on palm-on index pinches on both devices. Other fingers and finger-pair mode use the classifier only.
- **Self-calibration** (`selfCalibration.ts`): from the main player's touching distance (closed frames of pinches held 300 ms+) and open distance (still palm- or back-on open frames), moves the distance start between them, within 0.85–1.15× of 0.225 and never above half the open distance; not before 5 pinches and 60 open frames; reset on a player switch. It settles 15% stricter on most recordings, at no measured cost.
- **Start: evidence** (`GESTURES.pinch.evidence`). The best finger builds up evidence over at least 2 frames: 60 ms at a score of 0.8 or more, 100 ms at **0.6**, 300 ms for a faint one at 0.45; it must lead the next finger by **0.2**. A frame that disagrees takes evidence away instead of starting over. Median delay 67 ms instead of 133.
- **Both hands together** (`GESTURES.pinch.partner`): a string takes two pinches, so while one hand of a player pinches, the other's levels shrink to 0.6 and the same finger is favoured. One person with two hands in view only.
- **Release:** only after the fingers have **clearly opened for 150 ms**. Classifier pinch: the held finger's score low *and* its image gap opened 0.25 hand sizes above its smallest while held (or "no pinch" at 0.5+). Distance pinch: at the off distance while the classifier sees no index pinch, or there for 1 s regardless. A fist ends a pinch after 150 ms unless the thumb and finger still touch in 3D. Safety: 4 s of "no pinch" (distance pinch: "no pinch" 0.8+, or a low index score with the fingers not closed). Never released while the 3D distance stays closed (hidden contact), while coasting, or by turning. Fingers **wide apart** (gap grown 0.45 hand sizes in the picture and 0.35 in 3D, "no pinch" at 0.4+) let go after 50 ms once it has grown 0.6, or on the third frame: the classifier follows an opening hand 200–400 ms late. In play, from the fingers half a palm apart to letting go: about 270 → 70–200 ms.
- **Hold through rotation:** a pinch started palm- or back-on stays held side-on, releasing there only when the end-bone gap opens 0.35 hand sizes in image and 3D, 0.175 with "no pinch" 0.95+, or after 4 s.
- **Finger handover** (finger-pair mode): another finger above its start level for 200 ms while the held one is low takes over.
- **Fast motion:** no new pinch above **2.5 hand sizes per second** (blur fakes pinches; real ones are under 1.1); held pinches stay.
- **Edge cut-off:** a hand with 2+ fingertips or 10+ landmarks outside the image is not read; a held pinch or point is kept up to 1 s.
- **Tool shapes:** a **fist** (all tips folded to the palm, none on the thumb) never starts a pinch; an **open palm** has all fingers straight.
- **Single-finger pinches only**: two fingers touching about equally start nothing. Counting fingers would reverse the rule: fingers above the level and within the margin of the best form the multi-finger set.
- **Side-on is the known limit:** the landmarks often never show the contact. Turning the palm towards the camera helps most (the side-on hint).
- **Calibration** ("Teach Taut your pinch" in Settings; optional, about 10 s, starts after a card says what will happen; never offered automatically): open hand, then each finger's pinch for 2 s, read from 0.7 s after each prompt; per finger, `on` moves easier if the pinch scores below it, harder if the finger scores near it unpinched (harder wins), at most 0.15 easier / 0.1 harder, `off` follows. Stored in localStorage (every access wrapped); "Forget my pinch" removes it.
- **Retraining** (a different person helps most): gzip a Pinch test recording (`gzip -9 -n`) into `tests/fixtures/pinch-test/`, add it to `GROUPS` in `scripts/train-pinch.script.ts`, run `npm run train:pinch` (writes `scripts/train-pinch.last.txt`; saves the model only with `PINCH_TRAIN_SAVE=1` and only if it beats the shipped one on cross-device validation and the Angles test), then `npm run eval:pinch`, and update `tests/unit/pinchRegression.test.ts` and `recognition.test.ts`. Labels: hold from contact (gap 75% of the way to its smallest) to 200 ms before the step ends; release from half-way open plus 200 ms; open, moving, pointing and swiping steps minus their first and last 200 ms; only the hand doing the step.

**Instrument picker** (default): a palette of the six instruments at the screen edge (right on laptops, left on phones); point at a chip for 0.4 s or tap it; Guitar at start. Every string is that instrument, made by any single-finger pinch on both hands (the cards ask for index fingers, the most reliable). **Finger pairs** are "Choose the instrument by finger" in Settings (localStorage `taut.fingerMode`) and become the default again only at **90% correct instruments** in finger-pair Guided play. A decision log replays in its logged mode, a plain recording in the current one; live play returns to the player's choice.

**Instrument preview and fixing:** before a string is made, the pinch ring and hand tag show the instrument, and a dot in the finger's colour marks the fingertip read as pinching. Pointing at a pinned string's tag for 0.5 s (then every 0.8 s) moves it to the next instrument, keeping note and length; tapping it opens the string's menu (below). A tag sits 24 px below its string's middle, or where that would cover a string, note name or tag, elsewhere along the string, on its other side or beside its ends (`src/render/tagLayout.ts`), always inside the screen. If nothing fits it is not drawn; tapping the string still opens its menu. Its text is at least 4.5:1 on its colour.

**String lifecycle**
1. **Arm:** both hands pinch within **1.5 s** of each other ("Now pinch with your other hand" meanwhile); two anchors and a preview label ("Oud · Tremolo") appear. **Phantom guard:** the hands at least half each other's size, the pinch points 0.15+ palm lengths apart.
2. **Stretch:** the string follows the hands; the note name updates live with a soft tick per note, like frets.
3. **Pin:** an end whose hand lets go or is lost **slips**: the anchor blinks softly with an emptying ring (no blink with reduced motion), and the pinch ring empties as the fingers open. The same hand pinching within 1.5 palm lengths, or another of the player's hands within 1, **re-grabs** it (not a hand under half the end's palm size; own hand first, then nearest). It slips **up to 3 s while the other end is held** (so a one-hand slip never pins an unwanted length); once no end is held, both pin **200 ms** after the last hand opened (quick twang; a new pinch makes a new string) or **400 ms** after it was lost; with **both hands out of view**, both ends pin after 0.5 s at the last steady length (a hand back within that re-grabs), but a string held under 300 ms or under 1 palm length long is dropped. An end pins **where the fingers were last closed** (the last frame in 1.2 s of history within 0.08 hand sizes of the smallest gap, never a coasting frame; else 250 ms before release). Pinned, the string locks instrument and style and snaps in with a twang. While the fingers open, the end stays where they last held it (no drift, no change of note).
4. **Limit:** 6 strings; a 7th removes the oldest with a 450 ms fade.

**Playing**
- **Pluck:** each frame, the swept paths of **all five fingertips and the palm centre** are tested against every string, with interpolated crossing times, so fast moves never skip a string. **Strength** is the crossing speed in palm lengths per second; **direction** and **position along the string** (0–1) shape the sound.
- **Strum, not burst:** one hand's crossings of a string within 50 ms of each other are one pluck at the fastest strength; a string ignores plucks for 50 ms after one, and until 250 ms after the hands let go of it. **One swipe, one note:** when the whole hand carries its fingers over a string (the palm at 0.6+ of the point's speed), they are one pluck up to 250 ms apart, until it turns back; a finger moving by itself is its own. A swipe that began too softly to hear (under 0.25) sounds again as it speeds up (0.35 more). Tested on simulated flicks with known answers at 33, 66 and 98 ms a measurement (`tests/unit/flicks.test.ts`). *Tried and dropped:* sounding a string before the hand reaches it (45 ms ahead): 4 ms sooner on real play, and hands stopping short played it.
- Under 1 palm length per second is silent (pass slowly, rest a palm to mute); the **pick** needs only 0.5.
- A coasting hand plucks along its predicted path; a crossing straight back within 300 ms once tracking returns is silent. Pinching and fist hands never pluck; a hand about to pinch can.
- **Bow** (violin strings in Single style; `gestures/bow.ts`): pointing, slide the index fingertip along the string; louder and brighter when faster, and the bow may turn round. Strict, so nothing else starts it: the tip within 0.15 palm lengths of the string, moving one way for 0.4 s and 1.2 palm lengths, never under 2 palm lengths a second. It ends when the finger rests for 0.2 s, strays 0.4 palm lengths or stops pointing. While bowing, small crossings do not pluck; a real flick (2 palm lengths a second across) does, and lifts the bow. No recorded session (Guided play not used) starts one by accident.

**One-hand tools** (`src/gestures/tools.ts`; "Hand tools" in Settings, remembered; **off by default**). Only the player's tracked hands; nothing while a string is being made, no mute or grab while any hand pinches; pinches and plucks are never changed.
- **Mute:** an open palm brought to a ringing string (from 0.8 palm lengths away within the last second) and rested on it for 0.6 s. Not a hand that was already there, or that plucked it in the last 0.9 s.
- **Grab:** a hand open at a string, then a fist there for 0.4 s, moves it; opening drops it. Carried or thrown out of the picture, it is deleted with the fade.
- **Re-tune:** a single pinch within 0.35 palm lengths of an end, held 0.3 s in case the other hand joins, and moved 0.5. A new string always wins: if the other hand joins later and makes one, the first goes back as it was.
- **By accident** (`npm run audit:tools`, every recording but Guided play, 24.6 min): never on the strings the recordings make, but they make few and pluck little. With six ringing strings always on screen: 0 grabs and 0 re-tunes outside the recording of a hand closing on purpose, and 5 mutes, all of a hand moved somewhere and held open. That is not zero, and there is no recording of real playing, so they stay off until Karim has tried them (`HAND_TOOLS_DEFAULT`, `src/ui/choiceStore.ts`).

**Touch and mouse on a string** (`src/gestures/touch.ts` pure; `src/ui/stageInput.ts`, `stringMenu.ts`). Where a press starts decides what it does:
- **Tap a string** (within 24 px; 12 with a mouse) or its tag: a menu beside it, never over it, with **Mute** (its sound stops), **Style**, **Instrument** and **Delete**. Tap elsewhere to close it.
- **Drag its middle** to move it; **drag an end** (the last 32 px, at most 30% of the string) to re-tune it: the length and note change as when making a string, with the same hysteresis, a tick per note, never shorter than 0.5 palm lengths. A string keeps the palm length it was made with, so its notes stay where they were.
- **Drag it off the edge of the picture** and let go to delete it; the message says "Drag off the edge to delete", then "Let go to delete", and the string fades. Until then both its ends stay in the picture. An end never goes past the edge.
- Every edit is an action in the decision log. A string just put down ignores plucks for 250 ms.

**Play by touch** (`src/gestures/touch.ts`, `touchPlay.ts`). "Play by touch" on the start card plays without a camera or hand tracking, and becomes the main offer when the camera is blocked, missing or in use, or hand tracking can't run or load. Touch works the same while the camera is on.
- **Two fingers** on the screen draw a string between them; it is made when either lifts (not under 48 px). They draw even if one lands on a string, unless that string is already moving: making a new string wins.
- **One finger** starting on empty space swipes: it plucks what it crosses, 1 to 30 palm lengths a second from silent to full. Starting on a string edits it (above).
- **Mouse:** drag empty space to draw; drag a string to edit it; sweep across strings with no button down to play them, only without the camera (with it, a mouse on its way to a button would play).
- There is no hand to measure by, so lengths use a fixed palm of 0.14 (camera space): the lowest note is about an upright phone's width. The picture has a camera's shape (3:4 upright, 16:9 otherwise), so strings stay in place when the camera is turned on ("Play with the camera" in Settings). The palette always chooses the instrument. Scrolling and zooming are blocked on the picture only.

**Undo** (in `StringBoard`): a button with the controls, or Ctrl/Cmd+Z, takes back the last change to the pinned strings: made, deleted, cleared, moved, re-tuned, another instrument or style; up to 50 steps, one per drag. A string the limit removed comes back with the undo of the one that pushed it out. A string being stretched is left alone. A player switch forgets the steps, and the button is off when there are none.

**Songs** (`src/model/songs.ts`; `src/ui/extras.ts`): the **Songs** button opens a list with three tabs: **English** (Mary Had a Little Lamb, Jingle Bells, Happy Birthday, Twinkle Twinkle, Row Your Boat, Ode to Joy), **Arabic** (El Helwa Di and Talaat Ya Mahla Nourha by Sayed Darwish, d. 1923; Lamma Bada) and **Lebanese** (Bint El Shalabiya, Al Rozana, Ala Dalouna; folk songs shared across the Levant). All long out of copyright: of Bint El Shalabiya only the folk part, not the middle the Rahbani brothers added; Tik Tik Tik Ya Em Sleiman is left out, as it is credited to them (1967). Notes from written scores: Bint El Shalabiya and Talaat from R. Malley's songbook (DePaul University), El Helwa Di from infojunkie (MuseScore), Lamma Bada from two transcriptions that agree, Al Rozana from G. DeBenedetti (gmajormusictheory.org), Dalouna (Bayati, with E half flat) from one MuseScore transcription. **They still need the ear of someone who knows them.** Up to nine different notes, so up to nine strings (a player can make six). Choosing one clears the board and sets up a string per note (`arrange`, one step for undo) in the chosen instrument, longest the lowest, moved by whole octaves into its range; side by side on a wide picture, above each other on an upright one, clear of the controls. The string to play now is lit with a breathing ring and says how often it comes ("E4 ×3"), the one after it is half bright, the others faint. **Only the lit string sounds**, so passing over the others never spoils the tune; a finger swinging back within 220 ms does not count twice; soft flicks are raised to 0.35. A card at the top shows the progress; palette, style and loop buttons are away. At the end the home chord rings, and the strings stay to play freely. Deleting or clearing its strings ends the song.

## Instruments and playing styles

**Instruments** (a single-finger pinch on each hand, either hand either side; in picker mode the palette chooses):

| Hand A | Hand B | Instrument | Colour (dark) | Light | Full range |
| --- | --- | --- | --- | --- | --- |
| Index | Index | Acoustic guitar | Solar #FFC24B | #D98A00 | E2–E5 |
| Middle | Middle | Violin (pluck or bow) | Rose #FF4F7B | #E0245E | G3–E6 |
| Ring | Ring | Harp | Glacier #5CE1FF | #0094C6 | C2–C7 |
| Pinky | Pinky | Oud | Amethyst #A98BFF | #6B47DC | D2–D5 |
| Index | Middle | Bass guitar | Jade #3DF0A0 | #00A36A | E1–G3 |
| Index | Pinky | Sitar | Ember #FF7A3D | #E0561A | C3–C6 |

Other pairs show a small "no instrument" hint.

**Playing styles.** Chosen on screen (`src/ui/stylePicker.ts`): one button with the current style's icon and name opens the seven, each with a line icon and a hint; tap, or point for 0.4 s (`dwell.ts`). Single by default, remembered on the device (localStorage `taut.style`). New strings take it, and their preview and tag say it ("Oud · Tremolo"; Single is not written out). Chosen on screen, every instrument can have every style. The list closes after a choice, on a tap elsewhere, or after 8 s unused. The style is an action in the decision log, so logs replay the same.

**Counting fingers is not built:** there are no recordings of multi-finger pinches to test it with. The table's finger counts, and the rules under it, are for that later mode:

| A | B | Style | Instrument from | Sound | Look |
| --- | --- | --- | --- | --- | --- |
| 1 | 1 | Single | the finger pair | one note | one line |
| 1 | 2 | Harmonic | the single finger (index guitar, middle violin, ring harp, pinky oud) | bell-like overtone an octave up | one line, still midpoint |
| 1 | 3 | Arpeggio | the single finger | chord notes in turn, flick direction sets up or down | three fanned lines lighting as their notes sound |
| 1 | 4 | Tremolo | the single finger | fast re-picking for about 1.5 s | one shivering line |
| 2 | 2 | Double course | selected instrument | two strings an octave apart, slightly detuned | two close lines |
| 3 | 3 | Chord | selected instrument | three-note chord from the scale, strummed 10–25 ms apart | three fanned lines |
| 4 | 4 | Drone | selected instrument | soft note sounding until muted | thick line, breathing glow |

Unequal multi-finger counts: the smaller wins. The **selected instrument** is the last drawn with single-finger pinches (Guitar at start) or a tapped legend chip. Bass and sitar have no single-finger key, so they skip Harmonic, Arpeggio and Tremolo when fingers are counted.

**Why count fingers rather than name them:** ring and pinky are tracking's weak points (fingertip F1 98% for thumb and index vs 94% for ring and pinky, [ShadowTouch](https://www.mingmingfan.com/papers/UIST23-ShadowTouch.pdf); 20% error on thumb–ring contact, [GestureGPT](https://arxiv.org/html/2310.12821v4)), and natural multi-finger pinches close from the index first. Safeguards: the preview label, calibration. Fit: a violin chord is a triple stop; harp arpeggios and oud tremolo are traditional; a sitar drone imitates its drone strings.

## Sound design

A **longer string plays a lower note**, notes evenly spaced along the length like frets. (Real pitch is inverse to length: two octaves would need 4× the length, the harp 32×; even spacing keeps every note equally easy to hit.)

```latex
\text{note} = \text{top note} - \operatorname{round}\left( \frac{L - L_{min}}{L_{max} - L_{min}} \times (\text{notes in window} - 1) \right)
```

- **L** = anchor distance over the average palm length (wrist to middle knuckle) in the image, so camera distance doesn't change the note; L_min 1, L_max 7.
- **Window:** a 2-octave window of each instrument's range (11 notes pentatonic, 25 chromatic); the octave choice (lower, middle, higher) moves it, as far as the instrument's range allows. **Hysteresis:** a note changes once the length passes a boundary by 30% of a step. **Free mode:** pitch slides smoothly.
- **Mapping:** length → pitch snapped to the scale; flick speed → volume and brightness; flick position → tone (warm mid, twangy near an end); direction → strum order and attack; screen position → pan; very hard flick → brief pitch rise; palm on string → mute; dragging an end → bend.
- **Scales** (`src/model/scales.ts`): major pentatonic by default (everything sounds good together), major, minor, minor pentatonic, blues, maqam Hijaz, Rast and Bayati, chromatic; the same for every instrument. Quarter tones are half MIDI notes (63.5 = E half flat, written E½♭), equal 24-step tuning. Names are spelled as the scale is written (E♭ in minor, D♯ in chromatic). Free mode is not built.
- **Settings** (`src/ui/soundSettings.ts`, remembered on the device): the scale; whole-octave shifts per instrument (one Lower/Middle/Higher choice in the panel moves them all; `Instrument.octaves`: guitar, harp, sitar −1…+1; violin, oud, bass 0…+1); volume 0–1 (1 = as made; changes glide, no clicks; not in videos). New strings take the scale and octave; strings on screen keep their note until an end is dragged, which uses the new scale and the string's own octave. Guided tests always use the standard scale.
- **Synthesis:** [Extended Karplus–Strong](https://ccrma.stanford.edu/~jos/pasp/Extended_Karplus_Strong_Algorithm.html) in an AudioWorklet (`src/audio/dsp.ts`): impulse plus noise → pick-direction and strength lowpass (soft is darker) → pick-position comb ← flick position; in the loop a lowpass solved from the decay wanted at the note and at 3 kHz, a quicker first stage of the decay, and a tuning allpass ← exact pitch. After the strings (`mixer.ts`): each instrument's body (2–4 resonances), a small stereo room (0.6 s) and the limiter.
- **Voicing** (`voicing.ts`): guitar clear with a warm box; harp round, plucked near the middle, ringing longest; oud short and woody, each note a pair of strings 4 cents apart; bass round with added upper harmonics; sitar thin and bright with a buzz that sinks as the note rings and strings at C and G ringing underneath; violin pizzicato when flicked, a bowed tone with vibrato when slid along. About equally loud.
- **Styles** (`playStyles.ts` lists the notes, `player.ts` and the mixer play them to the exact sample): Harmonic = octave up, soft attack, pure tone; Arpeggio = three notes 90–120 ms apart; Tremolo = 14 re-plucks per second, fading over 1.5 s; Double course = two voices an octave apart, 3 cents detuned; Chord = three voices 10–25 ms apart; Drone = a sustained note, low level. Arpeggio and Chord use notes of the string's scale that sound good with its own note (`chordSteps`: a major or minor chord or an inversion, else an open fifth or fourth; in the default scale C: C E G; D: D A D; E: E G C; G: G C E; A: A C E), inside the instrument's range; a downward flick plays low to high. All are about as loud as Single, the drone softer. A new flick on a string replaces its notes still to come and damps what it was sounding.
- **Drone on and off:** a flick starts it, the next flick stops it; for 0.6 s after either, the hand's swing back does not toggle it. It also stops when its string is removed or changed, and on Clear all, a new player, the player leaving, a hidden tab and leaving live play. `AudioEngine.droning` lists the strings sounding.
- **Sympathetic resonance** (`sympathy.ts`): pinned strings an octave or fifth away ring quietly at the partial they share, octaves first, at most 2 extra voices per pluck.
- **Limits:** 32 voices (quietest oldest dropped first, held notes last); a master limiter with 1 ms of look-ahead keeps six ringing chord strings under −1 dBFS; a volume slider in Settings, after the limiter and not in videos, which are always at full volume. All 32 voices take about 4–6% of one laptop core; the low tier plays 20, without the room, sympathetic strings and paired oud strings.
- **Sound setting** (`spaces.ts`; Settings, Sound): Room (the default, as before), Hall (the same delay network 2.1 times larger, 2.8 s) or Echo (repeats every 0.36 s, side to side, each 0.42 as loud). In videos too. With Echo a string's swing comes back as its sound does (not with reduced motion).
- **Loop** (`looper.ts`, on the audio thread, so notes repeat to the sample): it remembers the notes, not the sound. Made for hands that cannot reach a button in time: recording starts with the first note; the first loop closes by itself after 2.2 s of silence (or three beats), or with the button; its length is one to four beats after the last note, preferring a multiple of four (`loopLength`), so reaching for the button never ends up in it. Closed in time it goes on in time, closed late it starts from the top. **Add layer** records from the next note for one round; up to 6 layers, 30 s. Undo takes back the newest layer, the square ends the loop. The loop's notes move their strings while those are on screen. Clear all leaves it playing, so new strings can be made over it; leaving the page, a new player or the camera stopping pauses it. Ticks, the pinning twang and strings ringing along are left out.
- **iPhone silent switch:** `navigator.audioSession.type = "playback"` (Safari 16.4+) keeps Web Audio audible.
- Recorded samples may come later if synthesis isn't realistic enough.

## Visuals and vibration

A string's motion is driven by the same numbers as its sound.

**How a string is drawn** (`src/render/strings.ts`): four layers on one curve: Bloom 16 px, blur 11 (brightness follows the sound); Glow 5 px, blur 2.6; Colour 2.2 px; Core 0.9 px #FFF8E7. The low tier draws a single halo without blur. A style draws the glow, colour and core once per line and one bloom (`styleLines.ts`; the first line is the lowest note's; an arpeggio's lines rest at stepped brightness). Anchors are a glowing dot with a white centre; a gleam runs along a string until it pins; pinned strings breathe (glow over about 4 s, a pixel of drift). The note name stands still while the string swings.

**How a plucked string moves** (`src/model/vibration.ts`): fading standing waves

```latex
y(x,t) = \sum_{n=1}^{6} A_n \sin\left(\frac{n \pi x}{L}\right) \cos(2 \pi f_n t) \, e^{-t/\tau_n}
```

Aₙ from the pluck position (near an end: a sharp kink that runs along the string; middle: a smooth arc), height from flick strength, first swing the way the finger went; frequencies slowed to be visible, keeping their ratios. τₙ from the instrument's voicing (`decayTime`, `earlyLoss`, shared with the synthesis): a quick first drop, a long tail, upper harmonics fading sooner. Everything is a function of time, so the screen and a recording can draw the same moment.

**Styles in motion** (`src/render/stringMotion.ts`, from the sound's own note list, `playStyles.ts`): each chord, arpeggio and double line starts when its note sounds and lights up then; tremolo is struck again with every stroke while its light only fades; harmonic swings in halves around a still middle; a drone moves for as long as `AudioEngine.droning` lists it; a bowed string keeps a small steady swing; strings ringing along shimmer in the harmonic they share.

**Feeling a finger** (`feel.ts`): a pinned string warms up where a fingertip of the player is within 0.7 palm lengths, and leans up to 7 px towards it (no leaning with reduced motion, no glow on the low tier), so it shows what a flick would hit. Not while that hand pinches.

**Note dial** (`noteDial.ts`): while a string is stretched its note is large above it, with the neighbouring notes on both sides, lower ones to the right; the dial turns with the length, so the next note is seen coming.

**Hand tracking overlay:** for every hand, 21 joint dots, lines along fingers and palm, fingertip rings (filled while pinching), corner brackets and a label ("HAND A · INDEX PINCH · 98%"); "Show hand lines" in Settings hides it (rings, pick dots and tags stay), and a video has its own switch.
- **Pinch ring:** as a finger's score builds, a ring at the pinch point fills in the colour of the instrument it would make; one short pulse when it triggers (no growth with reduced motion). Main player's hands only (anyone's before there is one).
- **The skeleton shows the instrument:** ink when not pinching; one hand pinching previews its same-finger instrument; both show the pair's instrument (or stay default, tagged "No instrument"); hands holding a string keep its colour, fading back after letting go; other people's hands faded grey. Changes cross-fade over about 150 ms from the current mix. A name tag above each pinching hand means colour is never the only cue.
- **Debug view** (`?dev=1`): "Raw MediaPipe only".

**Effects:** pinch locks → a small ring opens at that end; stretching → slight sag; pin → one wobble and a soft glow; pluck → a wave of light to both ends, a small flare and 3–7 sparks at the finger, a faint afterimage while it swings; mute → stiffens and dims, then comes back; delete → frays into dashes and dust; undo → just fades in or out. Effects on a string travel with it (`DrawableString.fx`, drawn by `drawStrings`); sparks and dust are one fixed pool of 96 (`particles.ts`, drawn by `drawEffects` in any canvas). The low tier has no particles, afterimage or strings ringing along.

**Camera treatment:** mirrored, darkened to about 35%, slightly desaturated, on a display canvas (tracking gets the original frames). With segmentation: a faint outline glow, darker room.

**Comfort:** no full-screen flashes; small flashes at most twice a second in one area (`flashLimit.ts`), and a string's light stays up between fast flicks instead of flaring each time (WCAG 2.3.1: under three). Reduced motion: no sparks, dust, waves, flares, afterimages or blinking; swings at 35%; a tremolo is one fading stroke.

## UI layout

The camera fills the window; controls float on thin bars, clear of the notch and home bar; buttons and palette chips 44 px+ on phones (chips 38 px on screens under 336 px high). **Controls step back** (`src/ui/controlsFade.ts`): while strings are being played (a note in the last 6 s), 3 s after the last touch, mouse move or pointing finger near them (within 70 px; with the camera on, a touch or the mouse anywhere counts) they fade to 30%. They come back at once, and never fade with a panel or the guide open, a video being made, or the keyboard focus on them. No animation with reduced motion.

| Screen | Controls (**Settings**, **Switch player** with 2+ people, counter n/6, **Undo**, **Clear all**) | Palette | Dev tools (`?dev=1`) |
| --- | --- | --- | --- |
| Laptop, tablet | bottom right | right edge | panel bottom left |
| Phone, portrait | row at the bottom centre (thumb reach), in the room below the image | low on the left, ending at the image's bottom edge | pill top right |
| Phone, landscape | column on the right | left edge | readout beside the logo |

**Songs and Loop buttons** (`extras.ts`, `extras.css`): on the camera image too, by tap or by pointing for 0.4 s: above the palette on laptops, above the style button on upright phones, left of Record sideways. With a loop, Songs gives way to the loop's undo and stop.

**Style button:** on the camera image, because a pointing finger can't reach the room around it: under the palette on laptops, low on the right on upright phones (not at the very bottom, where the pointing hand would be out of view), beside the logo sideways. The list opens over the image and closes again.

Messages (distance, camera slowing down, notes like "Six strings is the limit — the oldest one faded away") stack under the top bar, below the debug readout. "Looking for your hands…" sits just below the two dashed hand outlines (above them where there is no room), below the messages, never over the outlines or the palette (upright phones: beside the palette); the switch-player question is a small middle card, which closes by itself when the app settles the switch without it (a takeover after 8 s). The round **Record** button sits at the bottom centre (upright phones and tablets: above the controls row; upright phones with too little room under the image, such as an iPhone SE or Safari with its bars: a small button at the end of that row, `short-band`; sideways phones: bottom right, under the controls column); while recording it is a wider button with a red dot, the time and a stop square. Only one popover is open at a time (string menu, style list, Settings); starting a recording or choosing a camera closes Settings, which never covers Stop. **Keyboard:** the buttons work with it, but strings can't be drawn, played or selected by keyboard alone. On phones the messages stay between the palette and the controls column, wrapping rather than running under them; sideways they use the strip at the top, right of the style button, off the strings. "Looking for your hands…" and the outlines go once there is a string, or one is being drawn by touch. A selected chip's text is at least 4.5:1 on its colour (light mode: indigo #15132B on Guitar, Harp, Bass and Sitar, white on Violin and Oud). `tests/e2e/layout.spec.ts` checks nine sizes (iPhones with Safari's bars, a small Android phone, an upright tablet, a laptop): controls clear of each other, 44 px, Stop in reach; `TAUT_SHOTS=<folder>` saves pictures of the main ones. Browser tests check at 390×844 and 844×390, with every hint shown (the slow-tracking one too), that nothing overlaps, and the chip contrast in light and dark.

**Settings** (`src/ui/settings.ts`): one panel, opened by the first of the controls, that scrolls inside when the screen is short; closed by its cross, Escape or a tap elsewhere. Volume, sound (room, hall, echo), colours, scale, octave; with the camera also the camera list (2+), hand lines, hand tools, instrument by finger, "Teach Taut your pinch"; then "Show me how to play" and links (landing page, source, Buy Me a Coffee). By touch it has "Play with the camera" instead of the camera part. Everything is remembered on the device (`choiceStore.ts`); a value that makes no sense, or blocked storage, means the default.

**Start card** (`startCard.ts`): a picture, how to play in a line, that the browser will ask for the camera and why the video stays on the device, **Start camera** and **Play by touch**. **Problems** (`problems.ts`) use the same card, with a picture and steps: camera blocked (steps for iPhone Safari, other iPhone browsers and apps, Android, Safari on a Mac, Firefox, other desktops), none found, busy, stopped, hand tracking not loaded, browser not able to.

**First-visit guide** (`guide.ts`; card: `coach.ts`): three steps with pictures (pinch, stretch, flick), then one line about styles. Each moves on when the player really does it (string being pulled, pinned, plucked) and goes back if the string is gone; its own words for hands, touch and mouse; Skip at any time. With the camera it waits until the hands are found. Shown until finished or skipped once (`taut.guide`), and from Settings. The card is at the top: above the picture on upright phones (in the logo's place on short ones), in the top strip sideways. Touches go through it. With a hand or string behind it, it moves to the bottom (sideways) or turns see-through.

**Tips** (`playTips.ts`, same card): "It's a bit dark" (picture under 12% brightness, not both hands seen, 4 s), "Your hand is cut off" (2+ fingertips past the left, right or top edge, 3 s) and "Show both hands" (one hand, 8 s); the last two only while there are no strings. Each at most twice a visit and 3 minutes apart, 30 s between any two, 2–7 s long, never with another message, a panel or a recording.

## Phones and tablets

Same web app in Safari (iPhone, iPad) and Chrome (Android).
- **Prop the phone up** (both hands must be free; the guide says so). **Play by touch** needs no camera (Gesture system).
- **Portrait and landscape**, never locked. One video-to-screen transform (`viewTransform`, `src/tracking/coords.ts`), recalculated on every resize, covers video, hands, strings, tags, taps, plucks and the gesture pipeline. **Upright** (screen taller than wide) the camera image fits the screen's width, so none of its sides is cut and both hands fit at a comfortable distance; the room above and below is the Memphis background (indigo or Paper, an outline along the image's edge, the confetti) and holds the logo, messages and controls. Where covering cuts at most a tenth (iPad upright), it covers. A landscape image on an upright screen (a webcam in a narrow window) shows as a centred square with its sides cut, never a thin strip. **Sideways and on laptops** the image covers the screen as before. `?dev=1` shows the camera size delivered and the share of the image on screen ("960×1280 … · 100% shown"). **Strings live in camera space** (centred on the image, in units of its shorter side), so rotation keeps their place and pitch. Strings partly off screen are clipped at the edge of the screen, or of the image where it is smaller (upright: the room above and below is out of reach) (Liang–Barsky); wholly off, pulled in along the nearest edge; never deleted; plucking uses the visible part.
- The model loads and the GPU warms up during the start screen, so the first hand is found fast. The Screen Wake Lock keeps the screen on while playing (where offered: Chrome and Edge 84+, Safari 16.4+, Firefox 126+), asked for at the Start tap (Safari grants it only there) and again when the page comes back (`src/ui/wakeLock.ts`); full height with `100dvh`.

## Latency and performance

Target: **under 100 ms from flick to sound** (the usual real-time limit; a webcam music system measured 60–70 ms on a GPU, [Gesture2Music](https://arxiv.org/pdf/2511.00793); listeners notice added audio delay from about 49 ms, [Schmid et al.](https://epub.uni-regensburg.de/59003/1/JND_Audio_Latency.pdf)).

| Stage | Size | Reduce with |
| --- | --- | --- |
| next camera frame | up to 33 ms at 30 fps, 17 at 60 | 60 fps asked on laptops; phones stay at 30 to save power and heat |
| hand detection | 15–80 ms by device and hand count | GPU, worker, 2 hands for one person |
| smoothing | display lag about 20–25 ms | gestures use the light contact filter |
| audio output | small on speakers, large on Bluetooth | `latencyHint: "interactive"`; warn on Bluetooth-sized `outputLatency` |

- **Loop readout** (`?dev=1`): drawn fps, detections per second, camera-to-result lag (median, 90%), worker and main-thread time, skipped frames, long tasks, tier, and `e2e decide/drawn` from capture time (Firefox has none: `~`; capture times over 500 ms old are ignored). Saved per frame in recordings.
- **Budget:** detection + gestures + drawing under about 20 ms per 33 ms frame on a mid-range laptop; the play pipeline takes about 0.2 ms.
- **One Euro tuning:** beta 0, lower min cutoff until still hands stop jittering, then raise beta until fast moves stop lagging.
- **Where the time goes** (Phase 5; the phone's and laptop's own recordings, and Chromium): waiting for the next processed frame (on average 25–50 ms: they come 50–98 ms apart) and detection (32–73 ms) are nearly all of it. The app's own share is small: result to main thread 0–2 ms, camera callback to pluck message 0.6 ms, the voice at half its height within 1.4–3.4 ms of the message. Tried and left out: starting on the waiting frame as soon as the tracker is free (simulated with the recorded detection times: plucks are heard 0–14 ms *later* on average, with the tracker busy 85–100% of the time instead of 68–86%).
- **Predictive plucking: left out** (measured with 7,036 plucks over six string layouts): at 10–15 detections a second a hand usually jumps the string within one frame, so the most eager rule announces only 26% of plucks, with 18 false ones per 100; the careful ones 3–12% with 1–5 false. The typical pluck would be no earlier.
- **Nobody there** (`src/tracking/idle.ts`): after a minute without a hand, hands are looked for 8 times a second; the first one brings back full speed. A hidden page tracks and draws nothing.
- **Long play:** 30 simulated minutes of pipeline, strings and effects hold memory steady (47.5–48 MB); the sound takes about 1% of a core.

## Recording (Phase 4)

The round **Record** button (`src/record/`, not the dev tools' landmark recorder) shows while playing live, where the browser can record. Press → 3-2-1 (press again to cancel) → red dot and time → press to stop, or 60 s → preview card: play, **Save**, **Share** (where the browser can share files; on iPhone the way into Photos, and the card says so), **Discard** (asks once more unless saved or shared). Nothing is uploaded, and the card says that too. Play waits while the card is open.
- **Picture** (`compositor.ts`): the camera image as it is, mirrored, without the dark or colour filter; strings, plucks and note names with a dark edge so they read on a bright picture; a small "made with Taut" mark. Always the dark mode's bright string colours. Buttons, messages and instrument tags stay out. Hand lines are an option on the preview card for the next video (off by default; localStorage `taut.videoHands`).
- **Size** (`layout.ts`): 1080×1920 when the camera image is upright, else 1920×1080 (720p in the low tier), fixed until the end even if the phone turns. The whole camera image always shows, so no string end is cut: a 16:9 image fills the video; an upright 3:4 one has indigo Memphis bands above and below (filling 9:16 would cut a quarter of its width, where the hands are).
- **Cost:** drawn only while recording, at 30 fps, or less often when a frame takes over 11 ms to draw (never more than a third of the time, at least 10 fps), so hand tracking keeps its pace.
- **Sound:** `AudioEngine.recordingStream()`; no microphone (on iPhone it lowers playback, WebKit bug 236219).
- **Format** (`format.ts`): MP4 with H.264 and AAC where `MediaRecorder.isTypeSupported` says so, else WebM; 8 Mbit/s (4.5 at 720p). WebM comes without a length, so it is written in before saving (`webm.ts`); fragmented MP4 needs nothing. Files are named `Taut-2026-12-23-0148.mp4`.
- **Interruptions:** camera stopped, page hidden, recorder error: what was recorded is kept and the card says why. Under half a second is dropped.
- **Safari** (from WebKit's bug list; needs a check on a real iPhone): the canvas stays in the page, opaque, and is drawn before the start and on every frame (bugs 181663, 229611); data comes once a second (Safari 26 gave empty pieces for shorter times, bug 301507); a missing "stop" event is not waited for longer than 4 s. iOS 26.0 and 26.1 could lose part of an MP4 (bug 299164, fixed in 26.2).

## Testing and quality checks

Claude Code can't see a camera or hear sound; the app is checked through recordings and offline audio.

**Recorded tests** (`?dev=1`; each under 7 minutes, total time and step count on the first card; fixtures are `.json.gz` in `tests/fixtures/`, read by `tests/helpers/fixtures.ts`):
- **Recorder and replayer:** landmarks, labels, pose results, camera and screen size, loop timings, per-frame times; replays through the same pipeline.
- **Decision log** ("Log decisions"): per frame the raw landmarks, classifier features and probabilities, the pinch decision, string and pluck events, player actions. `npm run parity` replays `tests/fixtures/decision-log/` and reports any decision that differs from live; any mismatch is a bug. "Wrong instrument?" labels the last string with the one you meant.
- **Pinch test** (training, about 4 min, 98 steps: each hand, orientation and finger; moving, pointing, flicking, swiping, far) and **Pinch test 2** (training, about 5 min: side-on, turning while holding, back-on, fast moves).
- **Guided play** (test data only, never for training or tuning; `guidedSession.ts`): 15 tasks that wait for the player, at most 4 min 41 s. Per view (palm, side, back; a get-ready card each): four "Make a <instrument> string" tasks (each instrument twice across two views, never twice in a row, seeded order) and one stretch-and-pin task ("Pin a Harp string at G3", success within 2 semitones). It uses the current mode. A task ends on success ("Got it!", 1.5 s), **Skip**, or **16 s** (Retry doesn't restart the time; it clears strings and counts a try); a new task clears only pinned strings. Saved per task (`guidedPlay` v2): outcome, tries, wrong-instrument and no-string tries, instruments made, target and pinned notes, time.
- **Angles test** (about 2 min: turns, fingers at the camera, tilts; open and pinching) and **Quality check** (about 1 min, to compare `?res=480|720|1080`, `?delegate=cpu`).
- **The main measure** is Guided play's **correct instrument on the first try**, per view: `npm run guided` (also replays every file with the current code: first failing stage per miss, confusion matrix, one-sided slips, stretch-and-pin). Other reports: `npm run angles`, `eval:pinch`, `parity` and `audit:tools`. The one-off audits are in the git history (before December 2026's cleanup).
- **Pinch score bars** (dev panel): each finger's live score with its levels, and the hand's orientation.

**Automated tests**
1. **Vitest:** fixtures through the gesture engine and string model; every gesture or sound change comes with fixture or `OfflineAudioContext` tests. `tests/unit/pureLogic.test.ts` fails if `src/gestures` or `src/model` uses the DOM, camera, canvas or audio.
2. **Audio:** offline-rendered notes within ±5 cents (every note of every window, every style, the bow); loudness between instruments and styles within a few dB; no clicks at start or stop, silence at the end; six ringing chord strings never above −1 dBFS.
3. **Playwright:** Chromium and Firefox with their fake cameras; WebKit (no fake camera) runs replay, page-load and sound tests only. Dev builds expose app state to tests. App tests open `/play/`; `landing.spec.ts` checks the landing page at ten screen sizes.
4. **CI** on every pull request: unit tests, then Chromium and Firefox (blocks merging; aim under 12 minutes); WebKit in a separate, non-blocking job.
5. **Firefox on GitHub's machine has no WebGL**, so hand tracking cannot start there (MediaPipe reads every image through WebGL, even on the CPU). A CI step (`scripts/ci/firefox-webgl.mjs`) checks and prints it; without WebGL, the Firefox tests tagged `@tracker` are left out and the others run (landing page, page load, the no-WebGL message, replays that need no tracker). **Not checked automatically in Firefox there:** live hand tracking on the fake camera (worker and main thread, 2 and 6 hands, far-hands zoom, One Euro sliders, confidence), and everything after the tracker is ready: strings and pinning, plucking render time, pinch rings, pointing, the instrument picker and string tags, finger-pair mode, live-vs-replay parity, guided play, the Pinch and Angles tests, calibration, the "Come closer" and side-on hints, several people, and the phone layouts. Chromium checks all of these on CI; Firefox runs them locally (`npx playwright test --project=firefox`) and wherever it has WebGL. Check Firefox by hand before a release.

**Browser support** (`src/tracking/support.ts`: hand tracking is checked as the page loads, the camera at Start; each says what to do)

| browser | hand tracking | notes |
|---|---|---|
| Chrome / Edge, recent (desktop, Android) | GPU in a worker | the reference; CI |
| Firefox, recent (desktop) | GPU in a worker | CI without hand tracking (no WebGL there, see above); worker `close()` wrapped (MediaPipe issue 6433) |
| Safari 16.4+ (macOS, iOS, iPadOS) | GPU or CPU | WebKit replay tests in CI; camera needs a human check |
| Safari before 16.4, or no WebAssembly SIMD (Chrome < 91, Firefox < 89) | no | "This browser is too old for hand tracking. Please update it" |
| Firefox for Android | untested | expected like desktop Firefox |
| WebGL off or unavailable (hardware acceleration off, blocked graphics driver) | no | "Hand tracking needs WebGL … turn on hardware acceleration … or try another browser", on the start card at once |
| plain http (not localhost) | no | "Please open Taut with https://" (the camera needs a secure page) |
| no camera API | no | "This browser does not let pages use the camera"; Play by touch is offered |

**By hand before each release:** laptop camera in Chrome, Safari or Edge, and Firefox (all gestures and styles; MP4 and WebM recording); laptop with a USB webcam (switching cameras while playing); iPhone propped up in Safari (silent switch on; recording; speed after 10 minutes); Android propped up in Chrome (speed; recording). Also a dim room, a bright window behind you, long sleeves, a second person walking in.

## Roadmap and decisions

Seven phases, each ending in a working app on laptops and phones; one phase per pull request.

0. **Foundations:** done.
1. **Gestures with basic sound.** 1a done (strings, pinning, plucking, six instruments, length-to-pitch, coloured skeleton, portrait and landscape, main player, phone basics). The recognition audit (rounds 1–3, two QA rounds; see history) is in review; next, record Guided play on laptop and phone. **1b** built: the seven styles chosen on screen, editing strings by touch or mouse, undo, hand tools (off by default), play by touch, switching cameras. Left: counting fingers (needs recordings of multi-finger pinches), and trying the hand tools with real hands before turning them on for everyone.
2. **Sound and motion:** done: voicing, styles, bowing, resonance, standing waves and effects, hall and echo, the loop (need a listening check).
   **Songs:** built, twelve tunes in three groups; the Arabic and Lebanese ones need a listening check.
3. **Look and settings.** Done: settings, light and dark, the guide, start card and problem screens, tips, controls that step back. Needs a look on a real iPhone. The planned Simple mode is not a setting: styles are chosen on screen and Single is the default.
4. **Recording.** Done; needs a check on a real iPhone.
5. **Polish:** built: more scales with quarter tones, octaves and volume, 1080p for far players, offline, a quicker first start; predictive plucking measured and left out (Latency and performance). Needs a check by hand: a far player, offline and the home screen on an iPhone, the maqam scales by ear. Left for later: recorded samples.
6. **Cleanup:** done: the built site went from 56 to 27 MB; experiments that lost, one-off scripts and old screenshots removed, with identical decisions on every recording. Left: moving the dev tools out of the players' bundle (about 14 kB packed).

**Still to build or decide:** a pose-based palm/back check (flipped skeletons); close range beyond the message; a default detection cap on phones (needs the `?detectfps` heat test); on slow devices, comparing GPU and CPU once and keeping the faster one per device (left out of the phone-view PR: it needs a second model loaded and a live tracker swap, checked on a real slow device); a frame watchdog only if Safari still shows no frames.

**Decisions**
- Name: Taut. Longer string = lower note, evenly spaced (every note equally easy to hit).
- Phones are supported from the first release.
- Picker mode stays the default until finger pairs reach 90% correct instruments in Guided play.
- Styles are chosen on screen first; finger counts wait for recordings of multi-finger pinches. With finger counts: a single finger on one hand picks the instrument for Harmonic, Arpeggio and Tremolo; multi-finger strings use the selected instrument. Bass and sitar skip those three for now.
- No Simple mode: Single is the default style, and the guide ends by pointing at the style button.
- A new scale or octave never changes the strings already made.
- Tracking starts from MediaPipe's own settings and adds a mechanism only when measured to help without costing smoothness.
- The left/right label never decides alone (only ties, and palm vs back).
- Guided play is never used for training or tuning.
- Test devices: a laptop's built-in camera, a separate webcam, a phone.
- Licence: MIT; MediaPipe Apache 2.0, fonts SIL OFL; all in `THIRD_PARTY.md`.
- Workflow: design and decisions are made in Claude chat and written here; Claude Code builds one phase per pull request; the user tests on the Cloudflare branch link and merges.
