# Taut — air string instrument: project plan

Dec 17, 2026 · @Karim-atx

## Concept and brand

Taut is a browser app for laptops, desktops and phones. It uses your webcam to let you pull glowing strings out of thin air by pinching with both hands, then pluck them like a real instrument. Everything runs on your own device, and no video ever leaves the browser.

**Core loop:** pinch with both hands → stretch a string between them → release to pin it → flick it to play. Which fingers you pinch with decide the instrument, and how many fingers decide the playing style. The string’s length decides the pitch, and how hard you flick decides the volume and tone.

**Name: Taut.** It is the physical word for a string under tension, and tension is what makes a string sing. It is short, easy to remember, and works as a verb-like call to action (“Pull it taut”).

- Tagline: *Pull music out of thin air.*
- Repository: [github.com/karim-atx/Music-Taut](https://github.com/karim-atx/Music-Taut), published at karim-atx.github.io/Music-Taut.

**Logo:** the mark is a beamed note (♫) on a cream tile with a thick ink border. Two illustrated corporate-Memphis hands (traced to vector from the commissioned hand illustration; one lilac, one recoloured peach) each pinch a note head from the outside, pulling the beam, drawn as a glowing gold string, taut. Memphis confetti fills the corners; the small version (favicon) drops it. The wordmark is “taut” in lowercase monoline letters, where one glowing string forms the crossbars of both t’s and rests on top of the a and u, like a string over a bridge.

**Look:** a calm camera view framed by playful Memphis controls. The camera feed is dimmed and desaturated, so the neon strings and your fingertips carry all the colour.

**Art direction: Memphis and corporate Memphis.** Everything except the strings and the hand-tracking overlay follows this style:

- **Colour:** flat bold accents (Cobalt #3D5AFE, Coral #FF6B5B, Sun #FFC93C, Mint #22C3A6, Lilac #9B7BFF, Pink #FF8FB8) on Paper #FFF4E2 (light mode) or deep indigo #15132B (dark mode), with Ink #1D1B3A outlines.
- **Shapes:** buttons and panels have 2–3 px ink outlines, rounded corners and a hard offset shadow in an accent colour; the selected instrument chip fills with its colour.
- **Confetti:** squiggles, zigzags, triangles, rings, half circles, dot grids and plus signs, kept to the edges of the camera view so they never cover the playing area.
- **People:** flat corporate-Memphis figures with small heads, long limbs and non-realistic skin colours (lilac, peach, brown) appear on the welcome screen, the help screens and the README, usually stretching a glowing string.
- **Type:** Space Grotesk Bold for headings and buttons, Inter for body text, JetBrains Mono for note readouts.
- **Welcome screen:** a large illustration of a person stretching a string, the three steps (Pinch, Stretch, Flick) as outlined cards, and a coral “Start playing” button.

**Illustrations** (in `public/illustrations/`, WebP, each under 100 KB):

| File | Used on |
| --- | --- |
| welcome-hero.webp | Welcome screen, left side |
| step-pinch.webp, step-stretch.webp, step-flick.webp | The three step cards on the welcome screen and in help |
| problem-camera-blocked.webp, problem-too-dark.webp, problem-show-hands.webp | Problem screens (camera blocked, too dark, hands not both visible) |
| people-lineup.webp | Help and about screens |
| readme-banner.webp | Top of the README and the GitHub social preview |

| Token | Value | Use |
| --- | --- | --- |
| Night | #07070B | App background |
| Surface | #111119 | Panels, buttons |
| Line | #24242F | Borders |
| Ink | #F4F2EC | Text, icons |
| Muted | #9C99AA | Secondary text, hints |
| Core | #FFF8E7 | White-hot centre of every string |
| Record | #FF3B30 | Record button, live indicator |
| Type | Space Grotesk (headings), Inter (UI), JetBrains Mono (note readouts) | All free fonts |

Each instrument has its own string colour, listed with the instruments below. All six share the same lightness and glow recipe, so no instrument looks louder than another.

**Light and dark mode.** The app has both, following the device setting by default, with a sun/moon switch in the top bar. The table above holds the camera-view and string colours for dark mode; buttons and panels use the Memphis palette. Light mode uses a pale camera wash and deeper string colours with a softer glow and no white core, so strings stay crisp on a bright background.

| Light-mode token | Value |
| --- | --- |
| Background | #F6F5F1 |
| Surface | #FFFFFF |
| Line | #DEDCD5 |
| Ink | #16161D |
| Muted | #5F5C70 |
| Record | #E5281E |
| Strings | Guitar #D98A00, Violin #E0245E, Harp #0094C6, Oud #6B47DC, Bass #00A36A, Sitar #E0561A |

## Tech stack and architecture

Taut is one static web app (Vite + TypeScript) hosted on GitHub Pages. The same code runs on laptops, desktops and phones, with no server. GitHub Pages also gives HTTPS, which browsers require before they allow camera access.

| Layer | Choice | Notes |
| --- | --- | --- |
| Hand tracking | [MediaPipe Hand Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker/web_js) (`@mediapipe/tasks-vision`), `numHands: 6` (so other people's hands are seen and kept out of play; `?hands=N` changes it), VIDEO mode, GPU delegate with CPU fallback. [Pose Landmarker lite](https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker) runs at about 5 fps only while more than 2 hands are in view, to tell whose hands are whose | 21 points per hand on the image, plus the same points in real-world metres centred on the hand |
| Frame timing | `video.requestVideoFrameCallback()` runs detection once per new camera frame; `requestAnimationFrame` draws | rVFC works in Chrome 83+, Safari 15.4+ and Firefox 132+ ([web.dev](https://web.dev/articles/requestvideoframecallback-rvfc)) |
| Threading | Hand detection in a Web Worker, pose in a second worker (Round 1.5), so neither waits for the other; main-thread fallback | MediaPipe’s guide warns that detection blocks the UI thread and suggests workers |
| Person outline | MediaPipe Image Segmenter with the selfie model; optional, off by default on phones | Dims the room around you |
| Rendering | Canvas 2D; switch to PixiJS (WebGL) only if glow effects get slow |  |
| Audio | Web Audio API, one AudioWorklet running Extended Karplus–Strong string synthesis | Details in Sound design |
| Recording | A fixed-size recording canvas + the audio mix → `MediaRecorder` | Details in Recording |
| UI | Plain TypeScript DOM for the HUD; Preact only if settings grow large | Keeps the download small for phones |
| Model files | Bundled in the repo (`public/models`, `public/wasm`), not loaded from a CDN | No third-party requests, so “nothing leaves your device” is fully true; allows an offline version later |

**Code layout.** Each folder has one job. The gesture and model folders are pure logic: they take landmark frames and return events such as `StringCreated` or `Pluck`, and never touch the camera, DOM or audio. That lets Claude Code test the core of the app without a webcam.

| Folder | Job | Testable without a camera |
| --- | --- | --- |
| `src/camera` | Camera list, permission, `getUserMedia`, frame loop | No |
| `src/tracking` | MediaPipe adapter, One Euro smoothing, keeping each hand’s identity between frames | Partly |
| `src/gestures` | Pinch classifier, gesture state machine, pluck and bow detection | Yes |
| `src/model` | Strings, instruments, playing styles, pitch mapping, scales | Yes |
| `src/audio` | AudioContext, string-synthesis worklet, voice pool, limiter | Yes, with `OfflineAudioContext` |
| `src/render` | Video layer, strings, effects, note labels | No |
| `src/record` | Recording canvas, `MediaRecorder`, format choice, preview | No |
| `src/ui` | HUD, legend, settings, onboarding, error screens | No |
| `src/dev` | Landmark recorder and replayer, debug overlay, latency readout, touch mode | Tooling |

**Frame pipeline**

1. New camera frame → Hand Landmarker (in the detection worker) → landmarks for up to 2 hands. A hand the full frame missed is searched for in a crop where it should be, and a hand the pose shows but nobody has found gets a crop too (see Latency and performance: every angle). Pose runs in its own worker.
2. Hand identity: each hand is matched to the previous frame’s hand by wrist position, because detection order can swap.
3. One Euro filter smooths fingertip positions, at two strengths: the **display** landmarks (min cutoff 0.3 Hz, beta 12, re-checked in Round 1.5; the skeleton, the pick and plucking) and the lightly filtered **contact** landmarks (min cutoff 2.5 Hz, beta 20) that the pinch classifier reads. The display filter delayed the moment of contact by a median 67 ms on the phone (up to 134 ms) and made the thumb–finger gap take 133–267 ms to settle, against 65 ms raw (recognition audit).
4. Gesture engine turns the frame into events. Steps 2–4 are one object, `PlayPipeline` (`src/gestures/pipeline.ts`), used by live play, replays, the decision log and the offline tests alike, so they cannot drift apart. Drawing reads the hands with `HandPersistence.view()`, which never changes the tracking state.
5. String model updates; the audio engine plays notes; the renderer draws on every animation frame, with the hands predicted between detections (see Latency and performance: smoothness).
6. When recording, the recording canvas and the audio mix are captured.

## Gesture system

A new string is made only when **both hands pinch at the same time**. One-hand gestures are tools that act on strings already on screen. This one rule keeps drawing and editing from being confused.

**Gesture grammar: pinch = choose, point = play.**

- **Pinch** (the thumb touching a finger) chooses the instrument and makes a string.
- **Point** (index straight; middle, ring and pinky curled; the thumb away from every fingertip) is your pick for plucking. While a hand points, its index pinch score is forced to zero and no new pinch can start. Pinches are also held off while the hand is close to the point shape, so a hand closing into a point never passes through a pinch on the way.
- **A pinch wins over a point when the thumb clearly touches a fingertip.** A middle-finger pinch with the index straight (the natural way to pinch the middle finger, for Violin) is a pinch, not a point. A glowing sun-yellow pick dot sits on the pointing fingertip, and that fingertip has the most sensitive pluck detection (see Playing).
- **How pointing is detected** (`src/gestures/point.ts`), from world landmarks, so it works at any hand angle:
  - **Index straight:** the most bent of its two finger joints under 50°, and the knuckle under 45°. MediaPipe reads a straight finger as 30–45° at its most bent joint, so the limit is not 0.
  - **Other fingers curled:** middle, ring and pinky together average at least 140° of total bend (knuckle plus two joints), each at least 110°, and on average 80° more than the index. On the Round 2 recordings a real point curls them 175–205° in total, and a middle-finger pinch bends them 65–72° (at most about 107°). Half-bent fingers are not enough, so a middle pinch with a straight index is never read as a point.
  - **Thumb away from the index:** the thumb tip is at least 0.3 hand sizes from the index between its middle joint and tip, in 3D or in the image. Side-on, the thumb overlaps the index in the image without touching it, so either measure is enough.
  - **Thumb away from every other fingertip:** at least 0.06 hand sizes from the middle, ring and pinky tips. In a natural point the thumb rests on the curled fingers, 0.09–0.2 hand sizes from the nearest tip; closer than that, it touches the tip, and the pinch wins.
  - **Hysteresis:** to keep pointing, looser limits (60°, 55°, 125°, 95°, 65°, 0.22, 0.05) must fail for 150 ms; the strict limits must hold for 60 ms to start.
  - **A held pinch never turns into a point.**
  - Measured: the pinch-test "point" and "point and flick" steps read as pointing 85% (laptop) and 89% (phone) of the time, with no pinch at all. The missed time is mostly frames where the other fingers were not curled yet. The older flick recordings make no pinch either. No pinch, fist or open-hand recording reads as pointing.

**Pinch detection** (`src/gestures/pinch.ts`, `pinchFeatures.ts`, `pinchModel.ts`, `calibration.ts`; tuned in Round 2 on the pinch-test recordings)

- A pinch is the thumb tip (landmark 4) touching a fingertip of the same hand: index (8), middle (12), ring (16), pinky (20). Fixed distance thresholds (the first version: 2.0 cm on, 3.2 cm off) fail when the hand is turned side-on or back-on, because hands differ and the decision then rests on learned depth. So each frame is read by a small learned classifier on hand-local features, and temporal rules on top decide when a pinch starts and ends.
- **Hand-local features** (`pinchFeatures.ts`). The world landmarks (metres, centred on the hand) are expressed in the hand's own frame: origin at the wrist; y from the wrist to the middle knuckle; x from the index knuckle to the pinky knuckle; z the palm normal, turned the same way for left and right hands. Everything is divided by the hand size (four rigid palm bones, so it does not change when the hand turns). Turning or moving the hand then leaves these features unchanged, and only the fingers' shape changes them. Per finger:
  - thumb tip to the fingertip, to the finger's pad (its end bone) and to its middle joint, in 3D;
  - thumb tip to the fingertip and to the pad in the camera image, converted to hand sizes with the image scale (kept because learned depth is noisy, mostly side-on and back-on);
  - the log of three of those distances;
  - the bend of the finger's knuckle, middle and end joints;
  - where the fingertip is from the thumb tip, in the hand frame;
  - how much the thumb–finger gap closed in the last 300 ms.
  For the hand: how much it faces the camera (+1 palm, 0 side-on, −1 back).
- **The classifier** (`pinchModel.ts`, weights in `pinchModel.json`, bundled). Five classes: no pinch, or the thumb on the index, middle, ring or pinky. It is a "shared-weight" logistic regression: every finger is scored with the same weights on its own features, plus terms that let the weights change with how much the hand faces the camera, plus one bias per finger. The scores go through a softmax, so each finger gets a probability and they compete. Sharing the weights means every finger's pinches teach the same 45 weights, so it generalises from little data. A full model with separate weights per finger and class did better on the data it was trained on but worse on held-out data (it memorised). Pure TypeScript, under 300 multiply-adds, measured well under 0.2 ms per hand per frame; no runtime dependency.
- **Classifier, recognition audit round** (`pinchFeatures.ts`, `scripts/pinchTrain.ts`):
  - **More candidate features** (30 per finger, all computed). Side-on: where the thumb sits along the finger in the image (`alongI`: 0 at the middle joint, 1 at the tip), `behind` and `hidden` (the thumb behind the finger in depth, only where it is over the finger). Over the last 300 ms: smallest and mean gap, closing speed, and `stopped` (closed, then held still against the fingertip). Against neighbours: the gap relative to the neighbouring fingers' gaps, and which fingertip moved towards the thumb.
  - **Shipped subset:** the 15 PR #7 features plus `alongI`, `hidden` and the gap relative to neighbours (18 per finger, 58 weights). Using all 30 overfitted: palm and back got worse on the other device. The model JSON names its features, so the PR #7 model (`scripts/pinchModel.pr7.json`) still loads for comparisons.
  - **Class-balanced training, and a temperature** (1.85, fitted on held-out folds) so the probabilities are closer to honest. They are still not fully calibrated across devices.
  - **Levels:** on 0.4, off 0.2, margin 0.1 (were 0.6, 0.3, 0.2), tuned on folds of the training data only, never the test data. Stable time stays at 2 frames / 100 ms: 3 frames / 200 ms scored a little better by avoiding a brief index pinch while the thumb passes the index on its way to the ring, but adds 100 ms to every pinch.
  - **Hold through rotation** (`GESTURES.pinch.rotationHold`): a pinch started palm-on or back-on stays held when the hand turns side-on and its score drops. It is released side-on only when the gap to the finger's end bone opens by 0.35 hand sizes (in both the image and 3D) since its smallest value, or by 0.175 with the classifier sure of "no pinch" (p ≥ 0.95), or after 4 s.
  - **Result on held-out data** (each recording tested with a model trained on the other; 4 first pinches per cell): about the same as the PR #7 recipe overall (69 of 96 right for both); better within a device palm-on (15 of 16 vs 11). Side-on stays the weakest (8 right, 2 wrong, 6 none of 16) because in about 5 of 16 side-on cells the tracker itself puts the thumb on the wrong finger, which no classifier can undo. Guided play is the measure that decides the next step.
- **The hand-tuned score is kept as a fallback** (`GESTURES.pinch.detector = 'score'`, `pinchScore.ts`): distance, image, pad, curl and closing-speed signals, weighted by orientation. On held-out data the classifier is equal or better in every finger and orientation except one, and has the same or fewer false pinches.
- **Hidden fingers: "uncertain"** (Round 1.5; off by default since Round 2: no gain in the ablation, see Tracking configuration; the hold applies only on frames whose landmarks look hidden, so a clearly visible hand releases as usual; `GESTURES.pinch.uncertain`, `LandmarkConsistency` in `frameCheck.ts`). With one camera, fingers are sometimes hidden behind the hand, and MediaPipe then guesses their landmarks.
  - **When a frame is inconsistent:** 3 or more of the 16 finger and thumb bones are off by more than 30% from the hand's own running lengths (with the overall scale taken out), or the knuckles are out of order. This flags about 1.5% of frames, mostly in turns, back-on pinches and flicks.
  - **What it holds:** on inconsistent frames, a held pinch is not released and pointing does not end, for at most 300 ms from the first such frame. 300 ms covers the median unsure spell (133 ms phone, 233 ms laptop) plus a frame; longer spells are real changes of shape.
  - **It never starts a pinch or a point,** and a consistent frame releases on exactly the same frame as before. Blocking starts on unsure frames cost 4–11% of back-on recall on the phone.
  - **Flat side-on readings** (the top two classes within 0.15 and the top under 0.5) are shown as unsure but not held. Holding them gained no recall and made 2 of 4 laptop side-on releases 70–300 ms later.
  - **Hand cut off at the image edge** (2 or more of the 5 fingertips, or 10 of 21 landmarks, outside): the frame is not read, nothing starts, and a held pinch or point is kept for up to 1 s, then ends. A hand with only the wrist out is read as usual.
  - **Where it shows:** the dev bars show "uncertain, holding (why)" while a state is held, or "unsure (why)". The side-on hint ignores those frames.
- **Temporal rules** (`pinch.ts`, the same for both):
  - **Start:** the best finger's probability reaches **0.4** and beats the next finger by the margin **0.1** (no index/middle flicker), for at least **2 processed frames and 100 ms**, whichever is longer. So it is not sluggish at 30 fps (100 ms) or jumpy at 8 fps (2 frames, 125 ms). (The first version used 0.6 / 0.2; the recognition audit lowered them; `GESTURES.pinch.model`.) In picker mode the index also starts by image distance: see Round 3 below.
  - **Release (Round 3, `GESTURES.pinch.release`, mode `gap`):** a held pinch lets go only when the fingers have **clearly opened for 150 ms**: the classifier's score for the held finger is low *and* the image gap to that finger has opened by 0.25 hand sizes above its smallest value while held (or the classifier is at least 0.5 sure of "no pinch"). A fist ends it after the same 150 ms, unless the thumb and finger still touch in 3D (QA round 2: a tight pinch can read as a fist). As a safety, after 4 s of the classifier being sure of "no pinch" (for a distance pinch: "no pinch" at 0.8 or more, or a low index score while the fingers are not closed) it ends. It does **not** let go while the 3D thumb–finger distance stays closed (the contact is hidden, at any rotation), while the hand is coasting, or because the hand turned. A low score alone (a neighbouring finger taking the probability while the hand turns) is no longer a release. The old rule (score under 0.2 for 80 ms) stays as `release.mode = 'score'` for comparison.
  - **Finger handover (finger-pair mode):** when another finger stays above its start level for 200 ms while the held finger's score is low, the pinch moves to that finger, so a pinky pinch read as the ring at first is corrected.
  - **Fast motion:** no new pinch starts while the hand moves faster than **2.5 hand sizes per second** in the image (a swipe or flick blurs the fingers into fake pinches). On the recordings, pinches happened below 1.1 and swipes reached 3–7. A pinch already held stays held.
  - **Pointing:** see above. While a hand points, no pinch starts. When the thumb clearly touches a fingertip, the hand is not pointing, and the pinch wins.
  - **Fist:** all fingertips folded to the palm never starts a pinch and ends a held one.
  - **Coasting:** a hand that is briefly lost (see Hand tracking) never starts a new pinch, and a pinch it already holds is kept until the hand is really gone. So a string being stretched survives a dropped frame.
  - **A pinching hand never plucks,** even if its index points.
- **Simple mode** (Phase 1a, and the default for first-time users): only single-finger pinches start a pinch. A two-finger touch counts as one finger only when that finger clearly dominates (the margin). If two fingers touch about equally, no pinch starts and no string is made. A finger already pinching stays pinched while another finger brushes the thumb. Phase 1b uses the same rule the other way round: fingers above the threshold and within the margin of the best one form the multi-finger set (for example index + middle), so the two modes never disagree about what was touched.
- **Personal calibration** (optional, about 10 s; `calibration.ts`, `ui/calibrationUi.ts`). "Calibrate pinch" and "Reset calibration" in the dev panel (Phase 3 adds them to settings); it is never offered automatically. It asks for an open hand, then a pinch of each finger, 2 s each, and collects the main hand's probabilities after a 0.7 s reaction time. For each finger, `on` moves only as much as this person needs:
  - **easier** if their pinch of that finger scores below `on` (it comes down to just under it);
  - **harder** if that finger scores close to `on` while they do not pinch it (this wins).
  `off` moves with it. The shift is limited to 0.15 easier and 0.1 harder, so a bad calibration can never make pinching impossible or constant. It is stored on the device (localStorage, every access wrapped, so blocked storage just means no calibration), and "Reset calibration" removes it. The app works the same without it. **Measured gain:** a model trained on the other device was calibrated on the first palm-on steps of each recording and tested on the rest. Phone: no change (nothing needed). Laptop: side-on index 6% → 13%, everything else unchanged. Calibration mostly protects people whose pinches score low; on these two recordings the model already separates palm-on pinches well.
- **Side-on hint** (`src/gestures/sideHint.ts`): side-on, the fingers often hide the thumb's contact from the tracker. A near miss is a pinch attempt that never became a pinch: a finger's score rises to 0.3 or more without a pinch starting, then falls below 60% of its peak (a resting side-on hand can hover around 0.2) or stays up 2.5 s. After **2 near misses in a row while the hand is side-on**, a gentle Memphis hint shows for 4 s: "Turn your palm a little towards the camera". It shows **at most once every 3 minutes**, never together with the distance hints. A pinch that works, or a near miss palm-on or back-on, starts the count over.
- **Recognition audit (before Phase 1b).** Why real play felt worse than the pinch-test numbers, and the tools that now measure real play:
  - **Decision log** (`src/dev/decisionLog.ts`, dev panel "Log decisions"): while recording, each frame saves the raw landmarks, the classifier's input features, its per-finger probabilities, the temporal decision (finger, pending, pinch count, pointing, orientation, main player) and the string and pluck events. Player actions (Clear all, switching player, calibration, the instrument picker, fixing a string) are saved with the frame they followed. Play starts fresh when a log starts (a new time origin, hand ids from 1), so a replay starts from the same state. `npm run parity` replays every log in `tests/fixtures/decision-log/` through the offline pipeline and reports every decision that differs; a browser test does the same for a session played in Chromium. Any mismatch is a bug.
  - **Parity bugs found and fixed:** (1) drawing deleted hands whose coasting window had passed at screen time, which runs ahead of the detection time by the detection delay, so live hands expired sooner than in a replay; with a 120 ms delay a phone session gave other hand ids in two thirds of frames; (2) the classifier read the display-smoothed landmarks (see the frame pipeline); (3) hand ids did not start over on a reset; (4) recordings saved times rounded to 0.1 ms, the camera size only at the start (not after a rotation or a lower resolution) and not the screen size (which decides which part of a string can be plucked); all are now saved per frame when they change.
  - **Checked and consistent:** landmarks are normalised to the unmirrored camera image, and mirroring is applied only when drawing; distances in the image multiply x by the aspect ratio, so 4:3, 16:9 and portrait agree; MediaPipe's left/right label is used only through a smoothed vote, the same live and in replays; coasting hands never reach the classifier (their pinch state is held); hands found in the far-hands crop are mapped back to the full image before anything else sees them; tracking runs on the original camera frames (see Recording).
  - **Instrument preview:** before a string is made, the pinch ring and the hand's tag show the instrument, and a small dot in the finger's colour marks the fingertip the app thinks is pinching, so a misread finger can be corrected before both hands commit.
  - **Fixing a string's instrument:** each pinned string shows its instrument's tag. Tapping the tag, or pointing at it with the main player's index finger for 0.5 s, moves it to the next instrument (and again every 0.8 s while the finger stays). The string keeps its note and length.
  - **Instrument picker mode — the default for now:** a small Memphis palette of the six instruments at the screen edge (right on laptops, left on phones), shown whenever you play. Choose by pointing at a chip for 0.4 s, or tapping it; Guitar is chosen at the start, so an index-finger pinch on both hands makes a string straight away. Every string is then that instrument, and any single-finger pinch on both hands makes it; the cards ask for index-finger pinches, the most reliable finger.
  - **Finger pairs** (the fingers you pinch choose the instrument) are under **"Advanced: choose instrument by finger"**, a toggle in the playing controls (also the dev panel's "Instrument choice"). The choice is remembered on the device (localStorage `taut.fingerMode`). Finger pairs become the default again only if real-play data (Guided play in finger-pair mode) shows at least **90% correct instruments**.
  - **Replays keep their own mode:** a decision log starts from its logged state (finger pairs unless it logged a picker action, so older logs replay as recorded); a plain landmark recording replays in the player's current choice. Live play always goes back to the player's own choice.
  - **"Wrong instrument?"** (dev panel, while logging): saves the last string made, with the fingers it was read from and the instrument you meant (picked from a list), as labelled data in the log.
- **Two more hand shapes** are recognised for tools: **fist** (all fingertips folded to the palm, no fingertip on the thumb) and **open palm** (all fingers straight).
- **Results** (pinch-test recordings, Round 2; laptop 640×480 at 11.7 fps, phone 1280×720 at 14.1 fps). Recall is the share of "pinch and hold" time, from contact plus 150 ms, where the right finger is held. "Held-out" means each half of a recording was tested with a model trained on the other device and the other half.

  | Held-out recall | Index | Middle | Ring | Pinky |
  | --- | --- | --- | --- | --- |
  | Palm-on, laptop / phone | 100 / 100 | 100 / 100 | 100 / 100 | 100 / 100 |
  | Side-on, laptop / phone | 13 / 100 | 35 / 0 | 60 / 45 | 100 / 45 |
  | Back-on, laptop / phone | 100 / 100 | 100 / 100 | 100 / 100 | 100 / 97 |

  - False pinches: 0.7 per minute on each device (one in an "open hand" step), none while pointing, flicking or swiping.
  - Wrong finger under 5% except side-on.
  - Delay from contact to detection: median 0–134 ms.
  - **Side-on is the known limit.** There the tracked landmarks often do not show the contact at all: on the phone, side-on ring and pinky pinches never bring the tracked thumb within 0.7 hand sizes of the fingertip. A side-on middle pinch is tracked as touching the index, because the fingers hide each other. No classifier can recover what the landmarks do not show. More side-on recordings would help a little; turning the palm a little towards the camera helps most.
  - **Retrained in Round 2, not shipped.** Trained on all four pinch tests (both devices, PR #7 and Pinch test 2) with the tuned tracking. Cross-device it matched the shipped model (first pinch right: palm 36 vs 39 of 48, side 15 vs 15, back 27 vs 28 of 32); on the held-out Angles test it was worse (laptop palm pinch held 45% vs 63%; phone: false pinches 52% of the open back-of-hand time vs 0%). So the shipped model stays.
  - **Where failed pinches fail** (Round 2, per-stage breakdown of the failed pinch steps: cross-device Pinch tests and the Angles test, shipped model): landmarks wrong 34 (MediaPipe's hand never shows the asked finger touching the thumb: its gap never under 0.35 palm lengths and the smallest of the four), temporal logic 18 (the model's top finger was right for 2+ frames, but no pinch started in time), classifier wrong 5, phantom 2, hand lost 0. String logic could not be checked: no play logs were saved.
  - At 1.5–2 m (hand about 10–15% of the frame tall) hands are found, but no pinch is seen: the tracked thumb stays 0.7 hand sizes from the fingertip.
- **How to add more training data and retrain** (optional; a recording from another person helps most, since both current recordings are of one person):
  1. Record the pinch test (`?dev=1`, "Pinch test", about 4 minutes) on another device or with another person. It downloads `taut-pinch-test-<date-time>.json`.
  2. Gzip it (`gzip -9 -n file.json`), save the `.json.gz` in `tests/fixtures/pinch-test/` and add its name to `GROUPS` in `scripts/train-pinch.script.ts` (per device).
  3. Run `npm run train:pinch`. It trains with the app's tracking (the default profile) and prints cross-device validation (trained on one device's recordings, tested on the other's) for the retrained and the shipped model, the held-out Angles test per angle, and a per-stage breakdown of every failed pinch step, into `scripts/train-pinch.last.txt`. It saves `src/gestures/pinchModel.json` only with `PINCH_TRAIN_SAVE=1`, and only when it beats the shipped model on both.
  4. Run `npm run eval:pinch` for the full tables (old cm detector, score, classifier, tracking).
  5. Update the numbers in `tests/unit/pinchRegression.test.ts` and `tests/unit/recognition.test.ts` to the new results.

  Labels come from the test's steps:
  - "pinch and hold" from contact (the thumb–finger gap 75% of the way to its smallest value) to 200 ms before the step ends;
  - "release" once the gap has opened half way back, plus 200 ms;
  - open hand, moving, pointing and swiping steps, without their first and last 200 ms.
  Only the hand doing the step (the highest one) is used.

**Which hand is which.** Hands are told apart by position from frame to frame. MediaPipe’s left/right label assumes a mirrored image and flips when the input is mirrored ([API reference](https://developers.google.com/edge/api/mediapipe/python/mp/tasks/vision/HandLandmarkerResult)), and every mapping in Taut works the same whichever hand does what, so the label never decides anything on its own. Since Round 2 it breaks a tie: when a detection is about as near to two hands (within 0.5 of the matching cost: hands crossing or overlapping), a hand whose smoothed label vote is confident (|vote| ≥ 2.5) is less likely to take a detection whose label confidently (score ≥ 0.85) says the other hand (`TRACKING.features.labelTiebreak`, `TRACKING.matching`). Where position is clear, the label is ignored.

*One agreed exception:* pinch detection needs to know whether a hand shows its palm or its back to the camera. In the image, a right hand palm-on has the same outline as a left hand back-on, so only the label can tell them apart. The pinch detector combines the label with the direction the palm triangle turns in the image. Both flip together when the image is mirrored, so the result does not depend on mirroring. The label is smoothed per tracked hand, so one wrong frame cannot flip it. It is never used for instruments, mappings or telling people apart. (Measured on the recorded fixtures: palm-on hands labelled "Right" have the palm normal at −z, "Left" at +z.)

**String lifecycle**

1. **Arm:** both hands hold a pinch within **1.5 s** of each other (Round 3; was 300 ms). While one hand waits, a tag says "Now pinch with your other hand". Two anchors appear, with a preview label such as “Oud · Tremolo”. **Phantom guard:** the two hands must be at least half each other's size, and the pinch points at least 0.15 palm lengths apart (`GESTURES.string.arm*`).
2. **Stretch:** the string follows your hands. The note name on the string updates live and a soft tick sounds at each new note, like frets. You can change finger shapes while stretching; the preview label follows.
3. **Pin (Round 3, forgiving; reworked in QA round 2):** when a hand lets go or is lost, its end **slips** instead of pinning at once: the anchor blinks softly with a ring that empties until it pins (no blink with reduced motion), and the pinch ring empties while the fingers open. A pinch by the same hand (within 1.5 palm lengths), or another hand of the player within 1 palm length of the end, **re-grabs** it and the string carries on; a hand under half the end's palm size can't (a phantom copy), and the end's own hand is preferred, then the nearest. How long an end slips:
   - **while the other end is still held:** up to **3 s** (`slipHeldMs`). The string can't pin before the other hand lets go anyway, so a one-hand slip never pins a string at a length the player didn't want;
   - **once no end is held:** both ends pin **200 ms** after the last hand opened (`finalReleaseMs`: the player is done, the twang comes quickly and a new pinch makes a new string), or **400 ms** after the last hand was lost (`regrabMs`);
   - **both hands out of view:** no pin; the string is cancelled after 0.5 s.

   An end pins **where the fingers were last closed**: the last frame in the 1.2 s history (`pinHistoryMs`) whose gap was within 0.08 hand sizes of the pinch's smallest gap, else where it was 250 ms before the release. So the opening fingers never shorten the string. When both ends have pinned, the string locks its instrument and style and snaps into place with a small twang. If both hands are out of view for over 0.5 s, the string is cancelled.
4. **Play:** see Playing, below.
5. **Limit:** up to 6 strings. A 7th removes the oldest with a fade, so play is never blocked. Every string counts as one, whatever its style.

**Playing**

- **Pluck:** every frame, the swept path (previous to current position) of **all five fingertips and the palm centre** is tested against every string. A whole-hand swipe plucks as well as a fingertip. The test covers the whole path, and the crossing time is interpolated within the frame, so fast moves at a low frame rate never jump over a string.
- **Strength** = speed across the string, measured in palm lengths per second, so it does not depend on distance to the camera.
- **Direction** (down or up across the string) and **position along the string** (0 to 1) are kept; they shape the sound.
- **Strum, not burst:** points of one hand crossing the same string one after another, each within 50 ms of the one before, count as one pluck. Its strength is that of the fastest point. Each string also ignores any new pluck for 50 ms after one, so a single flick never sounds twice.
- Crossings slower than about 1 palm length per second make no sound, so hands can move slowly past strings and an open palm can settle on a string to mute it. The **pointing fingertip** (the pick) needs only 0.5 palm lengths per second: the most sensitive.
- **Coasting:** when tracking is lost for a few frames during a fast move, the hand's predicted path still plucks (see Latency and performance: fast moves). If tracking comes back and the path crosses straight back over that string within 300 ms, the prediction overshot, and that crossing is silent.
- A hand that is pinching or making a fist never plucks. So drawing a new string through old ones does not set them off. A hand that is only about to pinch (thumb near a finger, not yet a pinch) can pluck. That matters for a relaxed open hand, whose thumb often rests near the index.
- **Bow** (violin, and any string in Drone style): a fingertip that stays on a string and slides along it bows it. The note lasts while the finger moves and gets louder when it moves faster.

**Several people: the main player**

Only one person plays at a time: the **main player**. Only the main player's hands make, pin and pluck strings. Everyone else's hands are drawn faded and grey, and their pinches and flicks do nothing.

- **One person unless a second body is confirmed.** Hands are only split between people while MediaPipe Pose Landmarker (lite, bundled like the hand model, run in the same worker) actually sees more than one body, in a pose result within the last 2.5 s. Otherwise every hand belongs to the one person on camera, however far apart the hands are, even 3 hands (a ghost detection). That person keeps the same id for the whole session, even when their hands leave the frame and come back.
- **Seeing everyone:** with one person, the hand tracker looks for 2 hands. MediaPipe then follows both from frame to frame and skips its whole-frame palm detector, which it otherwise runs on every frame while it follows fewer hands than it looks for. While a second body is seen (and for 5 s after), it looks for up to 6 hands.
- **Pose timing:** pose runs about once a second to notice a second person, every 0.5 s while fewer than 2 hands are found (someone may be too far away; see Latency and performance: far hands), and 5 times a second while more than 2 hands are in view.
- **Whose hands are whose** (second body confirmed): each hand goes to the person whose pose wrist is nearest (within 2.5 palm lengths). A pose result belongs to the person who owns the hands at its wrists; other poses are matched to people by body position (Round 2: a pose result that came before the hands were shown made empty people that later took the hands over, every other pose result), and a hand keeps its person between pose results, so two people standing close do not swap. A new hand between pose results pairs up by position, closest first, within arm's reach (9 palm lengths). Recordings save the pose results, so replays group people the same way. Like the rest of Taut, this never uses MediaPipe's left/right label.
- **Who is main:** at first nobody is. The first person to pinch becomes the main player. A small “Main player” tag then shows under their hands whenever someone else is in view.
- **Switching:** tap or click on another person, or press **Switch player** (shown when 2 or more people are in view; it cycles through them left to right). Switching resets everything: strings are cleared, ringing sounds fade out quickly, and pinch states start over. If there are strings, the app asks first: “Switch to this player? Your strings will be cleared.” with Switch and Cancel.
- **Leaving:** if the main player is out of view for more than 3 s, their strings stay but they stop being the main player. The next person to pinch takes over, which counts as a switch. With strings on screen the app asks first. If nobody answers within 8 s (for example, no one is at the screen), it just switches and resets. Choosing “Keep strings” lets the new person play the strings that are there. **The same person coming back is never asked:** if the one who pinches is the player who left, they simply carry on.

**One-hand tools**

| Gesture | Effect |
| --- | --- |
| Open palm on a ringing string | Mute: the string fades quickly, like palm muting a guitar |
| Fist on a string, then move | Grab: the whole string moves with your hand; open the hand to drop it |
| Grab, then throw off screen | Delete, with a fraying effect |
| Single pinch on one end of a string, then drag | Re-tune: the pitch bends live as the length changes |

A single pinch near a string end waits 300 ms before it becomes Re-tune. If the other hand pinches within that time, it is the start of a new string instead.

## Instruments and playing styles

**Which fingers** you pinch with choose the instrument; **how many fingers** you pinch with choose the playing style. Six instruments and seven styles are all in the first release.

**Instruments** (single-finger pinch on each hand; either hand can do either side):

| Hand A | Hand B | Instrument | String colour | Full range |
| --- | --- | --- | --- | --- |
| Index | Index | Acoustic guitar | Solar #FFC24B | E2–E5 |
| Middle | Middle | Violin (pluck or bow) | Rose #FF4F7B | G3–E6 |
| Ring | Ring | Harp | Glacier #5CE1FF | C2–C7 |
| Pinky | Pinky | Oud | Amethyst #A98BFF | D2–D5 |
| Index | Middle | Bass guitar | Jade #3DF0A0 | E1–G3 |
| Index | Pinky | Sitar | Ember #FF7A3D | C3–C6 |

Other single-finger pairs (for example ring + pinky) show a small “no instrument” hint.

**Playing styles** (finger count on each hand):

| Hand A | Hand B | Style | Instrument comes from | What you hear | What you see |
| --- | --- | --- | --- | --- | --- |
| 1 finger | 1 finger | Single | The finger pair (table above) | One note | One line |
| 1 finger | 2 fingers | Harmonic | The single finger: index = guitar, middle = violin, ring = harp, pinky = oud | A bell-like overtone, an octave above the string’s note | One line with a still point at its middle |
| 1 finger | 3 fingers | Arpeggio | The single finger, as above | The chord’s notes one after another; flick direction sets up or down | Three lines that light up in turn |
| 1 finger | 4 fingers | Tremolo | The single finger, as above | Fast repeated picking for about 1.5 s, like oud or mandolin tremolo | One line that shivers rapidly |
| 2 fingers | 2 fingers | Double course | The selected instrument | Two strings an octave apart, slightly detuned for a chorus effect, like a 12-string guitar | Two close parallel lines |
| 3 fingers | 3 fingers | Chord | The selected instrument | A three-note chord from the current scale, strummed with 10–25 ms between notes | Three fanned lines |
| 4 fingers | 4 fingers | Drone | The selected instrument | A soft note that keeps sounding until you mute it, like a tanpura | One thick line with a slow, breathing glow |

If both hands use several fingers but different counts (for example 2 and 3), the smaller count wins.

**Selected instrument.** The last instrument drawn with single-finger pinches stays selected and is highlighted in the legend. Tapping or clicking a legend chip also selects one. Guitar is selected when the app starts. Double course, Chord and Drone strings use the selected instrument, because a multi-finger pinch cannot name one. Bass and sitar have no single-finger key, so in the first release they can be Single, Double course, Chord or Drone, but not Harmonic, Arpeggio or Tremolo.

**Why the finger count and not the exact fingers.** Research on camera hand tracking shows ring and pinky are the weak points:

- In one study, MediaPipe-based fingertip detection scored F1 98.1% for the thumb and 98.0% for the index, but only 94.0% for ring and pinky ([ShadowTouch, UIST 2023](https://www.mingmingfan.com/papers/UIST23-ShadowTouch.pdf)).
- Another study found a 20% error rate for thumb–ring contact, partly from MediaPipe mistakes on hidden fingers ([GestureGPT](https://arxiv.org/html/2310.12821v4)).

Natural multi-finger pinches close from the index first: {index, middle}, then {index, middle, ring}, then all four. Reading only how many fingers touch the thumb works for these natural shapes, and tolerates a misread ring or pinky. An awkward shape like {ring, pinky} still counts as 2.

**Safeguards against misreads**

- The preview label shows instrument and style before the string is pinned, so a wrong reading can be fixed by adjusting the fingers.
- **Calibration** (optional, in settings): hold each pinch for 2 seconds so the thresholds fit your hands and camera.
- **Simple mode**: single-finger pinches only. It is on for first-time users; the guide unlocks the other playing styles step by step, and it can be turned back on in settings, for example with a low-quality camera.

**Fit with each instrument:** a violin chord plays as a triple stop; harp arpeggios and oud tremolo are traditional techniques; a sitar drone imitates its drone strings.

## Sound design

A **longer string plays a lower note**, as on a real instrument, and the notes are spaced evenly along the length, like frets. A harder flick plays louder and brighter.

**Why even spacing rather than exact physics.** A real string’s pitch is inversely proportional to its length (Mersenne’s law), so each octave needs double the length. Two octaves would need a 4× length range, and the harp’s five octaves 32×. Most of the screen would cover only the lowest notes, and short strings would jump between notes at the slightest move. Even spacing keeps every note equally easy to hit.

```latex
\text{note} = \text{top note} - \operatorname{round}\left( \frac{L - L_{min}}{L_{max} - L_{min}} \times (\text{notes in window} - 1) \right)
```

- **L** = the distance between the two anchors divided by your average palm length (wrist to middle knuckle) in the image. Moving closer to or further from the camera does not change the note.
- Starting values to tune: L\_min = 1 palm length, L\_max = 7 palm lengths.
- **Window:** each instrument plays a 2-octave window of its full range (11 notes in pentatonic, 25 in chromatic). Octave up/down buttons move the window.
- **Hysteresis:** the note changes only once the length passes a note boundary by 30% of a step, so a still string never flickers between two notes.
- **Free mode** (no scale): pitch slides smoothly with length, for glides.

**What controls what**

| Your action | Sound effect |
| --- | --- |
| String length | Pitch (longer = lower), snapped to the scale |
| Flick speed | Volume and brightness |
| Where you flick along the string | Tone: warm near the middle, thin and twangy near an end |
| Flick direction | Strum order for Chord and Arpeggio; slight change of attack |
| String position on screen (left/right) | Stereo pan |
| Very hard flick | Brief pitch rise at the start of the note, as when a real string is hit hard |
| Open palm on string | Mute |
| Dragging one end | Pitch bend |

**Scales:** major pentatonic by default (everything sounds good together), plus chromatic, major, natural minor, free, and maqam Hijaz for the oud.

**How the sound is made.** Each note is an [Extended Karplus–Strong](https://ccrma.stanford.edu/~jos/pasp/Extended_Karplus_Strong_Algorithm.html) string model (Jaffe and Smith) running in an AudioWorklet. A short burst of noise circulates in a delay loop as long as one period of the note. Its built-in filters map straight onto the gestures:

| Filter in the model | Driven by |
| --- | --- |
| Pick-position comb filter | Where you flick along the string |
| Pick-direction lowpass | Flick direction |
| Dynamic-level lowpass | Flick strength (soft flicks are darker) |
| String damping filter | Instrument (how long it rings) |
| Tuning allpass | Exact pitch, so high notes stay in tune |

**Instrument voicing:** guitar, bass and oud get different decay times and body filters (the oud is short and woody); the harp rings longest; the sitar adds a light buzz to imitate its curved bridge; the violin is plucked (pizzicato) when flicked and bowed when you slide along it.

**Style recipes:** Harmonic = the note one octave up with a soft attack and pure tone. Arpeggio = three notes 90–120 ms apart. Tremolo = re-plucks at 12–16 per second, fading out. Double course = two voices an octave apart, detuned by about 3 cents. Chord = three voices 10–25 ms apart. Drone = a continuously excited string at low level.

**Sympathetic resonance:** when you pluck, other strings tuned an octave or a fifth away vibrate quietly too, as on a real oud or sitar. At most 2 extra voices per pluck.

**Limits and safety**

- Up to 32 voices at once; when full, the quietest oldest note is dropped first.
- A limiter on the master output keeps six ringing chord strings from distorting or getting painfully loud. A volume slider sits in settings.
- Laptop and phone speakers barely play the lowest notes (the bass goes down to 41 Hz). The bass gets a little added upper harmonic content so it is still audible, and the app suggests headphones.

If the synthesised sounds turn out not realistic enough, a later phase can add recorded samples (open-licence libraries) tuned to each string’s note.

## Visuals and vibration

The string’s movement on screen is driven by the same numbers as the sound, so what you see and what you hear always match.

**How a string is drawn:** four stacked layers, all following the same moving curve.

| Layer | Width | Effect |
| --- | --- | --- |
| Bloom | 16 px, blur 11 | Wide coloured haze; its brightness follows the string’s amplitude, so a pluck flares and fades with the sound |
| Glow | 5 px, blur 2.6 | Tight halo that makes the line read as light |
| Colour | 2.2 px | The instrument colour |
| Core | 0.9 px, #FFF8E7 | White-hot centre, like a filament |

- **Vibration blur:** while a string swings, a faint lens shape in its colour shows the full width of the swing, the way a real vibrating string looks blurred to the eye.
- **Anchors:** a glowing dot with a white centre and a ring that slowly pulses; while pinching, a dashed ring spins around each pinch point.
- **Stretching:** a small spark of light runs along the string from end to end until it is pinned.
- **At rest:** pinned strings breathe: the glow swells and fades over about 4 seconds and the line drifts by about a pixel.
- Each playing style has its own motion, shown live in the design canvas’s Strings board.

**Hand tracking overlay.** Whenever a hand is in view, its tracking skeleton is drawn over it, like hand-recognition software: all 21 joints as small dots, thin lines along each finger and across the palm, rings on the fingertips, and corner brackets around the hand with a small label (for example “HAND A · INDEX PINCH · 98%”). The rings of the fingers taking part in a pinch fill in. A setting can hide the overlay for clean recordings.

**Pinch ring.** While a finger's pinch score is building up but has not triggered yet, a small ring at the pinch point fills in the colour of the instrument that finger would make. When the pinch triggers, one short pulse (no growth with reduce motion). The ring shows for the main player's hands only (anyone's, before there is a main player).

**The skeleton shows the instrument** you are about to make (Phase 1a):

| State | Skeleton colour |
| --- | --- |
| Not pinching | Default overlay colour (ink) |
| One hand pinching | That hand previews the same-finger instrument: index → Guitar, middle → Violin, ring → Harp, pinky → Oud |
| Both hands pinching | Both hands show the pair's instrument (for example index + middle → Bass, index + pinky → Sitar). A pair with no instrument stays default and is tagged “No instrument” |
| Stretching a string | The hands holding it keep the string's instrument colour, even if a finger reading wobbles |
| After letting go | Fades back to the default colour |
| Another person's hands | Faded grey |

- Every colour change is a cross-fade of about 150 ms, restarted from the current mix, so it never jumps. The colour follows the pinch *state*, which already has hysteresis and the 120 ms stability rule, so it cannot flicker at a threshold.
- Instrument colours are the dark-mode or light-mode values from the Instruments table.
- A small Memphis tag with the instrument name sits above the pinch point of each pinching hand, so the colour is never the only cue (for colour-blind players).

**How a plucked string moves:** a real string vibrates as a sum of standing waves (harmonics). Taut draws each string as that sum, with each wave fading over time:

```latex
y(x,t) = \sum_{n=1}^{6} A_n \sin\left(\frac{n \pi x}{L}\right) \cos(2 \pi f_n t) \, e^{-t/\tau}
```

- Aₙ (how strong each harmonic is) comes from where you plucked. A pluck near the end gives a sharp, kinked shape; a pluck in the middle gives a smooth arc.
- Height of the wave = flick strength; τ (fade time) = the instrument’s real decay time.
- Real string speeds (100+ cycles per second) are too fast to see, so the drawing slows the motion down, keeping the ratio between strings. Higher strings still visibly shiver faster than low ones.

**Effects by moment**

| Moment | Effect |
| --- | --- |
| Hand detected | Hand skeleton appears (joints, finger lines, palm, brackets and label); fingertip rings fill as a pinch closes |
| Pinch locks | Small flash at each anchor in the instrument’s colour |
| Stretching | String drawn taut with a slight sag; note name floats above the middle |
| Pin | String “snaps” with one quick wobble and a soft glow burst |
| Pluck | Wave runs along the string, glow brightens, a few sparks fly from the pluck point |
| Ringing | Glow fades with the sound; a faint afterimage trails the motion |
| Mute | String stiffens and dims quickly |
| Delete | String frays and dissolves into particles |

**Camera treatment:** the video is mirrored (like a mirror, so left is left), darkened to about 35% and slightly desaturated. With segmentation turned on, you keep a faint outline glow and the room goes darker still. Hand landmarks are flipped the same way, so strings line up with your fingers.

**Drawn into the video, not the page:** note labels, string effects and the “made with Taut” mark are drawn on the canvas, so they appear in recordings. Buttons and menus are HTML on top and stay out of recordings.

**Comfort and safety:** no full-screen flashes; pluck flashes are small and fade quickly, staying under the three-flashes-per-second limit in accessibility guidelines (WCAG 2.3.1). With the system’s reduce-motion setting on, sparks and afterimages are off and strings vibrate with smaller swings.

## Recording

The record button saves a video of exactly what the canvas shows (you, the strings, the effects) with the instrument sound.

- **Recording canvas:** a separate canvas at a fixed size, 1920×1080 (landscape) or 1080×1920 (vertical, cropped around you). A Retina screen’s canvas can be 2880×1800 or more, which would overload the video encoder.
- **Audio:** the master output feeds both the speakers and a `MediaStreamDestination`, whose track joins the canvas stream. The canvas stream carries video only.
- **Microphone:** off by default. On iPhone, using the microphone switches the audio mode and has been reported to lower playback volume ([WebKit bug 236219](https://bugs.webkit.org/show_bug.cgi?id=236219)).
- **Format:** the app asks the browser what it supports with `MediaRecorder.isTypeSupported()` and prefers MP4.

| Browser | Recorded format |
| --- | --- |
| Chrome / Edge 126+ | MP4 (H.264 + AAC) or WebM |
| Safari on Mac 14+ and iPhone/iPad (iOS 14.3+) | MP4; WebM also from 18.4 |
| Firefox | WebM only |

Source: [addpipe MediaRecorder support table](https://addpipe.com/tech-demos/media-recorder-api-demo/).

**Known file quirks:** both Chrome and Safari write *fragmented* MP4, which plays fine but which some editing and upload tools handle badly; a later phase can convert it to a standard MP4 in the browser. WebM files from `MediaRecorder` are often missing their duration, which breaks seeking, so the app patches the duration before download.

**Test on Safari early:** canvas recordings in Safari have had blank-video bugs in the past ([WebKit bug 229611](https://bugs.webkit.org/show_bug.cgi?id=229611)).

**What is recorded** (rule set in the recognition audit, built in Phase 4):

- **Tracking always runs on the original, unfiltered camera frames.** The worker receives the frame straight from the video element (`VideoFrame` or `ImageBitmap`); the dark wash and colour filter are applied only to a separate display canvas. Checked in the recognition audit.
- **The saved video uses the original camera image, without the dark or colour filter,** with the strings, plucks and effects (and, optionally, the hand skeleton) drawn on top. The on-screen view keeps the filter.
- On bright unfiltered video the string glow may need a slightly stronger outline to stand out; tune this in Phase 4.

**Flow:** tap Record → 3-2-1 countdown → red dot and timer while recording → tap again to stop → preview card with Play, Download and Discard. Limit 60 seconds by default, to keep files small. Nothing is uploaded; files go straight to your downloads.

## UI layout

The camera view fills the whole window; all controls sit on thin floating bars so nothing covers the playing area.

- **Top left:** Taut logo and name.
- **Top right:** camera picker, scale picker, octave up/down, light/dark switch, settings gear, help (?).
- **Bottom centre:** large round record button with the timer beside it.
- **Bottom left:** instrument legend — six colour chips with their finger pairs. Each chip is a button: tapping it selects the instrument for multi-finger strings. A chip lights up when its pinch is detected.
- **Next to the legend:** the current playing style, shown as finger-count dots (for example “●● + ●● Double course”).
- **Bottom right:** string counter (e.g. 3/6) and a “clear all” button.
- **First visit:** a short guide drawn over the live camera (pinch → stretch → flick, then one screen on finger counts), skippable and reopenable from help.
- **Permission screen:** explains that video stays on the device before the browser asks for the camera. A Start button there also switches on sound, which browsers only allow after a tap.
- **Problem screens** with a clear next step: camera blocked, no camera found, camera used by another app, model failed to load, browser too old, too dark, only one hand visible, a hand cut off at the edge of the frame (“step back a little”).

**Phase 1a layout** (the full HUD comes in Phase 3):

- **Laptops and tablets:** string counter (n/6), **Clear all** and **Switch player** (only with 2 or more people in view) at the bottom right. The dev tools panel (dev builds and `?dev`) sits at the bottom left.
- **Phone, portrait:** the same controls in a row at the bottom centre, within thumb reach. The dev tools fold into a small pill at the top right.
- **Phone, landscape:** the controls in a column on the right side, so they never cover the middle of the camera view. The debug readout sits beside the logo.
- **Messages** (“Move your hand back a little”, camera slowing down, gentle notes such as “Six strings is the limit — the oldest one faded away”) stack in one column under the top bar. “Looking for your hands…” sits in the middle (lower in landscape). The switch-player question is a small card in the middle.
- **Instrument picker** (recognition audit; the default): a palette of six instrument chips, in a column at the right edge on laptops and at the left edge on phones (low on the left in portrait, between the messages and the controls row), clear of the other controls. Chips are at least 40 px. Choose by tapping or by pointing at a chip for 0.4 s; a ring fills while you point. The controls hold a two-line toggle button **"Advanced: choose instrument by finger"** (`aria-pressed`): on, the palette hides and finger pairs choose the instrument; remembered on the device.
- Everything keeps clear of the notch and home bar (safe-area insets), and the browser tests check at 390×844 and 844×390 that no two of these overlap.

Controls fade to 30% opacity after 3 seconds without mouse movement, so they stay out of the way while you play. A UI mockup of this layout is in the design artifact.

## Phones and tablets

**Portrait and landscape** (Phase 1a):

- Orientation is never locked, and the camera image fills the screen in either orientation.
- On a rotation, the app asks the running camera for an image of the matching shape (`applyConstraints` with the aspect ratio, about 1280×720 or 720×1280). It does not restart the camera, the hand tracker or the sound.
- Everything goes through one video-to-screen transform, recalculated on every resize and orientation change. That covers the video, hands, strings, tags and taps.
- **Strings live in camera space:** coordinates centred on the image and measured in units of the image's shorter side. A rotation changes the crop of the camera image but not this space. So pinned strings stay in place relative to the camera image, and their length in palm lengths, and so their pitch, does not change.
- If part of a pinned string falls outside the screen after a rotation, it is drawn clipped at the screen edge (Liang–Barsky line clipping). A string wholly outside is pulled in to lie along the nearest edge. Strings are never deleted by a rotation, and plucking uses the visible part.
- **First hand found fast:** the hand model loads, and the GPU runs one warm-up detection, in the background while the start screen shows. Tapping Start then only has to open the camera. Until the first hand is found, a Memphis “Looking for your hands…” pill shows in the middle of the screen.

Phones are in scope for the first release: the same web app runs in Safari on iPhone and iPad and in Chrome on Android, with no separate app.

- **Prop the phone up.** Both hands must be free, so the phone has to stand against something or sit in a stand. The first-visit guide says so.
- **Touch mode** for holding the phone: two fingers on the screen draw a string, and a swipe across it plucks. Touch mode is also a quick testing tool on any device.
- **Camera:** the front camera (`facingMode: "user"`), asking for 1280×720 at 30 fps. Landscape gives longer strings; portrait suits vertical videos.
- **Sound with the silent switch on (iPhone):** by default, Web Audio is muted when the silent switch is on. Setting `navigator.audioSession.type = "playback"` (Safari 16.4 and later) fixes it ([WebKit bug 237322](https://bugs.webkit.org/show_bug.cgi?id=237322)).
- **Adaptive quality: capability tiers** (Round 3; see Latency and performance). The old step-down to 640×480 at under 20 fps is replaced: it did not help, because MediaPipe shrinks the input to 192–224 pixels either way, and the slowdown is GPU heat, not the camera.
- **Screen stays on:** the Screen Wake Lock API where the browser supports it.
- **Layout:** full height with `100dvh`, respects the notch and home bar (safe-area insets), all buttons at least 44 px.
- **Background dimming is off by default on phones:** MediaPipe’s segmenter has returned wrong results with the GPU delegate on iOS Safari ([MediaPipe issue 6142](https://github.com/google-ai-edge/mediapipe/issues/6142)).

## Latency and performance

Target: **under 100 ms from a flick to its sound.** About 100 ms is the usual limit for real-time interaction, and a webcam-to-music research system measured a 60–70 ms full loop on a GPU ([Gesture2Music](https://arxiv.org/pdf/2511.00793)). Listeners start to notice added audio delay at around 49 ms on average when there was none before ([Schmid et al., 2024](https://epub.uni-regensburg.de/59003/1/JND_Audio_Latency.pdf)). A camera instrument cannot match a real guitar, so the plan measures every stage and trims what it can.

| Stage | Rough size (to be measured) | How to reduce it |
| --- | --- | --- |
| Wait for the next camera frame | Up to 33 ms at 30 fps; 17 ms at 60 fps | Ask for 60 fps on laptops and desktops where the camera offers it; phones stay at 30 fps to save power and heat |
| Camera capture inside the device | Varies by device | Not controllable; measure it to know |
| Hand detection | Roughly 10–30 ms | GPU delegate, Web Worker; 2 hands for one person, so MediaPipe follows them frame to frame and skips the palm detector |
| Smoothing filter | A few ms when tuned | Tune the One Euro filter for fast motion |
| Audio output | Small on built-in speakers; much larger on Bluetooth | `latencyHint: "interactive"`; warn when `outputLatency` shows Bluetooth-sized delay |

- **Debug readout:** a dev overlay shows time per stage, using the frame timestamps from `requestVideoFrameCallback` and the audio context’s latency values.
- **One Euro filter tuning,** per its authors: set beta to 0 and lower the minimum cutoff until still hands stop jittering; then raise beta until fast moves stop lagging ([1€ filter](https://cristal.univ-lille.fr/~casiez/1euro)).
- **Predictive plucking** (optional, off by default): trigger a pluck about one frame early by extending the fingertip’s path. Off by default because it can cause false plucks.
- **Frame budget:** at 30 fps each frame has 33 ms; detection + gestures + drawing should stay under about 20 ms on a mid-range laptop.

**Responsiveness (Round 1.5)** (`npm run audit:loop`, `src/dev/loopStats.ts`)

- **What caused the "occasionally unresponsive" moments.** On the laptop pinch test, 101 of the 107 gaps longer than two frames came straight after a **pose run**. Pose ran in the hand worker after the hands, on the same frame, so the hand result waited for it and the next camera frames were skipped: the next result came 134 ms later instead of 67. Pose ran on 1 in 8 frames, more often while fewer than 2 hands were found, exactly when a hand had just been lost. On the phone, only 5 gaps were this long. The other causes were small: one detection spike each, and losing or finding a hand (MediaPipe re-runs its palm detector: +30 ms on the laptop, +40–50 ms on the phone). The main thread was not a cause: the whole play pipeline takes about 0.2 ms per result (99%: under 1 ms).
- **Fixed:** pose has its own worker (`pose.worker.ts`), so it never holds up hand tracking. Its result goes with the next hand result, and to the hand worker for the far-hands zoom. With that, the pose search runs every 250 ms (was 500) while fewer than 2 hands are found. In a browser A/B with the fake camera (no hands, so the search case; a slow test machine), the new build processed twice as many frames: 2.3 vs 1.1 and 1.9 vs 0.9 per second.
- **One frame at a time stays:** while the worker is busy, newer camera frames are skipped rather than queued, so a slow frame never delays the ones after it with stale work.
- **Instrumented:** the dev readout's first line shows, over the last 10 s: drawn fps, detections per second, camera-to-result lag (median and 90%), the worker's time per frame, the main thread's time per result, camera frames skipped, main-thread long tasks (PerformanceObserver `longtask`, over 50 ms), and re-find crops (found / searched). Recordings save these per frame (`frame.loop`).
- **Time to find a lost hand again:** before re-find crops, a hand lost while in view took a median of 233 ms to be found again on the laptop (90%: 334 ms, worst 934 ms) and 167 ms on the phone (90%: 234 ms, worst 634 ms), with 4 not found within 2 s. A re-find crop searches on the very next frame. The new numbers come from the Angles test and play recordings (Round 2).

**Smoothness between detections (Round 1.5)** (`src/tracking/renderPredict.ts`)

- Detection runs 12–14 times a second; the screen draws about 60. Each tracked hand is drawn where it is predicted to be at screen time, from the velocity of its last two smoothed frames. Never more than 100 ms past its newest detection, with the velocity decaying (80 ms time constant), so a hand that stops overshoots by little. When a new detection arrives, the difference is kept as an offset that fades over about 45 ms, so the drawing glides instead of snapping. Pinch rings, the pick dot and live strings' held ends follow the drawn hands.
- **Only the drawing is predicted:** pinches, pointing and plucks use the detections and the swept-path test, so a prediction cannot pluck a string or start a pinch. `?predict=0` turns it off for comparison.
- **Display filter re-checked** (`npm run audit:smooth`, and the still-moment jitter tests): a higher beta lowers lag but lets pinch-hold noise through. Since the predictor makes up for lag, the display filter now has min cutoff 0.3 Hz (was 0.5) and beta 12, on both devices. That gives less jitter on both measures (clips 26.96 vs 28.75 mm in total; pinch tests laptop 0.38 vs 0.43, phone 0.67 vs 0.74 thousandths of a hand per screen frame) for about the same lag.

**Every angle (Round 1.5)** (`src/tracking/refind.ts`, `src/tracking/detect.worker.ts`)

- **Why hands are lost at hard angles:** MediaPipe follows a hand by cropping around its previous-frame landmarks. When the landmark model is unsure (back of the hand, edge-on, fingers at the camera) or the hand outruns the crop, the hand is dropped. It can then only be found again by the whole-frame palm detector, which sees the frame shrunk to 192×192 and is weak on exactly those views.
- **Re-find crops:** *(Off by default since Round 2: they made most phantom hands; see Tracking configuration.)* the worker remembers each hand's palm centre, size and velocity. When the full frame misses a hand seen within 650 ms, a single-image hand landmarker (IMAGE mode, no tracking state, one hand; detection and presence 0.5) searches a square crop around where the hand should be (2.4 hand sizes, grown by the distance it may have travelled, 22–80% of the image height), scaled to 256 pixels. The palm detector then sees the hand several times larger. A hand found there is mapped back (`source: 'refind'`) and keeps its id through the normal tracking, so pinch and pointing carry on. Because every crop find counts as seeing the hand, a crop keeps following a hand the full frame cannot hold. At most 2 crops per frame; none while the far-hands zoom runs. On the recordings, crops would have run on under 8% of frames.
- **Pose seeds instead of a second hand detector.** No dedicated hand detector qualified: code, weights and training data must all be MIT, Apache 2.0 or BSD, it must run in the browser, and it must be small.
  - The study's YOLO-style detector (WiLoR) is non-commercial and depends on AGPL code.
  - MMPose's RTMDet hand model is trained on FreiHAND (non-commercial) and COCO-WholeBody (non-commercial).
  - Ultralytics and YOLOv7 models are AGPL or GPL.
  - The closest, PINTO's YOLOX-nano body/head/hand (Apache 2.0 code and weights), is trained on COCO images with unreleased labels and would add an ONNX runtime of about 11 MB.
  - The pose landmarker already in the app finds the arm whichever way the palm faces. On a frame with a fresh pose result, each pose hand area (from its wrist, pinky, index and thumb points) with no hand near it gets a re-find crop (`source: 'seed'`).
- **Holding the hand and its state through hard angles:** see Gesture system (hidden fingers) and the coasting and matching rules.

**Camera settings against motion blur (Round 1.5)** (`src/camera/blur.ts`)

- Long exposure smears fast hands. On phones and tablets, where `getCapabilities()` offers them: continuous focus, and at least 24 fps where the camera can do 30 (it may otherwise drop its frame rate in dim light to expose longer, which caps the exposure near 42 ms). `?exposure=short` (dev) tries a manual 1/120 s exposure for comparison.
- After each change the picture's brightness is measured, and a change that leaves it dark (below 0.3, and down by more than 25%) is undone, because a dark image loses hands too.
- Laptops and desktops are only read, never changed. What each camera supports and what was set is saved in recordings (`source.camera`) and in the dev state.
- **Resolution per device:** see Tracking configuration (Round 2): no change; 1280×720 asked, 640×480 as the fall-back.

**Hand tracking reach: far hands and the back of the hand** (`src/tracking/zoom.ts`, `src/tracking/farHint.ts`)

- **Far hands (zoomed-in crop):** MediaPipe's palm detector sees the whole frame shrunk to 192×192 pixels, so a far hand becomes too small to find.
  - **When it zooms:** the pose tracker sees a far-away person (shoulders narrower than 17% of the frame width) and the full frame has found no hand at all for 0.6 s. Round 2 recordings: shoulders measure 21–25% of the frame width at normal phone distance and 18–20% at 1.5–2 m, where the full frame still found the hands.
  - **Crop hands are used only while the full frame finds none,** and the zoom ends as soon as it finds one. (The first version zoomed in whenever fewer than 2 hands were found: on the phone it kept a phantom crop hand at normal distance, and skipping full frames made real hands flicker.) The crop tracker uses stricter confidence (0.6) so a phantom cannot persist.
  - **How:** the worker crops a pixel-square region around that person's wrists and upper body (3.4 shoulder widths, 20–70% of the frame width). It scales the crop to 320–640 pixels and runs a second hand tracker on it, in VIDEO mode so it follows the hands inside the crop. Found hands are mapped back to the full image.
  - **Keeping the crop steady:** it stays put while the hands are well inside it, so the tracker's frame-to-frame regions stay valid, and re-centres only when a hand nears its edge.
  - **Cost:** while zoomed in, both the full frame and the crop run on every frame.
  - **When it ends:** the full frame finds a hand, or 1.5 s pass without a hand in the crop.
  - **Measured limit (Round 2):** at 1.5–2 m the full frame still found the hands (99–100% of frames; hands 10–15% of the frame tall), so the zoom was not needed. But at that size the finger landmarks are too coarse to see a pinch. The zoom cannot fix that: MediaPipe already reads the hand from the full-resolution image. What would help is more camera pixels on the hand (1080p instead of 720p/480p while the player is far, at some speed cost), or a larger gesture for far play. 1080p when far is planned for Phase 5.
  - **Not on the main thread:** the zoom runs only in the worker, and the second tracker loads the first time it is needed. `?zoom=1` (dev) keeps a centre crop on, for testing.
- **Fast moves** (recognition audit; `src/tracking/coasting.ts`, `frameCheck.ts`). MediaPipe follows a hand by cropping around where it was in the previous frame, so a fast move can outrun the crop, and the hand is lost until the palm detector finds it again.
  - **Speed** is the palm centre's speed in the raw landmarks, in hand sizes per second (the same near and far), kept as a recent peak that decays over 250 ms, so a hand lost at the turn of a wave still counts as fast. Fast means at least 1 hand size per second, for a hand seen in at least 4 frames (not a phantom).
  - **Longer coasting when fast:** a hand lost while fast coasts for up to 650 ms (the longest real gap in the swipe recordings was 634 ms), drawn fading, and its predicted path keeps plucking. Slow or still hands keep the normal window. While coasting, the predicted velocity decays with a 100 ms time constant, so the hand glides to a stop instead of flying off.
  - **Same hand again:** a hand found near its predicted position (within 1.5 hand sizes, plus half the distance it could have travelled, at most 3 hand sizes and 45% of the image) keeps its id, and so its pinch, pointing and person. A hand still tracked is always matched to its own detection first, so two hands never swap.
  - **Motion blur:** most frames rejected during fast moves had every bone grow or shrink together by 20–40% with the image landmarks in place. While fast, a frame is checked again with the overall scale taken out, and rejected only if 5 or more bones are still off by 40%, any bone by 2×, or the whole hand by 1.7×.
  - **Readout:** `lost fast` counts hands lost while moving fast and not found again (hands leaving at the image edge do not count).
  - **Results** (pinch-test swipe step): hands lost laptop 3 → 0, phone 2 → 1 (a phantom hand); frames rejected 9 → 5 and 16 → 8. Whole recordings: laptop 22 → 17 losses, phone 10 → 7.
- **Hard angles, edges, overlaps and stalls** (Round 1.5; `coasting.ts`, `frameCheck.ts`, `TRACKING.rejection.turn`, `TRACKING.matching`)
  - **Turning the hand:** when the hand is edge-on (palm normal |z| under 0.5, now or on the last frame) or its palm depth changed by 0.25 or more, a frame the bone check would reject is checked again with the overall scale taken out. The three knuckle bones that lie along the depth axis are left out while edge-on. The frame is still rejected if the scale is off by 1.5×, any bone by 2×, or too many bones are off.
  - **Jump check scale:** the largest of the wrist-to-knuckle lengths and the knuckle width, so a hand turned edge-on or cut off at the edge no longer looks tiny. This removed 98 false "jump" rejections on the phone, nearly all of the resting hand at the bottom edge.
  - **Matching size that survives turning:** each hand's size for matching is a running average of its box, kept at least as large as 1.6 × its rigid palm size (palm bones in 3D × the image scale of the least foreshortened bone), at most twice the box. Edge-on, the box shrinks to about half, which made the turned hand "too far" to match.
  - **Stalls:** when no result arrives for longer than 1.5 frame intervals + 50 ms (up to 1.5 s), the app froze, not the hand, so that time does not count against coasting. Empty results still end tracks as before.
  - **Duplicates:** two detections are the same hand when their landmarks are on average within 0.25 hand sizes, or one box is mostly inside a larger one (a phantom "sub-hand" over the fingers seen side-on). The larger one is kept. No new hand starts within half a hand size of a matched hand's wrist.
  - **Crossing hands:** assignment is one-to-one. A hand still tracked is matched to its own detection first, and a lost hand never takes a detection that a tracked hand is nearer to (on the phone swipe, a lost hand took a stray copy of the other hand 1.8 sizes away). A tie-break by MediaPipe's left/right label was built and tested, but is **off** (`labelVoteMin` Infinity, `labelPenalty` 0) because hands are told apart by position only (see Which hand is which). Switching it on needs a decision.
  - **Results** (pinch-test recordings, replayed):
    - hand ids over the whole test: laptop 19 → 6, phone 9 → 7;
    - new ids during turning, side-on and back-on steps: 11 → 4 and 6 → 5;
    - rejected frames: 35 → 25 and 175 → 49.
    The new ids left are another hand coming into view or a change of hands. Cost: about 5 µs more per frame.
- **"Come a bit closer":** a friendly Memphis hint. It shows when the pose tracker sees a body but no hand has been found for 2 s, or when every hand found is tiny (under 7% of the frame) for 1.5 s. It hides 0.8 s after that stops.
- **Readout:** each hand's size as a share of the frame (`size A 14% B 3% zoom`), and the crop's width when zoomed in. Recordings mark hands found in the crop (`source: "zoom"`) and keep the pose results, so the distance range can be measured from the pinch test's "far" steps.
- **Back of the hand:** the palm detector is weak on the back of the hand, but once a hand is found the landmark model keeps following it from its previous-frame region.
  - **Presence threshold:** that model's own "is the hand still there" score must stay above `minHandPresenceConfidence`, or the hand is dropped and must be found again by the palm detector. It is 0.3 (MediaPipe's default 0.5). The recordings hold only what the tracker returned at these thresholds, so their effect cannot be measured offline; they stay, because the phantoms they may add are full-frame detections, which confirmation and plausibility catch (see Tracking configuration). `?config=baseline` (0.5 everywhere) compares them live.
  - **What catches bad frames:** broken landmarks that this lets through are caught by the bad-frame check.
  - **Other thresholds:** detection stays 0.35 (hands close to the camera), and tracking (box overlap with the last frame) stays 0.5.
  - **Coasting window:** 3 processed frames or 200 ms, whichever is longer, at most 400 ms (MediaPipe-like). Round 1.5 made it 5 frames / 300 ms / 450 ms; the Round 2 ablation found no clear gain from that (laptop: one dropped hand fewer over all recordings; phone: wrong finger 8% → 11%), so it went back (see Tracking configuration).


**Tracking configuration and phantom hands (Round 2)** (`src/tracking/profiles.ts`, `TRACKING.features`, `npm run ablation` → `scripts/ablation.last.txt`, `tests/unit/recognition.test.ts`, `tests/unit/phantoms.test.ts`)

- **The bug:** with one hand on camera, the app drew a second hand in a corner, on an ear or on the face. On the recordings, the phantom hands came from (judged by `tests/helpers/phantomJudge.ts`: tiny next to the real hands, a copy inside a bigger hand, or nowhere near any hand the pose sees):
  - **re-find crops** (most): the single-image landmarker run on small patches "finds" hands about 4% of the image tall in corners, and each find re-arms its own crop, so it keeps itself alive. Phone Angles test 971 phantom detections, phone Pinch test 2 1558, phone Quality check 280; laptop 25.
  - **pose seeds:** a few (phone 12); the **zoom crop** none on these recordings.
  - **the full frame:** copies of a hand inside a bigger one seen side-on (laptop 217), and hands away from the body (laptop 55).
  - **coasting** kept a phantom on screen for up to 450 ms after it was gone.
  Crops also took 21–40% of the phone's tracking time.
- **Every mechanism behind a switch.** `TRACKING.features` (crops, rejection, coasting extras, matching extras, confirmation, plausibility), `TRACKING.confidence`, `TRACKING.coasting`, `TRACKING.oneEuro`, the hidden-finger hold and the display prediction are set together by a profile:
  - **baseline:** MediaPipe as it comes: detection, presence and tracking 0.5, VIDEO mode, 2 hands, a light One Euro filter (min cutoff 2.5 Hz, beta 20), short coasting (3 frames / 200 ms / 400 ms), nothing else.
  - **current:** the Round 1.5 build.
  - **tuned:** baseline plus what the ablation showed helps (below). The default in Round 2; live it felt jittery (Round 2b, below).
  - **new (the default since Round 2b):** see "Default configuration (Round 2b)" below.
  - Live: `?config=baseline|current|tuned|new`, and `?mech=+name,-name` to switch single mechanisms (names in `profiles.ts`). The readout shows a non-default config. The worker gets the thresholds and crop switches at start.
- **Ablation** (every Round 2 recording: Angles test, Pinch test 2, the PR #7 pinch test and the Quality check; phantoms/min, tracked share of visible-hand time, dropped-hand id changes; pinch recall palm / side / back and wrong finger from Pinch test 2):

  | config | laptop phantoms/min | laptop tracked | laptop id changes | laptop pinch recall · wrong | phone phantoms/min | phone tracked | phone id changes | phone pinch recall · wrong |
  |---|---|---|---|---|---|---|---|---|
  | baseline | 3.0 | 98% | 19 | 78/17/90% · 5% | 1.3 | 99% | 2 | 71/4/86% · 7% |
  | + re-find crops | 3.2 | 99% | 19 | 78/18/90% · 5% | **10.1** | 99% | 2 | 72/4/86% · 7% |
  | + pose seeds | 3.0 | 98% | 19 | = | 2.3 | 99% | 2 | = |
  | + zoom crop | 3.0 | 98% | 19 | = | 5.9 | 99% | 2 | = |
  | + longer coasting | 2.6 | 98% | 17 | 77/16/90% · 5% | 1.1 | 99% | 1 | 72/4/86% · **9%** |
  | + motion-aware coasting | 2.9 | 98% | 19 | 78/16/90% · 5% | 1.2 | 99% | 2 | 71/4/86% · **9%** |
  | + bad-frame rejection | 3.7 | **96%** | **29** | 77/18/90% · 5% | 1.3 | **96%** | **17** | = |
  | + stall-aware coasting | 3.0 | 98% | 18 | = | 1.3 | 99% | 1 | = |
  | + duplicates | **0.7** | 98% | 15 | 78/19/90% · 6% | **0.5** | 99% | 2 | = |
  | + confirmation (3 frames) | **1.4** | 98% | **9** | 78/18/75% · 5% | **0.4** | 99% | 2 | = |
  | + plausibility | 2.4 | 98% | 20 | = | 1.1 | 99% | 2 | = |
  | + stable size, stray guard, label tie-break, hidden-finger hold, edge cut, prediction, display smoothing | ±0.3 | = | ±1 | ±2 pts | = | = | ±1 | ±2 pts |
  | current (Round 1.5) | 0.8 | 96% | 14 | 80/18/89% · 5% | 12.2 | 96% | 7 | 68/4/79% · 8% |
  | **tuned** | **0.1** | 98% | **5** | 80/20/75% · 6% | **0** | 99% | **0** | 68/4/86% · 8% |

  "=" is the same as baseline. Laptop back recall 90 → 75% is one step (pinky from the back), which every configuration gets wrong; the per-angle coverage below is what counts for the hand.
- **Kept (tuned):** duplicates, confirmation, plausibility, stall-aware coasting, the label tie-break (no effect on the recordings; kept for crossing hands, as decided), the lowered thresholds (live only), the display filter (0.3 Hz / beta 12) and drawing between detections (both display only), and the edge cut-off (a hand cut off at the image edge is not read; its own switch since Round 2).
- **Removed from the default** (still behind switches): re-find crops, pose seeds and the zoom crop (phantoms, and a fifth of the phone's time), bad-frame rejection (drops real hands: tracked 98 → 96%, ids 19 → 29), longer and motion-aware coasting (phone wrong finger 7 → 9–11%), stable size, the stray guard, and the hidden-finger hold (no gain; wrong finger 5 → 6%). Without the zoom crop, far hands rely on the full frame (it found them at 1.5–2 m in Round 2) and the "Come a bit closer" hint, which stays; far play needs more camera pixels (Phase 5).
- **The phantom rules** (`coasting.ts`, `TRACKING.plausible`):
  - **Confirmation:** a new hand is drawn and used only after 3 detections in a row (about 200 ms); until then a missed frame drops it, and it never coasts. A hand found again where a confirmed hand was lost (within 1.5 s and 1.5 hand sizes) is confirmed at once, so a flickering real hand is not delayed.
  - **Plausibility,** for a new hand and again on every frame until confirmed (and while young, when a pose result comes): at least 7% of the image height; at least 40% of the size of another confirmed hand; and when the pose sees the person (a result within 400 ms), near one of their hands or wrists (1 hand size, growing with the pose result's age, at least 15% of the image). Without a pose result the pose rule does not apply.
  - **Duplicates:** a second detection mostly inside or on top of a hand is dropped before matching.
  - **Result:** phone 0 phantoms on every recording (Round 1.5: 12.2/min); laptop 0.1/min: one borderline track in Pinch test 2 (263.5–266.3 s, point and flick with both hands), 12 of whose detections look real and 14 not.
- **Per angle** (Angles test, share of frames tracked): phone 100% at every angle, with and without a pinch (Round 1.5: 75–100%). Laptop 100% except pinky side 88%, back of the hand with a pinch 62% and tilted down with a pinch 81% (baseline: 88%, 66%, 81%; Round 1.5: 88%, 85%, 77%, and lower at most other angles because of rejection).
- **Debug view** (`?dev=1`): **"Colour hands by source"** colours each drawn hand by where it came from: full frame (cyan), re-find crop (pink), pose seed (orange), zoom crop (violet), coasting (grey), drawn ahead of its detection by 50 ms or more (yellow). The label adds the source and the hand's age in detections. MediaPipe's web API gives no presence score per hand, so the label shows the handedness score (as always). **"Raw MediaPipe only"** draws exactly what the tracker returned for the newest frame, without confirmation, smoothing, coasting or prediction.
- **Camera and speed** (Quality check, Angles test; per-frame detection times): the only quality runs are 640×480 on the GPU on each device, so resolution and delegate could not be compared directly (the res=720 and CPU runs were not recorded). What the data shows:
  - **laptop:** detection time follows the number of hands (no hand about 26 ms, 1 hand 52–58 ms, 2 hands 66–80 ms); 11–15 processed fps. Its webcam already falls back to 640×480 (too slow at 1280×720).
  - **phone:** 1 hand at 1280×720 took 14–18 ms, the same as 640×480 (15–19 ms): MediaPipe shrinks the input to 192–224 pixels either way. After about a minute every phone run slows to 37–44 ms per frame at either resolution (heat), and processed fps falls from 28–30 to 8–10.
  - **Chosen:** no change. Ask for 1280×720, keep the existing fall-backs to 640×480, GPU with CPU only as a fall-back. Tracked share was 99–100% at both phone resolutions.
  - **Brightness check fixed:** a phone undid "at least 24 fps" because one frame sampled while the camera reconfigured measured 0.12 (from 0.66). The check now takes the median of 5 samples and, if it looks too dark, samples again 2 s later before undoing.

**Default configuration (Round 2b)** (`src/tracking/profiles.ts` `new`, `npm run audit:display` → `scripts/display-audit.last.txt`, `npm run audit:fast` → `scripts/fast-moves.last.txt`, `tests/unit/pinchDepth.test.ts`)

- **Live comparison (Round 2):** baseline felt smoothest (3.5–4/5), tuned 3/5 ("the hand skeleton is sometimes jittery"), current 2/5. So the default starts again from baseline, adding back only what costs no smoothness.
- **Display audit** (the app's drawing simulated at 60 Hz between detections, Angles test and Pinch test 2): drawn fingertip and wrist travel while the hand is held still, bone-length wobble while still, lag behind the next detection while moving, blinks.
  - **What made tuned jittery: display prediction.** Extrapolating each joint between 10–15 fps detections overshoots and corrects: on a still hand, drawn travel +24% (laptop) / +28% (phone) and bone wobble +14% / +26%, for no lag gain. Without it, tuned's still-hand travel drops 18% / 32%. The heavy filter 0.3/12 hid part of this, and its own cost is lag (+8%). Confirmation, plausibility, duplicates and the label tie-break do not make the drawing less smooth (they lower blinks and still-hand travel). The lowered thresholds (0.35 / 0.3) can only be judged live; they are off.
  - **Display filter:** One Euro min cutoff 1.5 Hz, beta 5 (`STEADY_EURO`): still-hand travel −10% and wobble −6% against baseline's 2.5/20, lag +0.002 hand sizes. Gestures keep the light contact filter.
- **`new`:** detection, presence and tracking 0.5, VIDEO mode, 2 hands, no crops, no pose seeds, short coasting, display filter 1.5/5, no prediction, plus duplicate dropping, the left/right tie-break, motion-aware coasting and the pinch edge cut-off (a pinch rule only). Off, behind `?mech=`: confirmation, plausibility, stalls, rejection, longer coasting, prediction, hidden-finger hold, lowered thresholds, crops and seeds. On the recordings: 0.5 phantoms/min (baseline 2.1, tuned 0.05; `?mech=+plausibility,+confirmFrames` brings it to tuned's level with no smoothness cost measured, but they delay a new hand by 3 detections).
- **Side-on false pinches:** a pinch never starts on image overlap alone. It also needs the thumb near the finger in MediaPipe's 3D hand landmarks (`GESTURES.pinch.depth`: distance to the finger's last bone over the 3D palm length; palm-on and back-on index 0.45, middle and ring 0.6, pinky 0.55; side-on index 0.75, middle 1.0, ring 0.9, pinky 0.6), and side-on the ring and pinky need a score 0.05 higher. Side-on MediaPipe's depth is poor (real ring pinches up to 1.27 palm lengths, where the index looks nearest), so only the pinky gets a strict side-on limit: the false Oud with the pinky towards the camera was 0.76.
  - Pinch starts while the hand is open and side-on, or reading the wrong finger at an angle (Pinch tests 1 and 2, Angles tests): 4 → 0 (Pinch test 2: index wrong 6% → 0, middle 20% → 0, ring 10% → 0 side-on).
  - Cost: side-on recall Pinch test 1 laptop pinky 85 → 80%, phone ring 43 → 0% (read as palm-on with a 3D gap over 1); Pinch test 2 laptop side-on 18 → 4%, pinky 29 → 0%.
- **Fast moves** (hands lost in swipe / point-flick / move steps while a hand was still in view, both pinch tests): new without motion-aware coasting 12 laptop / 8 phone; with it 4 / 6, wrong finger unchanged (0% / 6.7% on Pinch test 2) and no change in the display audit, so it is on. Longer coasting for every hand (which raised phone wrong finger before) stays off. A coasting hand keeps plucking along its predicted path (`pluck.ts`), so a fast flick still plucks while the skeleton blinks.
- **Fixtures** are stored gzip-compressed (`.json.gz`; `tests/helpers/fixtures.ts` reads both), with per-frame decisions dropped (the decision log keeps them) and landmarks rounded to 5 decimals: 98 MB → 10 MB in the working tree. `tests/fixtures/synthetic-two-hands.json` stays plain (the browser test loads it through the file input).

**Round 3: QA round 1** (`docs/qa/`: two independent reviews, the synthesis, results before → after; `scripts/qa/round3-*.script.ts`)

After live testing of Round 2b, two reviewers (vision and devices; gestures and experience) worked separately; [round1-synthesis.md](qa/round1-synthesis.md) merges them, and [round1-results.md](qa/round1-results.md) has the numbers. What changed:

- **Strings:** the forgiving release, slip / re-grab / pin at the last closed point and the 1.5 s arm window (Gesture system). Picker mode, accidental releases per minute of holding: laptop 10.6 → 5.8, phone 6.5 → 3.0; wrong-length pins 9.0 → 3.4 and 5.0 → 1.0; pin error 0.24 → 0.04 palm lengths.
- **Touch, picker mode (the default):** the index finger starts by **image distance**: thumb tip to index tip, over the hand size, at most **0.225** (off at 0.45), gated by the classifier (the four fingers' scores add to at least 0.4, so it is never image overlap alone). The other fingers start by the classifier as before. A hand under half the size of the largest hand (a phantom copy) can't start a distance pinch. Any-pinch recall palm-on laptop 87 → 100%, side-on 21 → 55% (phone 22 → 50%); false pinches laptop 1.16 → 1.55/min, phone unchanged.
- **Classifier vs distance rule:** QA-2 measured the plain distance rule beating the classifier on palm-on index pinches across devices. The classifier still does the other fingers, finger-pair mode, and the gate. Finger-pair mode keeps the classifier only.
- **Self-calibration** (`GESTURES.pinch.selfCal`, `selfCalibration.ts`): learns the player's touching distance (pinches held 300 ms or more) and open distance (still, palm-on or back-on, open frames) and moves the index distance start between them, within 0.85–1.15× of 0.225 and never above half the open distance; nothing before 5 pinches and 60 open frames. On the recordings it changes nothing measurable (false pinches the same on, off or tighten-only); it guards players whose touches read wider.
- **Hidden contact:** a held pinch is kept while the 3D thumb–finger distance stays closed, at every rotation (unit tests at 0, 45, 90, 135 and 180°).
- **Orientation** (`GESTURES.pinch.orientation`, `handPose.ts`):
  - **left/right lock:** after 5 confident labels (score ≥ 0.9) a hand's label is locked; it changes only after 1 s of confident contrary labels;
  - **no palm↔back jump** without passing side-on within 400 ms: such a jump (a flipped skeleton) is held as the old face for 700 ms, then believed;
  - **one player's two hands** of similar size never both carry the same confident label: the less sure one is read as the other hand.
  - Palm/back correct on the Angles test (laptop): 60 → 72%; other recordings within 1.2 points. Long flipped-skeleton runs (laptop-2, 58–60%) need the pose-based check (deferred). In finger-pair mode the jump guard costs one false pinch on the laptop recordings (0.78 → 1.16/min).
- **Close range:** "Move back a little" when the hand's larger side is over 50% of the image's short side, or a big hand was lost and not found again; "come a bit closer" from 15% of the frame on laptops and 10% on phones; dashed hand outlines until the first hand is found, and a longer "Looking for your hands" message.
- **Responsiveness:** display filter 1.5 Hz / **beta 20** (`RESPONSIVE_EURO`): lag laptop 45 → 25 ms, phone 40 → 20 ms (baseline about 20), still-hand jitter 5.2 → 5.3. The pose model runs only after a hand result has arrived, never alongside it; in `new` it searches every 2 s. Plausibility is on in `new`. Display prediction stays off.
- **End-to-end latency readout** (`?dev=1`, loop line): `e2e decide/drawn`, from the camera's capture time (`requestVideoFrameCallback` metadata) to the gesture decision and to the frame drawn. QA-1 estimated about 200 ms (`new`, Round 2b) against 175 ms (baseline); the filter accounted for 20–25 ms of that. Live numbers need a human.

**Capability tiers** (Round 3; `src/tracking/tiers.ts`, `deviceInfo.ts`, `slowHint.ts`)

| tier | chosen when | worker time per frame (first measurement) | pose search / census | display filter | drawing | glow |
|---|---|---|---|---|---|---|
| high | desktop or laptop, not weak | under 40 ms | 250 ms / 1 s | 1.5 Hz / beta 20 | 60 fps | yes |
| medium | phone or tablet; weak desktop (2 cores or fewer, or 3 GB or less) | under 80 ms | 2 s / 4 s | 1.5 Hz / beta 20 | 60 fps | yes |
| low | CPU delegate or software GPU; weak phone | slower | 4 s / 8 s | 1.5 Hz / beta 30 | 30 fps | single halo, no blur |

The camera is asked for 1280×720 in every tier (QA round 2: dropping to 640×480 restarted the camera and saved nothing, as MediaPipe shrinks every frame to 192–224 pixels).

- **Weak:** 3 GB of memory or less (where the browser says); on desktops also 2 CPU cores or fewer. Android tablets (touch screen, no fine pointer) count as phones. The WebGL renderer, cores, memory and user agent are saved in recordings (`source.device`).
- **At run time** (`TierController`, reworked in QA round 2): the tier is first set from the median worker time of the first 20 results with a hand in view (that is also the highest tier it may later return to). From then on, the median of the last 5 s is compared with a **reference per hand count** (0, 1 or 2 hands, each learned from its first 60 results or 30 s), so a second hand coming into view is not read as the device slowing down. 1.5× its reference → one tier down; all under 1.2× for 60 s → one tier up, never above the first measurement. At least 10 s between changes. Replaying the recordings: laptops settle once at medium; phones step down on real heat (19 → 29–75 ms after 17–35 s). **Heat:** Compute Pressure (`PressureObserver`, Chromium) "serious" steps down one tier, "critical" goes to low; elsewhere the measured slowdown does it.
- **Slow device message:** if fewer than 6 hand results per second arrive for 15 s, a message says hand tracking is slow on this device, that closing other apps and tabs helps, and that Chrome or Edge usually run it fastest. Touch mode (Phase 1b) will be offered there once it exists.
- `?tier=high|medium|low` fixes a tier (dev); the loop line shows the tier. Compare tracking profiles with the tier fixed (`?config=new&tier=medium` against `?config=baseline&tier=medium`), or the tiers' own changes get mixed into the comparison.
- `?detectfps=N` (dev, QA round 2): sends at most N camera frames per second to the hand tracker, for an A/B of cooler phones against responsiveness. Not the default (live check needed).

**QA round 2** (`docs/qa/round2-*.md`: two fresh reviewers; [round2-results.md](qa/round2-results.md) has what was fixed, the numbers and what is deferred)

- **Strings:** the slip rules above (3 s while the other end is held, 200 ms after a final opening, 400 ms after a lost hand, no pin with both hands gone), a 1.2 s pin history, re-grab only by a hand of similar size, a fist that is still touching in 3D is not a release, and the pinch ring empties while the fingers open. Picker mode: wrong-length pins per minute of holding (counted when an end slipped while the other was held, or pinned off its stretch) laptop 9.0 → 1.5, phone 5.0 → 0.5; accidental releases 10.6 → 5.4 and 6.5 → 3.0.
- **Orientation:** the palm↔back jump guard is **off** (`jumpGuard: false`): it cost finger-pair mode laptop palm-on recall 86 → 78% and false pinches 0.78 → 1.16/min, and picker palm-on 93 → 87%. While a jump is pending (guard on, for tests) the hand reads side-on, never the wrong face. The left/right lock resets after the hand was coasting. Two hands of one player with the same label are told apart **by position** (the one further right in the image is "Left", mirrored), not by score; under 0.15 of the image apart nothing is changed. Palm/back correct (`scripts/qa/round3-orient.txt`, shipped: lock + same-label): laptop 97.7%, laptop-2 60.0%, angles/laptop 70.2%, phone 93.8%, phone-2 96.4%, angles/phone 78.7%.
- **Self-calibration** learns only from the main player's hands and not from small copies; the classifier may start the index on a small hand (the distance rule may not).
- **Tiers:** budgets 40 / 80 ms; the camera resolution is never changed (it restarted the camera and did not help); the controller compares each hand count (0, 1, 2) to its own reference; low census 8 s.
- **Distance hint:** "Move back" at the image edge needs the hand's larger side over 35% of the short side (phone-2 showed it 30% of the time for hands passing the edge; now under 2%).
- **Camera:** the `<video>` is hidden visually, not with `display:none` (Safari may stop presenting frames, and then no frame callback ever comes). Capture times over 500 ms old are ignored. Android tablets (a touch screen with no fine pointer) count as mobile. Firefox reads the WebGL renderer without the deprecated debug extension.
- **Guided play:** three **stretch-and-pin** tasks, one per view ("Pin a Harp string at G3").

## Testing and quality checks

Claude Code cannot see a webcam or hear sound, so the plan gives it tools that test the app without either. You record your hands once; after that, every change is checked automatically.

1. **Landmark recorder:** a dev button saves your hand landmarks with timestamps to a JSON file while you perform. Record one set of fixtures covering every pinch shape on both hands, all seven styles, slow and fast plucks, mute, grab, delete, re-tune, a hand leaving the frame, and a dim room.
   - **Pinch test** (`?dev=1`): a guided recording of 4 minutes, 98 steps, with the total time and step count on the first card. It covers:
     - for each hand, each orientation (palm, side-on, back) and each finger: open hand 2 s, pinch and hold 2 s, release 1 s;
     - 10 s of moving around without pinching in each orientation;
     - "Point your index finger" and "Point and flick through the air", palm-on and side-on (no pinch should be detected);
     - "Swipe your whole hand quickly";
     - "Step back to about 1.5–2 m", then open, pinch the index and release (labelled `far`).

     Every frame carries its instruction label and the pose results. It saves `taut-pinch-test-<date-time>.json`, which replays with the normal replayer and is used to measure recall, wrong-finger rate, false pinches, false points and delay.
   - **Pinch test 2** (training data, about 5 minutes): side-on with the pinky towards the camera for each finger and both hands, twice each; "pinch palm-facing, then slowly turn side-on while holding" for each finger (labelled `turn`); palm-facing and back-facing pinches once more; "Point and flick quickly back and forth" and "Swipe your whole hand quickly", 8 s each.
   - **Guided play** (test data, at most 4 min 41 s; never used for training or tuning; `src/dev/guidedSession.ts`): 15 tasks that **wait for the player**, so it can be finished while recognition is imperfect. Four tasks per view (palm, side-on, back; one get-ready card per view), each instrument twice in two different views, never the same instrument twice in a row, in an order from a seed. It runs in the mode in use when it starts, saved with the recording: in picker mode a task says "Make a Violin string — choose Violin on the palette, then pinch both index fingers"; in finger-pair mode "Middle finger on both hands". A task ends when a string of the asked instrument is made ("Got it!", 1.5 s), when the player presses **Skip**, or after **16 s** (it then skips itself; Retry does not restart the time, so the test never passes 5 minutes). **Stretch and pin** (QA round 2): after each view's four tasks, one task asks for a string pinned at a note in the middle of the instrument's range ("Pin a Harp string at G3 — stretch until the string shows G3, then let go with both hands"); it succeeds when a string made in the task pins within 2 semitones of the target, and a pin elsewhere is a failed try with its note saved (`targetNote`, `pinned`). At each new task only pinned strings are cleared, so a string still being stretched can finish. The guided report (`npm run guided`) counts, per recording replayed with the current code, ends that slipped while the other was held, how many were re-grabbed or pinned anyway, and the stretch-and-pin results. **Retry** clears the strings and counts a new try. The first card shows the task count and the most it can take. Bookkeeping per task: every string made is a try, and a wrong instrument is a failed try; Retry with no string made since the last try is a failed try with no string. The recording saves per task the outcome (success, skipped, timeout), tries, wrong-instrument tries, no-string tries, the instruments made and the time taken (`guidedPlay`, version 2, in the recording), and every frame is labelled with the card running at its time. The first Guided play (fixed 5 s cards, about 5.5 minutes) was too hard to complete; its files still read and replay.
   - **Angles test** (Round 1.5, about 2 minutes): for each hand, a slow full turn (palm → thumb side → back → little-finger side → palm), then fingers pointing at the camera, tilted up and tilted down; once with an open hand and once holding an index pinch. Each card is labelled with its angle. `npm run angles` reports, per angle: the share of frames where MediaPipe saw the hand and where the app kept it, frames found by re-find crops, id changes while turning, pinches held through the turn, and jitter. It also reports the same with the crop-found hands removed, which estimates the hand tracker alone on the same movements.
   - **Quality check** (about 1 minute): open hand still, then a pinch of each finger, palm-on and side-on. Record it once per setting to compare camera resolutions (`?res=480`, `720`, `1080`) and the GPU and CPU (`?delegate=cpu`); the readout shows the delegate, processed fps and detection time.
   - Pinch test 2, Guided play and Quality check always save a decision log. The cards show the total time and step count on the first card, and each test stays under 7 minutes.
   - **How recognition is measured** (recognition audit): the main number is Guided play's **correct instrument on the first try**, per view, on recordings never used for training or tuning (`npm run guided`, `tests/helpers/guidedEval.ts`). For version-2 files it first reports, per view and mode, success on the first try, average tries, skipped (Skip or time limit) and wrong-instrument tries, from the saved results. For every file (old ones too) it also replays the recording and reports the wrong-instrument and no-string rates, an instrument confusion matrix, and for every miss the **first stage that went wrong**: hand lost, landmarks (the thumb never nearest the asked-for finger), classifier (contact visible but the probability stayed under `on`), temporal rules (the probability was there but no pinch of that finger started first) or string logic (the right pinches, but not within 300 ms or not the main player). `npm run audit:pinch` reports per-finger confusion matrices (index, middle, ring, pinky, none) of each step's first pinch, per orientation, plus landmark jitter and fast-move losses.
   - **Why the PR #7 numbers looked better than play:** each cell was 2 pinches; "held-out" models were trained on the other half of the same session; the thresholds were tuned on the same data; recall was the share of hold time with the right finger from contact plus 150 ms, on any hand, so a wrong first pinch that corrected itself still scored; the contact moment came from the same smoothed landmarks, hiding the delay; and the pinch test is easier than play (one hand at a time, held still for 2 s, no string to make).
   - **String measurements (Round 3):** `scripts/qa/round3-measure.script.ts` (`PINCH_MODE=picker|fingers`; `GEST='{json}'` and `TRACK='{json}'` override gesture and tracking settings) reports touch recall, wrong finger, false pinches and delay per view and device, and for strings accidental releases and wrong-length pins per minute of holding, pin error, release delay and false-hold share. `round3-orient.script.ts` reports palm/back correctness with each orientation guard. `npm run guided` also replays each Guided play file and lists strings pinned under 80% of the longest they were stretched to, and ends that slipped, were re-grabbed or pinned on their own.
   - **Pinch score bars** (`?dev=1`, in the dev panel): each finger's live score with the on and off thresholds, and each hand's orientation, also shown in the readout.
2. **Unit tests (Vitest)** feed those fixtures to the gesture engine and string model and check the events that come out, e.g. “Chord string on guitar, pinned at G3”.
3. **Audio tests** render notes offline with `OfflineAudioContext` and check that each is in tune within ±5 cents. Another test checks that six ringing chord strings never peak above −1 dBFS after the limiter.
4. **End-to-end tests (Playwright: Chromium, Firefox, WebKit)** feed a recorded video of your hands to the app as if it were a camera, using Chrome’s `--use-fake-device-for-media-stream` and `--use-file-for-fake-video-capture=hands.y4m` flags ([WebRTC testing docs](https://webrtc.github.io/webrtc-org/testing)). The app exposes its state to the test in dev builds, so the test can check that strings appear.
   - **Browsers (Round 3):** the Playwright suite runs in **Chromium and Firefox** (Firefox's own fake camera: `media.navigator.streams.fake`). **WebKit** (Safari's engine) has no fake camera in Playwright, so it runs only the tests that replay recordings, plus the page load and sound checks; it runs on CI (Linux), in its own job that does not block merging yet.
5. **Continuous integration:** GitHub Actions runs all tests on every pull request (unit tests, then the browser tests in Chromium and Firefox; WebKit separately); merging is blocked if the main job fails.
6. **Manual check before each release** on real devices:

| Device | Browser | Check |
| --- | --- | --- |
| Laptop with built-in camera | Chrome, Safari or Edge, Firefox | All gestures and styles; recording in MP4 and WebM |
| Laptop + external USB webcam | Chrome | Switching cameras while playing |
| iPhone, propped up | Safari | Sound with silent switch on; recording; speed after 10 minutes |
| Android phone, propped up | Chrome | Speed; recording |

Also check: a dim room, a bright window behind you, long sleeves, and a second person walking into view.

**Browser and device support** (Round 3; `src/tracking/support.ts` checks at start and says what to do)

| browser | hand tracking | sound | notes |
|---|---|---|---|
| Chrome / Edge, recent (desktop, Android) | GPU in a worker | yes | the reference; tested in CI (Chromium) |
| Firefox, recent (desktop) | GPU in a worker | yes | tested in CI with its fake camera; worker `close()` wrapped (MediaPipe issue 6433) |
| Safari 16.4+ (macOS, iOS, iPadOS) | GPU or CPU | yes | WebKit replay tests in CI; camera needs a human check; silent switch handled with `audioSession` |
| Safari before 16.4, or any browser without WebAssembly SIMD (Chrome before 91, Firefox before 89) | no | — | "This browser is too old for hand tracking. Please update it" (Taut bundles only MediaPipe's SIMD build) |
| Firefox for Android | untested | — | expected to work like desktop Firefox; needs a human check |
| any browser over plain http (not localhost) | no | — | "Please open Taut with https://" (the camera needs a secure page) |
| no camera API | no | — | "This browser does not let pages use the camera"; touch mode (Phase 1b) will be the fall-back |

Device classes: laptops and desktops start in the high tier, phones and tablets in medium, software-only graphics in low (Capability tiers, above).

## GitHub, open source and the Claude Code workflow

One public repository, [github.com/karim-atx/Music-Taut](https://github.com/karim-atx/Music-Taut), which Claude Code fills. This chat keeps the plan and the design; Claude Code writes and tests the code.

**Set up the repo**

1. The repository already exists. Its working folder on the laptop holds the starter files: `CLAUDE.md`, `docs/PLAN.md` and the logo files in `public/`.
2. Export this doc as Markdown and save it in the repo as `docs/PLAN.md`.
3. Add `CLAUDE.md` at the root (contents below).
4. Scaffold with Vite + TypeScript, and set `base: '/Music-Taut/'` in `vite.config.ts`. GitHub Pages serves the site from `/Music-Taut/`, and without this setting every file fails to load ([Vite docs](https://vite.dev/guide/static-deploy)).
5. Add two GitHub Actions workflows: tests on every pull request, and deploy to GitHub Pages on every push to `main`.
6. Download the MediaPipe model and wasm files into `public/` instead of loading them from a CDN.

**What `CLAUDE.md` should say**

- Read `docs/PLAN.md` before starting any task; the plan wins over guesses.
- TypeScript strict mode. No backend, no analytics, no third-party requests at runtime; video never leaves the device.
- `src/gestures` and `src/model` stay pure: no DOM, camera or audio calls, so they can be tested without hardware.
- Every change to gestures or sound comes with tests that use the landmark fixtures or `OfflineAudioContext`.
- One roadmap phase per pull request, with a short note of what to test by hand.
- Never commit secrets; nothing in this project needs any.

**Licence:** MIT for the code. MediaPipe’s code is Apache 2.0 and the fonts are under the SIL Open Font License, all compatible with MIT. Check the hand-model card’s licence before bundling the model file, and list all of them in `THIRD_PARTY.md`.

**Open-source basics:** a README with a short demo GIF and a “Try it” link, a privacy note (no uploads), `CONTRIBUTING.md`, and `good first issue` labels (new scales and instrument voicings are good starter tasks).

**Working between this chat and Claude Code:** decisions and design changes are made here and written into this doc, then re-exported to `docs/PLAN.md`. Claude Code builds one phase at a time and opens a pull request for each, so you can try it before merging.

## Roadmap and decisions

Seven phases, each ending in a working app on laptops and phones:

0. **Foundations:** repo, Vite + TypeScript, test setup, CI, GitHub Pages deploy, bundled model files, and the dev tools (landmark recorder and replayer, debug overlay, touch mode). You record the landmark fixtures at the end of this phase.
1. **Full gesture system with basic sound**, in two pull requests, with a **recognition audit** between them (decision log and live/replay parity, measurement on held-out Guided play recordings, the contact landmarks, fast-move coasting, the instrument preview and fix, and the instrument picker mode):
   - **1a:** create, pin and pluck strings with sound (Extended Karplus–Strong worklet, simple per-instrument voicing, 32-voice cap, limiter); all six instruments; single-finger pinches only (Simple mode); length-to-pitch; the hand skeleton coloured by instrument; phone portrait and landscape; the main player when several people are on camera. Phone basics: Start button, iPhone silent-switch fix, adaptive quality.
   - **Recognition audit rounds:** Round 1 (tools, parity, classifier, coasting, picker); Round 1.5 (responsiveness, drawing between detections, every angle, camera blur settings, Angles test); Round 2 on the new recordings (per-stage errors, confusion matrices, retraining never on Guided play, Angles test before/after). In Round 2, a longer pinch hold is considered **only** when the thumb is moving fast past a finger on its way to another one, never for every pinch, and kept only if Guided play shows it helps. Round 2b went back to plain MediaPipe (`new`). Round 3 (QA round 1 and 2, `docs/qa/`): forgiving strings, the distance start in picker mode, orientation guards, capability tiers, Firefox and WebKit tests, stretch-and-pin tasks in Guided play.
   - **1b:** multi-finger pinches and the seven playing styles, mute, grab, delete and re-tune, touch mode, and the camera picker.
2. **Sound and motion:** full Extended Karplus–Strong voicing per instrument, style recipes, violin bowing, sympathetic resonance, limiter, standing-wave animation and effects.
3. **Brand and UI:** final HUD and legend in light and dark mode, onboarding, settings (scale, octave, volume, Simple mode, calibration), problem screens, reduced motion.
4. **Recording:** recording canvas, MP4/WebM, landscape and vertical, preview, duration fix.
5. **Polish:** latency tuning and optional predictive plucking, more maqam scales, optional sampled sounds, an offline-capable version. **1080p camera when the player is far** (hands under about 15% of the frame), so far pinches can be seen: only on cameras that deliver at least 25 fps at that resolution, otherwise stay at the current resolution.
6. **Cleanup:** remove everything the app no longer needs: dead code and unused files, old or duplicate recordings and fixtures, unused dependencies and model files, dev-only leftovers, old design screenshots, temporary scripts and build caches. Report the repo size, the deployed site size and the local project folder size before and after, and say what is safe to delete locally (`node_modules`, `dist`, test reports).

**Decisions**

- Name: Taut. Longer string = lower note.
- Phones are supported from the first release.
- Finger-count rule as described in Instruments and playing styles: a single finger on one hand picks the instrument for Harmonic, Arpeggio and Tremolo; multi-finger strings on both hands use the selected instrument.
- Bass and sitar skip Harmonic, Arpeggio and Tremolo in the first release; they can be added later if wanted.
- Simple mode (single-finger pinches only) is the default for first-time users; the guide unlocks the other styles.
- Test devices: a laptop with its built-in camera, a separate webcam, and a phone.
