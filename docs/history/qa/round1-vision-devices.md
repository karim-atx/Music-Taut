# QA round 1: vision and devices (QA-1)

Reviewer: QA-1 (vision and devices). Branch `recognition-audit` at `bef5a0e`. No app code or tests were changed.

All measurements are offline, on the recordings in `tests/fixtures/`. The scripts are in `scripts/qa/qa1-*.script.ts`, and each one saves its output next to it as a `.txt`. Run one with:

`npx vitest run --config scripts/vitest.config.ts qa1-<name>`

Unless a section says otherwise, I used **full-frame hands only**. I removed the hands that came from re-find, seed and zoom crops, because the default `new` configuration runs no crops. MediaPipe's full-frame results do not depend on those crops, so the remaining hands are what `new` would have seen.

## Executive summary

1. **Baseline feels faster mostly because of the new display filter.**
   - On real hand paths, `new` (One Euro 1.5 Hz / beta 5) draws the hand **about 45 ms behind** the raw detection. Baseline (2.5 / 20) is about 20 ms behind.
   - When the hand is moving, `new` trails by **twice the distance** (laptop 0.068 vs 0.030 hand sizes; phone 0.096 vs 0.043).
   - Plucks and string ends read these same display landmarks, so plucks are late too, not just the drawing.
   - **1.5 / 20** keeps `new`'s steadiness for a still hand (5.3 vs 5.2 thousandths of a hand per frame) with baseline-like lag (25 ms).
2. **The pose worker slows hand detection.** On frames where pose ran alongside it, hand detection took 34–44 ms longer (laptop 93 vs 59 ms; phone 85 vs 41 ms). Pose runs 4 times a second whenever fewer than 2 hands are found. In `new`, nothing important needs pose that often.
3. **With one hand in view, MediaPipe runs its palm search on every frame.** This is because 2 hands are asked for. On the laptop, one hand costs 52–62 ms against 26–28 ms with no hand. Processing runs only on whole camera frames, so any detection over 33 ms halves the processed rate (30 → 15 fps), and one over 67 ms cuts it to a third (10 fps).
4. **Wrong palm/back readings and flipped skeletons come from MediaPipe itself.** They are common in some sessions and absent in others:
   - two sessions had 0%;
   - laptop sessions on 18 December had 20–24% "flipped skeleton" frames (right label, wrong face) plus 24–32% "wrong left/right label" frames;
   - in the phone Angles test, 50% of palm/back frames had a flipped skeleton.
   - In the bad laptop session, both hands of one person carried the **same** left/right label in 56% of two-hand frames, which is impossible. That makes a cheap check.
   - Locking each hand's left/right label raises correct palm/back readings from 60% to 82% on the laptop Angles test. The flipped skeletons need other evidence (see finding 5).
5. **Close to the laptop camera.**
   - The recordings hold almost no close-up frames (under 1% of laptop hand frames are over 50% of the image). They do show that MediaPipe keeps a hand that **approaches smoothly** up to 100% of the frame. The hand is lost when it leaves the frame or is cut off, and is not found again while it stays close.
   - So the close-range problem is mainly finding a hand again: a big, cut-off palm, a fixed-focus lens (this webcam reports no focus control), and a 640×480 frame only about two hand lengths wide.
   - The best measured range is a hand box of **25–45% of the image height**: losses 0–1% per frame, label flips 0–6%. Small hands (10–20%) do worse on the laptop: losses 5.6%, label flips 13%.
6. **The laptop webcam cannot do 1280×720 at a useful rate.** It offers 1280×720 only as raw YUYV at 10 or 8 fps; MJPEG stops at 640×480 (`v4l2-ctl`). The 640×480 fall-back is right for this camera. The adaptive step-down (detection over 30 ms) is aimed at the wrong cause: detection time follows hand count, pose contention and heat, not camera size.
7. **The phone slowdown happens in the worker, not the camera.** The camera keeps delivering 30 fps. Worker time goes from 17–18 ms to 42–77 ms within 20–30 s (Quality check), and to 75–148 ms in the Angles test with crops on. Detection alone roughly doubles (19 → 39 ms). Lowering the camera size does not help (the plan's own phone numbers show the same). What helps is less GPU work: pose, crops, drawing effects and the number of hands.
8. **Estimated end to end (camera to drawn skeleton):**
   - laptop: about 200 ms with `new` and 175 ms with baseline;
   - phone: about 135 / 115 ms while cool, and about 190 ms or more when hot.
   - That is far over the plan's 100 ms target. Detection and waiting for a free worker are the biggest parts. See the table in finding 1.

## Findings, ranked by expected impact

### F1. The `new` display filter adds lag and half-delays plucks (high)

**Evidence**

- `scripts/qa/qa1-filter-sweep.txt`: One Euro filters run on the raw full-frame tracks of every Angles test, Pinch test and Quality recording.

  | filter | device | still-hand jitter (‰ hand per frame) | lag while moving, ms | distance behind, hand sizes | fast (> 2 hands/s) behind |
  |---|---|---|---|---|---|
  | baseline 2.5/20 | laptop | 6.1 | 20 | 0.030 | 0.031 |
  | **new 1.5/5** | laptop | 5.2 | **45** | **0.068** | **0.085** |
  | 1.5/20 | laptop | 5.3 | 25 | 0.035 | 0.035 |
  | 1.5/40 | laptop | 5.5 | 15 | 0.022 | 0.021 |
  | baseline 2.5/20 | phone | 6.9 | 20 | 0.043 | 0.050 |
  | **new 1.5/5** | phone | 6.1 | **40** | **0.096** | **0.129** |
  | 1.5/20 | phone | 6.2 | 20 | 0.049 | 0.055 |
  | 1.5/40 | phone | 6.4 | 15 | 0.031 | 0.034 |

  `scripts/qa/qa1-vision.txt` (section D) gives the same picture split by speed. At medium speed (2–5 hand sizes/s) on the phone, `new` trails by 0.127 hand sizes and baseline by 0.050.
- Why the gap is so large: the cutoff is `minCutoff + beta × speed` (`src/tracking/oneEuro.ts:42`), and speed is measured in image units per second. A hand moving at 1 hand size per second, with the hand about 0.2 of the image, has a speed of about 0.2. That gives a cutoff of 2.5 Hz with `new` (lag about 1/(2π·2.5) = 64 ms) against 6.5 Hz with baseline (about 24 ms). The speed estimate itself is smoothed at 1 Hz, so a hand that has just started moving gets close to the minimum cutoff.
- **Plucks and string ends use the display landmarks**, not the lightly filtered contact landmarks:
  - `src/gestures/engine.ts:207`: pluck points come from `h.hand`;
  - `src/gestures/engine.ts:197`: a string's pinch point comes from `h.hand`;
  - `h.hand` is `track.last`, the display-smoothed hand (`src/tracking/coasting.ts:650`, `:678`).
  - So `new` delays the sound of a flick, not only the skeleton.
- Why the earlier display audit missed this: `scripts/display-audit.last.txt` measures lag as distance behind the *next detection*, averaged over all moving frames. That gave 0.051 vs 0.049 hand sizes, which hides the difference.
- Motion-aware coasting is not a cause of the lag. It acts only on lost hands, and the display audit shows the same lag with and without it (0.051 / 0.051). It can make a hand drift for up to 650 ms after it is lost while moving fast. That reads as floatiness rather than lag (a guess; a live A/B would settle it).

**Fix**

- Set the `new` display filter to **min cutoff 1.5 Hz, beta 20**. That is `STEADY_EURO` in `src/tracking/profiles.ts:58`, which also sets `TRACKING.oneEuro.image` in `config.ts:40`.
- If players still find it sluggish, try beta 30–40.
- Optional: give plucks and live string ends the contact landmarks (`h.contact`), which use the light filter. That needs care: the contact filter is noisier, and plucks use a swept-path test.

**How to measure**

- Re-run `npm run audit:display` and `qa1-filter-sweep`.
- Targets: still-hand travel within 5% of `new`; moving lag ≤ 25 ms; distance behind ≤ 0.04 hand sizes on both devices.
- Live: compare `?config=new` against `?config=new` with the filter change, using a blind A/B ("which follows your hand better").

### F2. The pose worker competes with hand detection, 4 times a second (high)

**Evidence**

- `qa1-vision.txt`, section D. Hand detection time for frames with at least one hand, comparing frames that carry a pose result (pose ran during that frame) with frames that do not:

  | recording | build | with pose | without | difference |
  |---|---|---|---|---|
  | pinch-test/laptop-2 | pose in its own worker | 93 ms (n=781) | 59 ms | +34 ms |
  | pinch-test/phone-2 | pose in its own worker | 85 ms (n=168) | 41 ms | +44 ms |
  | angles/phone | pose in its own worker | 76 ms (n=228) | 34 ms | +42 ms |
  | pinch-test/laptop | older build, pose run after hands and timed separately | 59 ms | 59 ms | 0 |

  Both workers share one GPU (and on phones, the same power and heat budget). So moving pose to its own worker in Round 1.5 removed the waiting, but not the cost.
- Pose runs often. In pinch-test/laptop-2, 815 of 2,939 frames (28%) carry a pose result.
  - Pose is asked for every 250 ms while fewer than 2 hands are found (`src/tracking/config.ts:81`; `engine.wantsPose` in `src/gestures/engine.ts:128`; called from `src/main.ts:1043` with the raw hand count).
  - In `new`, seeds, zoom and plausibility are off, so pose only feeds the "come closer" hint, the main-player grouping and the number of hands looked for. None of those needs 4 results a second.

**Fix**

- In `new`, set `poseSearchMs` to **1000–2000 ms** (the same as the census).
- Better still, never let pose overlap a hand detection. Send the pose frame only right after a hand result arrives and before the next frame is sent, or skip the pose request while `tracker.busy`.
- Keep the 4 Hz search only when `poseSeeds` or `zoomCrop` is on.

**How to measure**

- Make a new live recording on both devices.
- Targets:
  - share of frames carrying a pose result under 8%;
  - detection on those frames within 10 ms of the others;
  - median worker time down by at least 7 ms on the laptop with one hand (28% × 34 ms ≈ 10 ms expected).

### F3. With one hand, MediaPipe searches the whole frame every frame, and detection time sets the fps in steps (high, laptop)

**Evidence**

- MediaPipe skips its palm detector only when it already tracks as many hands as `numHands`. The source checks that with `NormalizedRectVectorHasMinSizeCalculator` set to `max_num_hands`, then `DisallowIf(image_in, has_enough_hands)` ([hand_landmarker_graph.cc](https://github.com/google-ai-edge/mediapipe/blob/master/mediapipe/tasks/cc/vision/hand_landmarker/hand_landmarker_graph.cc)). Taut asks for 2 (`TRACKING.soloHands`). So with one hand in view, every frame pays for both the palm detector and the landmark model.
- Recorded detection times (`scripts/qa/qa1-survey.txt`) match exactly:

  | device | no hand (palm detector only) | 1 hand (palm detector + 1 landmark run) | 2 hands (2 landmark runs, no palm detector) |
  |---|---|---|---|
  | laptop | 26–28 ms | 52–62 ms | 66–76 ms |
  | phone | 13–17 ms | 18–25 ms (cool) | 27–42 ms |

- A frame is processed only if the worker is free when the camera frame arrives (`src/main.ts:1037`). So the processed rate is 30 ÷ ceil(detection ÷ 33 ms):
  - laptop: 1 hand → every 2nd frame (15 fps); 2 hands → every 3rd (10 fps). Measured skipped frames per processed frame: 1.1–1.5.
  - phone: 1 hand at 18 ms when cool → 30 fps; at 38–44 ms when hot → 15 fps.
- The laptop is an Intel HD 530 (Skylake, 2015) with a GTX 960M that Chrome on Linux normally does not use for WebGL. Its palm detector at 26 ms is about twice the phone's time.

**Fix** (try in this order; each needs a live A/B)

1. **CPU delegate on weak integrated GPUs.** `?delegate=cpu` already exists. Run the Quality check with it on the laptop. One CPU run per frame (wasm SIMD, no threads on GitHub Pages) may beat 26 ms on a 4-core i7. Mind issue [#5826](https://github.com/google-ai-edge/mediapipe/issues/5826): CPU beat WebGL on some phones. If it wins, pick the delegate by a 3-second timing check at start (see Tiers).
2. **Avoid crossing the 33 ms and 67 ms steps.** F2 (less pose overlap) alone can pull 1-hand laptop frames from about 70 ms to 58 ms, and phone frames back under 33 ms.
3. **Experiment, unverified:** `numHands: 1` while exactly one hand has been in view for more than 1 s and no second hand is expected, with a 2-hand check every 300 ms.
   - `setOptions` may rebuild the graph and drop the tracking state, so this needs a measurement first: detection time and tracking continuity on the frame after `setOptions`.
   - Do not ship it without that.
4. **Lighter model, unverified:** a "lite" landmark model is about 2.4× faster in the paper (Lite 6.6 ms vs Full 16.1 ms on a Pixel 3; [arXiv 2006.10214](https://arxiv.org/abs/2006.10214)), with somewhat higher error (model card: 12.0% vs 10.1% MNAE).
   - The Tasks bundle is a zip of `hand_detector.tflite` and `hand_landmarks_detector.tflite` (checked with `unzip -l public/models/hand_landmarker.task`).
   - Google publishes no lite `.task`. Swapping in the legacy `hand_landmark_lite.tflite` would need a test that the Tasks graph accepts it, and a licence check (Apache 2.0, as for the full model).

**How to measure**

- Quality check per device with each option.
- Targets: processed fps with 1 hand on the laptop at 15 or more (now 11–15); with 2 hands at 15 or more (now 10–11).
- The recordings store per-frame `detectionMs` and `loop`.

### F4. Wrong palm/back, wrong left/right and flipped skeletons (high in some sessions)

**Evidence** (`scripts/qa/qa1-orient-runs.txt`, `qa1-orient-fix.txt`, `qa1-vision.txt` section B)

- I used the steps that ask for one hand palm-on or back-on, after 600 ms to settle.
  - The correct mapping comes from pinch-test/laptop, where everything was consistent: palm-on left hand = label Left with the palm triangle turning +; palm-on right hand = Right, turning −; back-on is the opposite.
  - "Silhouette" means a wrong left/right label, but a skeleton that matches the other face of the labelled hand. The outline is the same, so this is the classic palm/back ambiguity.
  - "Flipped" means the right label, but a skeleton showing the other face: the thumb drawn where the pinky is.

  | recording | frames | correct | silhouette (label wrong) | flipped skeleton | flipped runs (median / max frames) |
  |---|---|---|---|---|---|
  | pinch-test/laptop (17 Dec) | 1005 | 100% | 0 | 0 | – |
  | pinch-test/laptop-2 (18 Dec) | 1191 | 53.6% | 24.1% | 20.4% | 12 / 26 |
  | angles/laptop (18 Dec) | 374 | 46.3% | 31.6% | 17.4% | 2 / 12 |
  | pinch-test/phone | 516 | 100% | 0 | 0 | – |
  | pinch-test/phone-2 | 504 | 97.0% | 0 | 2.4% | 2 / 4 |
  | angles/phone | 326 | 46.9% | 3.1% | 50.0% (mostly "back" read as palm) | 14 / 56 |

- **Handedness score** separates silhouette errors (median 0.75–0.78, against 0.85–0.98 when correct). It does not separate flipped skeletons (0.83–0.99).
- MediaPipe's own 3D world landmarks always agree with its 2D landmarks: 0–1.9% conflicts (section A, last column). So the 3D output cannot detect a flip either.
- **Raw label flips between consecutive frames of one hand:**
  - angles/laptop 15.8% of frames (113 per minute);
  - pinch-test/laptop-2 8.6%;
  - the phone and 17-December sessions 0.2–1.4%.
- **Hand size matters on the laptop:** label flips are 13.2% of frames at 10–20% hand size, 5.6% at 20–30%, and 0–0.2% at 30–50% (section A). The bad 18-December laptop sessions had smaller hands (median 20–21% against 31%).
- Those sessions were also recorded at about 16:45–16:55 local time on 18 December, near dusk. The phone session that afternoon logged "too dark: 0.66 → 0.12". **Guess:** low light on a cheap webcam (more noise, more gain) plus small hands drive these errors. The recordings hold no image brightness, so this cannot be confirmed offline.
- **Two hands of one person with the same label** (impossible): pinch-test/laptop-2 56.2%, angles/laptop 45%, pinch-test/laptop 7.7%, phones 0.9–1.5%.
- **Fixes simulated** (share of palm/back readings correct):

  | recording | handPose now | + "no palm↔back flip without passing side-on" | + per-hand left/right lock |
  |---|---|---|---|
  | angles/laptop | 59.7% | 65.9% | **81.5%** |
  | pinch-test/laptop-2 | 56.9% | 57.0% | 60.1% |
  | angles/phone | 61.6% | 61.6% | 61.6% |
  | sessions that were fine | 99–100% | same | same |

  The left/right lock fixes the label errors. The long flipped-skeleton runs (median 12–14 frames, about 1 s) survive both rules.
- **Pose as a second opinion on which hand is which:** matching the hand's wrist to the nearer pose wrist gives the right hand in 85.9% of frames, against 80.1% for the hand label (laptop-2), and 96.5% vs 93.8% on angles/phone (`qa1-pose-chirality.txt`). That is better, but not decisive. Recordings keep only the pose wrists and a hand centre, not the pose's thumb, index and pinky points, so a pose-based palm/back check cannot be measured offline.

**Fix** (all pure logic in `src/gestures/handPose.ts`, testable on these fixtures)

1. **Lock left/right per tracked hand:**
   - set it after 5 frames with score ≥ 0.9;
   - change it only after 1 s of confident contrary labels;
   - ignore frames with score < 0.85 for the vote.
   - The current vote (`handPose.ts:155`, decay 0.9, clamped at ±5) can flip within about 3 wrong frames.
2. **Two hands of one person get opposite labels.** When both are confident and equal, give the hand with the lower score the other label. Use position as a tie-break: in a mirrored view, the person's right hand is usually on the right.
3. **No palm↔back jump without passing side-on.** Accept a palm↔back change only if the hand read side-on (|facing| < 0.5) in the last 400 ms, or the new face lasts 1 s. While it is pending, treat the frame as uncertain: hold gestures and dim the skeleton. Do not start a pinch from it.
4. **For flipped-skeleton runs, add evidence from outside the hand model** (needs new recordings first):
   - save pose landmarks 17–22 per hand in recordings;
   - test whether the pose's thumb-vs-pinky side predicts palm/back better than the hand model on the steps above;
   - if it does, run that check about once a second per hand and override handPose when they disagree for at least 2 pose results.
5. **Advise the player:** use a bright room and keep the hand at a good size (see F5). Both are cheap and supported by the size data.

**How to measure**

- The `qa1-orient-runs` and `qa1-orient-fix` scripts.
- Targets: palm/back correct ≥ 95% on every recording; two-hand same-label frames under 2%.
- Add a "palm, back, palm" Angles test recorded in bright and dim light on the laptop. That settles the lighting guess.

### F5. Close to the laptop camera: re-finding, framing and focus (medium-high)

**Evidence**

- Hand sizes in the recordings (`qa1-vision.txt` section A), as a share of the image's shorter side:
  - laptop median 24% (p90 38%); only 83 of 9,027 hand frames are over 50%;
  - phone median 20% (p90 27%).
- Quality by size on the laptop:

  | hand size | lost next frame | label flips | bone wobble |
  |---|---|---|---|
  | 10–20% | 5.6% | 13.2% | 5.1% |
  | 20–30% | 1.0% | 5.6% | 3.0% |
  | 30–40% | 0.3% | 0.2% | 2.3% |
  | 40–50% | 0% | 0% | 1.5% |

  The phone is flatter (1.2–1.8% lost, under 1% flips).
- So the data show **farther = worse** on the laptop, the opposite of what the user felt. The likely reason is that the recordings hold almost no close-up play. A close hand that MediaPipe cannot find leaves no frame at all.
- The two close clips (`qa1-closeup.txt`; 1280×720 at 7.5 fps, older build) show:
  - MediaPipe keeps a hand that approaches smoothly from 28% up to 100% of the frame, with the label steady at 0.97–0.99;
  - once the hand was lost close up (after 63% and after 79% cut off at the edge), it was **not found again** for the rest of the clip (1.3 s and 0.6 s).
  - So tracking a close hand works. Finding it again does not.
- Re-finding depends on the palm detector seeing the whole frame shrunk to 192×192 (model card: [MediaPipe hand model card](https://storage.googleapis.com/mediapipe-assets/Model%20Card%20Hand%20Tracking%20(Lite_Full)%20with%20Fairness%20Oct%202021.pdf)). It must see a whole palm. Close up, the palm is often cut by the frame edge or covered by the other hand.
- The landmark crop is the palm box × 2.6 for a new detection ([palm_detection_detection_to_roi.pbtxt](https://github.com/google-ai-edge/mediapipe/blob/master/mediapipe/modules/hand_landmark/palm_detection_detection_to_roi.pbtxt)). That crop goes well past the frame for a big hand.
- **This webcam** ("USB2.0 HD UVC WebCam"; `v4l2-ctl --list-formats-ext` and `--list-ctrls` on this machine):
  - YUYV 1280×720 at 10 or 8 fps only; MJPEG at 640×480 and below at 30 fps;
  - no focus control, so it is fixed-focus;
  - auto exposure in aperture-priority mode, `exposure_dynamic_framerate` off.
  - Fixed-focus laptop lenses are usually sharp from about 40–50 cm onwards. That is a typical value, not measured here; closer hands blur.
- Framing:
  - a 640×480 frame is only about 1.3 short sides wide. At 45% hand size, it is about 3 hand sizes wide;
  - two hands plus a string between them barely fit, and any gesture brushes the edges;
  - the Meta guidelines likewise warn against hands too close to the sensor and hands overlapping ([Meta: hands limitations](https://developers.meta.com/horizon/design/hands-limitations-mitigations/)).
- **Power-line flicker (minor, a guess):** the webcam's anti-flicker setting is 60 Hz (`power_line_frequency` = 2). The recordings carry a +02:00 time offset, which suggests a 50 Hz region. A wrong setting causes banding under artificial light, which hurts low-light images. Browsers cannot change this setting. The user can, in the OS camera settings.

**Best working distance**

- **Target: hand box 25–45% of the image height.**
- Estimated distances for an adult hand of about 18–19 cm:
  - this laptop: about 50–90 cm from the camera (vertical field of view about 45°, estimated);
  - a typical phone front camera in landscape: about 40–75 cm.
- These distances are estimates from typical fields of view, not measurements.

**Fix**

- **"Move back a little" hint** (`src/tracking/distanceHint.ts`):
  - show it when the hand's larger side is over 50% of the short side (now: area over 60%, or over 35% at the edge);
  - also show it right after a large hand (over 40%) is lost and not found within 300 ms.
- **"Come closer" hint:** raise its threshold from 7% to **15%** of the frame on laptops. Losses and label flips rise sharply below 20%.
- **First-visit framing guide:** a ghost outline showing both hands at the right size (about a third of the screen height each) and the elbows in view.

**How to measure**

- Record a new **distance sweep** on each device: hold, pinch, turn and flick at about 30, 45, 60, 90 and 120 cm.
- Report per distance: share of frames tracked, losses per minute, time to re-find after the hand leaves and returns, label flips, and correct palm/back.
- Targets: at least 98% tracked and re-find under 300 ms from 45 to 90 cm. Confirm or move the 25–45% band.

### F6. Missed hands and slow first detection (medium)

**Evidence** (`qa1-vision.txt` section C)

- **Hands the pose sees but the hand tracker does not:**
  - pinch-test/laptop-2: 27% of pose results show a hand inside the image with no tracked hand near it. These episodes last a median of 401 ms (p90 1.58 s).
  - pinch-test/phone-2: 9.5%, median 357 ms (p90 467 ms).
  - Sessions from 17 December: 0%.
  - Caveat: pose hand points are coarse, and these may include hands at hard angles.
- **Hands are found late:** after a gap of 300 ms or more with no hand, the first detection is more than half a hand size inside the image in 95% of cases on laptop-2 (20 of 21), and 71–100% elsewhere. A hand entering from the edge was missed until it was well inside.
- **Come-back step:** laptop-2 back at 1,254 ms after the card appeared, phone-2 at 1,433 ms; the second hand never came back within the 2 s step on the laptop. This includes the person's own reaction time, so it is an upper bound.
- **Causes:**
  - Finding a hand needs the palm detector, with detection confidence 0.5. It sees a 640×480 frame shrunk to 192 pixels, so a 20% hand is about 29 pixels and its palm about 15.
  - In VIDEO mode, a hand MediaPipe is already following is kept by its crop, without the palm detector. That is why tracking a hand is reliable while finding one is not.
  - With 2 hands asked for and 1 found, the palm detector already runs on every frame (F3). Missing the second hand is therefore a confidence and size problem, not a scheduling one.
  - Back views and edge-on hands are weak for the palm detector (plan, Every angle).
- Lowered thresholds (detection 0.35, presence 0.3) exist behind `?mech=+loweredThresholds`. They could not be measured offline.

**Fix**

- Live A/B with `?config=new&mech=+loweredThresholds,+confirmFrames,+plausibility`. Lower thresholds find more hands, and confirmation plus plausibility remove the phantoms they bring (tuned reached 0.05 phantoms per minute).
- Use F5's size band: a hand at 25%+ of the frame is a 48-pixel-plus hand for the palm detector, and its palm is about twice as big.
- Use F2's freed GPU time: more processed frames mean more palm detector tries.

**How to measure**

- Add to the dev readout: the time from a pose-visible wrist to the first hand within 1.5 hand sizes of it.
- Targets: median under 200 ms; pose-visible-but-missed under 5% of pose results.
- Re-run the come-back steps of Pinch test 2.

### F7. The phone slowdown is worker-side heat; adaptive resolution aims at the wrong thing (medium)

**Evidence** (`qa1-thermal.txt`: per 10 s; the implied camera fps is processed × (1 + skipped))

- quality/phone-480-gpu (crops were on in this build):
  - processed fps 29.2 → 23.1 → 13.0 → 9.1;
  - worker time 17 → 26 → 42 → 77 ms;
  - the camera stays at 30.0 fps throughout.
  - Detection alone (crops excluded): 19 ms in the first 20 s, then 38–39 ms (`qa1-vision.txt` section E).
- angles/phone: worker 18 → 148 ms within 30 s. pinch-test/phone-2: 37–42 ms for 90 s, then 72–93 ms, then 147–175 ms at about 220 s.
- So the camera is fine; the GPU slows down. That fits heat ([Throttling study](https://arxiv.org/pdf/1904.09814): up to 34% loss on a phone; phone chips can draw more than 7 W against a sustainable 3.5 W, [Southampton](https://eprints.soton.ac.uk/439709/1/tus_accepted_paper.pdf)). Part of the rise in these recordings was crop work, which `new` does not run.
- `AdaptiveResolution` (`src/camera/adaptiveResolution.ts:16`) drops the camera to 640×480 when detection averages over 30 ms for 3 s. It did so in angles/phone at 26 s.
  - The plan's own measurement shows phone detection is the same at 1280×720 and 640×480, because MediaPipe shrinks the input to 192 and 224 pixels.
  - So the step-down cannot help, and it costs pixels for far play.
  - On the laptop, the 30 ms threshold is always exceeded with a hand present (52–76 ms). It does nothing there only because that camera already runs at 640×480.

**Fix:** replace it with a tier controller (next section) whose levers are:

- pose rate;
- crops off;
- glow and background-dimming effects;
- drawing at 30 fps on phones;
- a processed-rate cap.

Camera size becomes a far-play choice, not a speed lever.

**How to measure**

- A 5-minute play recording on each phone.
- Targets:
  - processed fps after 3 minutes at least 70% of the first-minute value (now about 33%);
  - median worker time after 3 minutes under 45 ms;
  - no step-down of the camera size.

### F8. Latency budget (informational, sets priorities)

Medians from `qa1-survey.txt` and `qa1-vision.txt`. "Est." means estimated, not measured.

| stage | laptop (640×480, Intel HD 530) | phone (cool / hot) | can config change it? |
|---|---|---|---|
| 1. Exposure, readout, USB/ISP, browser delivery | est. 30–60 ms | est. 20–50 ms | a little (frame rate, exposure) |
| 2. Wait for a free worker (frame skipped while busy) | about 17 ms (1 hand, every 2nd frame); about 33 ms (2 hands, every 3rd) | 0 / 17–33 ms | yes (F2, F3) |
| 3. Camera callback → result (frame transfer, detection, reply) | 54–55 ms (1 hand); 75 ms with pose overlap (laptop-2); p90 79–121 | 18–32 / 42–77 ms | yes (F2, F3, delegate) |
| 4. Main-thread pipeline | 0.2 ms | 0.2 ms | no |
| 5. Display filter | baseline 20 / **new 45** ms | 20 / 40 ms | yes (F1) |
| 6. Wait for the next screen draw | 0–17 ms (8 on average) | 0–17 ms | no |
| 7. Compositor and display | est. 17–33 ms | est. 17–33 ms | no |
| **Skeleton on screen** | **≈ 175 (baseline) / 200 (new) ms** | **≈ 115 / 135 ms cool; ≈ 190+ ms hot** | |

- **Pinch decision:** stages 1–4, plus the contact filter (2.5/20, the same in both configs, about 20 ms), plus the temporal pinch rules. Those rules are the gesture reviewer's scope.
- **Pluck sound:** stages 1–5 (plucks read the display hand, F1) plus audio output. That is about 170 ms on the laptop before any audio latency, against the plan's 100 ms target.
- Stage 1 can be measured live. `requestVideoFrameCallback` gives `captureTime` for camera sources ("For video frames coming from a local source, this is the time at which the frame was captured by the camera", [rVFC spec](https://wicg.github.io/video-rvfc/)). `onEachVideoFrame` (`src/camera/camera.ts:231`) passes only `now` and drops the metadata.

**Fix:** pass the rVFC metadata on. Record `now − captureTime` and `expectedDisplayTime − now` per frame in `frame.loop`, and show them in the readout. Use `captureTime`, when present, as the timestamp for MediaPipe and the filters.

**How to measure:** stage 1 median per device. If it is over 60 ms on the laptop, the webcam itself is a large share of the lag, and a better camera is the advice.

## Capability tiers and runtime adaptation

What the code does today:

- GPU with CPU fallback (`src/tracking/landmarker.ts:36`);
- a camera check at start that drops to 640×480 if 1280×720 gives under 15 fps (`src/camera/camera.ts:191`); this is correct for the laptop webcam;
- the one-way `AdaptiveResolution` step-down (F7);
- `numHands` 2, raised to 6 when a second body is seen.

There is no heat detection, no delegate choice by speed, and no control of pose rate or effects.

### Tiers

The tier is chosen in the first 5 s of play from the **median worker time with 1–2 hands** (not from device names), and kept under review.

| setting | High (worker ≤ 25 ms) | Medium (25–50 ms) | Low (> 50 ms, or hot) |
|---|---|---|---|
| Camera | 1280×720 at 30 fps (60 fps is pointless above 17 ms detection) | 1280×720 if the camera gives ≥ 24 fps, else 640×480 | 640×480 at 30 fps |
| Delegate | GPU | GPU, or CPU if a 3 s timing check finds CPU faster | whichever measured faster |
| Hands looked for | 2 (6 with several people) | 2 | 2 |
| Model | full (bundled) | full | full; lite only if F3 option 4 is verified |
| Display filter | 1.5/20 | 1.5/20 | 1.5/30 (fewer detections, so less lag allowed) |
| Pose | census every 1 s; 4 Hz only for several people | every 2 s; never overlapping a hand detection | at start and when the "come closer" hint is pending, then every 5 s |
| Crops, zoom | off (as `new`) | off | off |
| Drawing | 60 fps with glow | 60 fps, lighter glow | 30 fps, no glow, no background dimming |
| Detection rate | every free frame | every free frame | every free frame; on phones, cap at 15 per second when hot (less heat for steadier rates; a guess to test) |

**Moving between tiers**

- Step down when the median worker time at the same hand count rises 1.5× above its value in the first 30 s, for 5 s.
- Step up after 60 s back under the lower bound.
- This catches heat on every browser.
- Where available, also use the [Compute Pressure API](https://developer.chrome.com/docs/web-platform/compute-pressure) (`PressureObserver`, Chrome desktop 125+ only). State "serious" or "critical" means step down.
- There is no heat API on iOS or Android Chrome, so the timing rule is the main signal.

**Device hints** (only to choose the starting tier; the timing check decides):

- `navigator.hardwareConcurrency` (Safari reports only 4 or 8);
- `navigator.deviceMemory` (Chrome only);
- whether the GPU delegate loaded.

Also save in each recording: `navigator.userAgent`, the delegate, and the WebGL renderer string, so that results can be tied to devices. Today the recordings do not say which phone or browser was used.

## Browser and device support matrix

Facts from MDN browser-compat data, WebKit release notes and the MediaPipe issues (links below).

| platform | status | why |
|---|---|---|
| Desktop Chrome / Edge (Windows, macOS, Linux) | **Tested** (laptop recordings: Linux, browser not recorded, probably Chrome) | Everything used is supported: module workers, VideoFrame, WebGL2 in workers, rVFC. GPU speed varies a lot (F3). |
| Android Chrome | **Expected to work**; possibly tested (the phone model and browser are not recorded) | Same features. No Compute Pressure on Android, so heat is detected by timing. Low-end phones: expect the Low tier; the GPU may be slower than CPU ([#5826](https://github.com/google-ai-edge/mediapipe/issues/5826)). |
| iPhone / iPad Safari, iOS 17+ | **Expected to work, untested** | WebGL2 on OffscreenCanvas in workers needs Safari 17, and tasks-vision fixed its use in 0.10.13 ([#5292](https://github.com/google-ai-edge/mediapipe/issues/5292)). rVFC needs 15.4+. VideoFrame needs 16.4+ (ImageBitmap fallback exists). The segmenter gave wrong GPU results on iOS ([#6142](https://github.com/google-ai-edge/mediapipe/issues/6142)); dimming is already off on phones. Two workers each load the 14.7 MB wasm, so watch memory on older iPhones ([#5036](https://github.com/google-ai-edge/mediapipe/issues/5036)). |
| iOS 16.4–16.x Safari | **Expected to work slowly** | No WebGL2 in workers, so the GPU attempt fails and the code falls back to CPU (`landmarker.ts:47`). |
| iOS < 16.4, Safari < 16.4 | **Not supported** | tasks-vision 1.4.0 ships only one wasm build and does not check for SIMD (`node_modules/@mediapipe/tasks-vision/vision_bundle.mjs`: `wasm${module}_internal`). Wasm SIMD arrived in Safari 16.4. Show a "please update" message. |
| Desktop Safari 17+ (macOS) | **Expected to work, untested** | As iOS. |
| Desktop Firefox (130+) | **Expected to work, untested** | Module workers 114+, OffscreenCanvas 105+, VideoFrame 130+, rVFC 132+. Open issue: `HandLandmarker.close()` traps in Firefox ([#6433](https://github.com/google-ai-edge/mediapipe/issues/6433)). That matters when the camera is restarted or the page torn down; wrap `close()` in try/catch. WebGPU in Firefox is irrelevant here. |
| Android Firefox | **Not targeted** | Likely works (same engine), with a small user share. |
| WebGPU | **Not used** | Hand Landmarker runs on WebGL. Issue [#5826](https://github.com/google-ai-edge/mediapipe/issues/5826) "WebGPU support for Vision Tasks" is open. Release [v1.5.0](https://github.com/google-ai-edge/mediapipe/releases/tag/v1.5.0) adds a desktop WebGPU delegate for VideoTracker only. |

Two more facts behind the matrix:

- **Wasm threads** need cross-origin isolation (COOP/COEP headers). GitHub Pages cannot set them ([community discussion 13309](https://github.com/orgs/community/discussions/13309)), so the CPU delegate runs single-threaded. The `coi-serviceworker` workaround forces a reload and is fragile; not recommended.
- **Upgrade warning:** from tasks-vision v1.5.0, `FilesetResolver.forVisionTasks()` loads wasm from `www.gstatic.com` when no `basePath` is given. Taut passes `${base}wasm` (`landmarker.ts:21`), so it is safe, and the network guard blocks other origins anyway. Keep the explicit path when upgrading.

**Camera controls by browser.** Focus, exposure and zoom controls are on Chrome for Android, and Chrome for desktop from version 111 on Mac and 76 on Windows. Safari supports `ImageCapture` from 18.4. Firefox does not support it. Sources: [implementation status](https://github.com/w3c/mediacapture-image/blob/main/implementation-status.md) and MDN.

The recorded phone reported **no** focus or exposure controls ("focus n/a, exposure n/a"). That is typical of Safari before 18.4; a guess, since the browser was not recorded.

## Research notes (primary sources)

**MediaPipe Hand Landmarker**

- Two models in one bundle: a palm detector (192×192 input) and a landmark model (224×224 crop) that returns 21 image points, 21 world points in metres, handedness, and a presence score.
- Defaults: 1 hand, all thresholds 0.5.
- In VIDEO mode, the crop is taken from the previous frame's landmarks, and the palm detector runs again only when tracking is lost or fewer than `numHands` hands are tracked.
- Handedness assumes a mirrored image.
- Pixel 6 timings: CPU 17.1 ms, GPU 12.3 ms.
- Sources: [guide](https://ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker), [web guide](https://ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker/web_js), [model card](https://storage.googleapis.com/mediapipe-assets/Model%20Card%20Hand%20Tracking%20(Lite_Full)%20with%20Fairness%20Oct%202021.pdf).
- The official web sample runs it in a module worker with 2 hands and all thresholds at 0.5 ([sample](https://github.com/google-ai-edge/mediapipe-samples-web/blob/main/src/workers/hand-landmarker.worker.ts)), the same as `new`.

**MediaPipe Hands paper** ([arXiv 2006.10214](https://arxiv.org/abs/2006.10214))

- The detector finds palms, not hands: palms are rigid and roughly square, which allows square anchors, 3–5× fewer anchors, and easier separation of overlapping hands.
- It handles about 20× scale variation.
- The landmark model has three outputs: points, presence and handedness.
- Lite / Full / Heavy: 1.0M / 1.98M / 4.02M parameters; 6.6 / 16.1 / 36.9 ms on a Pixel 3.
- The bundled `.task` is the Full model, float16, 7,819,105 bytes (`public/models/hand_landmarker.task`).

**Crop geometry**

- A new detection's crop is the palm box × 2.6, shifted −0.5 on y.
- A tracked hand's next crop is its landmark box × 2.0, shifted −0.1.
- Sources: [palm → crop](https://github.com/google-ai-edge/mediapipe/blob/master/mediapipe/modules/hand_landmark/palm_detection_detection_to_roi.pbtxt), [landmarks → crop](https://github.com/google-ai-edge/mediapipe/blob/master/mediapipe/modules/hand_landmark/hand_landmark_landmarks_to_roi.pbtxt).

**Design guides**

- Meta: keep hands at a moderate distance; avoid overlap; low light hurts; movement towards and away from the camera tracks better than sideways chops ([Meta](https://developers.meta.com/horizon/design/hands-limitations-mitigations/)).
- Ultraleap: preferred interaction zone 10–75 cm for its depth sensors; keep the UI away from the edges of the zone ([Ultraleap](https://docs.ultraleap.com/xr-guidelines/Getting%20started/design-principles.html)).
- Microsoft: near interaction within about 50 cm ([HoloLens](https://learn.microsoft.com/en-us/windows/mixed-reality/design/point-and-commit)).
- None of these give an ideal hand size for an RGB webcam. The 25–45% band in F5 comes from this project's own data.

**One Euro filter** ([Casiez et al. 2012](https://gery.casiez.net/1euro/)): tune `minCutoff` with the hand still, then raise `beta` until fast moves stop lagging. F1 follows that procedure: same steadiness, much higher beta.

**Other libraries:** TF.js hand-pose-detection uses the same MediaPipe Hands model, with a `'mediapipe'` or `'tfjs'` runtime and `modelType 'lite' | 'full'` ([README](https://github.com/tensorflow/tfjs-models/blob/master/hand-pose-detection/README.md)). That confirms a lite landmark model exists for the legacy pipeline.

## What I could not measure offline, and the live check that would settle it

| question | live check |
|---|---|
| Camera-to-callback delay (stage 1) and display delay (stage 7) | Log rVFC `captureTime` and `expectedDisplayTime` (F8). Or film the screen and hand together with a 240 fps phone camera and count frames. |
| Does the CPU delegate beat the GPU on the laptop (Intel HD 530) and on low-end phones? | Quality check with `?delegate=cpu` against the default, per device. Also check `chrome://gpu`: which GPU does WebGL use? |
| Close-range failures (no close-up play was recorded) | A distance sweep at 30–120 cm, including leaving and re-entering the frame (F5). |
| Low light as a cause of the 18-December palm/back errors | The Angles test in bright vs dim light on the laptop. Add the image brightness (`blur.ts` already measures it) to every recording. Optionally fix the webcam's 50/60 Hz anti-flicker setting in the OS. |
| Lowered detection and presence thresholds | `?mech=+loweredThresholds,+confirmFrames,+plausibility` against `new`: hands found, phantoms per minute, re-find time. |
| How much F2 (less pose) speeds up detection | Recording after the change: detection on pose frames against the others. |
| `numHands` 1 ↔ 2 switching keeps tracking (F3 option 3) | Dev test: detection time and id continuity across `setOptions`. |
| Heat: does drawing at 30 fps or capping detection keep phones cooler? | 5-minute play on each phone, per setting: worker time over time (F7 targets). |
| Which phone and browser the phone recordings came from | Record `navigator.userAgent` and the WebGL renderer in `source`. |
| iPhone, Firefox and Safari actually working | One smoke run each: start, find both hands, draw a string, and play for 3 minutes. Note the delegate and fps from the readout. |
| Pose's thumb/pinky side as a palm/back check (F4 item 4) | Save pose landmarks 17–22 in recordings, then rerun `qa1-orient-runs` with a pose-based reading. |

## Scripts written

- `scripts/qa/qa1-survey.script.ts` → `qa1-survey.txt`: source, camera notes, timings by hand count, step kinds per recording.
- `scripts/qa/qa1-vision.script.ts` → `qa1-vision.txt`: A size vs quality; B orientation and labels; C finding hands; D latency and filter lag; E rate over time.
- `scripts/qa/qa1-orient-runs.script.ts` → `qa1-orient-runs.txt`: correct, silhouette and flipped-skeleton frames per recording.
- `scripts/qa/qa1-orient-fix.script.ts` → `qa1-orient-fix.txt`: same-label two-hand frames; simulated left/right lock and flip guard.
- `scripts/qa/qa1-pose-chirality.script.ts` → `qa1-pose-chirality.txt`: pose wrist vs hand label for which hand is which.
- `scripts/qa/qa1-closeup.script.ts` → `qa1-closeup.txt`: frame-by-frame close-up and hand-leaves clips.
- `scripts/qa/qa1-thermal.script.ts` → `qa1-thermal.txt`: processed fps, worker time, skipped frames and camera fps over time.
- `scripts/qa/qa1-filter-sweep.script.ts` → `qa1-filter-sweep.txt`: One Euro candidates, still jitter against lag.
