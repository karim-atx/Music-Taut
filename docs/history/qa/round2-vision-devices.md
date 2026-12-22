# QA round 2: vision and devices

Reviewer: vision and devices. Branch `recognition-audit` at `5e3a6f4`, compared with `bef5a0e`. I changed no app code or tests.

## How I measured

- I replayed the recordings in `tests/fixtures/` through the shipped code: `TierController`, `PinchTracker`, `HandPersistence`, `DistanceHint` and `FarHint`.
- The scratch scripts are in `/tmp/claude-1000/s/856270738350/scratchpad/qa2-vision/` (`qa2v-tiers`, `qa2v-orient`, `qa2v-lock`, `qa2v-dist`). To run one, copy it into `scripts/qa/` and run `npx vitest run --config scripts/vitest.config.ts qa2v-<name>`. Then delete the copy.
- I also ran one live start in Playwright Chromium and Firefox (fake camera, own preview build, port 4174). The spec and config are in `.../qa2-vision/pw/`.
- WebKit could not run here. I did not test on a real phone, camera or Safari.

## Findings

### 1. The low tier drops the camera to 640×480 for good, and every iPhone starts there (important)

**Evidence**
- `TIERS.low.camera = 'vga'` (`src/tracking/tiers.ts:45`). `applyTier` calls `lowerCameraResolution` (`src/main.ts:218`). Nothing ever raises the camera again.
- `applyTier` also runs in `enterLive` with the *guessed* tier, before any measurement (`src/main.ts:1156-1157`).
- `initialTier` returns `low` for a mobile device with `cores <= 4` (`tiers.ts:67-68`). WebKit reports `navigator.hardwareConcurrency` as 4 on any device with fewer than 8 cores, which includes every iPhone. So every iPhone (and 2–3 GB Android phones) starts at low and loses 1280×720 within a second of starting.
- At 4 s the measurement usually moves the tier back up (no hands yet: phones 12–13 ms a frame). The camera stays at 640×480.
- Round 1 (F7) showed that camera size does not change detection time, because MediaPipe shrinks the image to 192/224 px. So this costs pixels for far play and gains nothing. It is the same mistake as the removed `AdaptiveResolution`.
- Live check: in Chromium (software GL) the log said "Hand detection is slow: camera lowered to 640×480" before any detection result had arrived.

**Fix**
- Remove `camera` from the tiers. Keep camera size a start-up choice (`checkFrameRate`) only.
- If a camera lever is kept, never apply it from the guessed tier, and raise the camera again when the tier goes back up.

### 2. The tier controller measures hand count, not heat (important)

**Evidence** (`qa2v-tiers`; worker time minus crops, fed to `TierController` with a laptop starting at high and a phone at medium)

| recording | worker ms by hands in view (median) | tier changes |
|---|---|---|
| quality/phone | 0 h 13, 1 h 37 | 4.0 s medium→high (no hands in view), 18.8 s high→medium (a hand came in) |
| angles/phone | 0 h 13, 1 h 36 (p90 77) | 4.0 s →high, 29.3 s →medium, 49.7 s →low (heat) |
| pinch-test/phone-2 | 1 h 38, 2 h 42 | 218.6 s medium→low (heat) |
| pinch-test/laptop | 1 h 58, 2 h 66 | 4.1 s high→low (hands in view at start) |
| pinch-test/laptop-2 | 0 h 46, 1 h 62, 2 h 71 | 4.1 s →medium, 14.7 s →low (two hands) |
| angles/laptop, quality/laptop | 0 h 26–28, 1 h 52–58 | 4.0 s →medium (no hands at start), then stays |

- The settle step at 4 s (`tiers.ts:144-149`) usually sees no hands, so it picks a tier from the cheapest case.
- Later "slow" steps are mostly hands coming into view. Round 1 F3 showed one hand costs 2× no hands (the palm detector runs every frame with one hand).
- The same laptop ends at medium or low depending only on whether hands were up in the first 4 s.
- Recovery from low needs a median under 30 ms for 60 s (`upFactor` 0.6 × 50). A cool phone with one hand takes about 38 ms (pinch-test/phone-2, first 200 s). So low is only left after 60 s with **no hands**. Then a hand comes back and it steps down again after 10 s. Each time, glow and the 30 fps draw cap switch over (a visible pop on phones).
- In `new`, high and medium are the same settings: the pose floors (250/1000 and 1000/2000 ms) are below the profile's 2000/2000 ms, and the filter, camera, frame rate and glow are equal. So the high/medium label in the readout means nothing in the default config.

**Fix**
- Compare like with like: keep a reference median per hand count (0, 1, 2), taken from the first 30 s with that count. Step down when the current median for the *same* count is 1.5× its reference for 5 s (round 1's proposal). Ignore 0-hand frames for stepping down.
- Settle only after at least 20 frames with a hand in view.
- Merge high and medium for `new`, or give medium a real lever.

### 3. The tiers don't touch the main heat source (important, needs a live check)

**Evidence**
- On a phone, low changes drawing (30 fps, no glow), pose (every 4 s instead of 2 s), the filter and the camera size. Detection still runs on every frame the worker is free for.
- Round 1: detection time doubles when hot (19 → 39 ms), and the camera size has no effect.
- In the replays, a hot phone reaches low after 50 s (angles/phone) or 219 s (pinch-test/phone-2). Nothing then lowers the GPU load from detection.

**Fix**
- On mobile at low, cap detection at about 15–20 per second (skip a camera frame when the last send was under 50–66 ms ago). Make it an A/B behind a flag first.
- Measure with a 5-minute play run per phone. Targets: processed fps after 3 min at least 70% of the first minute; no camera change.

### 4. "Move your hand back a little" shows 30–55% of the time on the phone, for a normal-size hand at the bottom edge (important)

**Evidence** (`qa2v-dist`, shipped `DistanceHint` on raw hands, as `main.ts:293` does)

| recording | "move back" shown | cause |
|---|---|---|
| pinch-test/phone | 29.6% of the time | 980 frames, all a hand of side 21% (median) with ≥ 4 points at the bottom edge |
| pinch-test/phone-2 | 54.6% | 1665 frames, all the same case (side 18%) |
| quality/phone | 3.8%, 2.3 onsets/min | edge-only lost hands |
| laptop recordings | 0–0.9% | – |
| recordings/close-up | 56% | real close-up (correct) |

- The cause is the edge rule `edges >= minEdgeLandmarks` (4) in `isTooClose` (`src/tracking/distanceHint.ts:83-87`). The lost-hand rule has the same flaw (`edgeLandmarkCount >= 2`, `distanceHint.ts:115-120`). They fire for any hand cut by the edge, whatever its size. A resting hand at the bottom of a phone image is enough.
- Both rules were already there before this round. The new size rule (`side > 0.5`) itself works: it fired only in the close-up clips.
- While the hint shows, it also hides "Come a bit closer" and the side-on hint (`main.ts:295`, `:305`).
- Hands of other people and of non-main hands count too (`hands`, not the main player's).

**Fix**
- Count an edge-cut hand as "too close" only if it is also large (side over 0.35–0.4).
- Leave out hands cut by the bottom edge with a small side share (a resting arm).
- Use only the main player's hands (or all hands before a main player exists).
- Add a unit test on `pinch-test/phone-2`: "move back" under 2% of the time.

### 5. Close range is messaged, not improved (important, expectation)

**Evidence**
- The changes are the 50% size rule, the "lost while large" rule (`distanceHint.ts`), the 15% "come closer" on laptops (`main.ts:1162`) and the framing guide (`main.ts:693`).
- None of them changes how a big or cut-off hand is found again. Round 1 showed tracking a close hand works, but re-finding it fails.
- The laptop runs at 640×480 (its camera can't do more), and `new` runs no crops.

**Fix**
- Tell the user plainly that the laptop close-up problem is now explained on screen, but not fixed.
- For a real gain, try a live A/B of `?mech=+poseSeeds` (crop around the pose wrist) and `+loweredThresholds` with the hand at 30–40 cm, leaving and re-entering the frame. Measure re-find time per distance.

### 6. The new end-to-end readout cannot answer "is `new` as responsive as baseline" (important)

**Evidence**
- `e2e a/b` is capture → result (`captureMs`, `main.ts:1202`), and capture → the start of the next draw (`main.ts:489-490`, `performance.now()` before drawing).
- It does not include the display filter. That was the main difference between `new` and baseline (round 1 F1). The filter lag is a distance behind, not a delay in the pipeline, so both configs will show nearly the same e2e.
- It also leaves out drawing, compositing and the screen (estimated 17–33 ms).
- **Clock domain:** in Chromium, `captureTime` is on the `performance.now()` clock. Live, I saw `now` 12397.3, `captureTime` 12384, `performance.now()` 12402.6. The guard `0 < capture <= now` (`camera.ts:239`) rejects values in the future but not old or offset ones (a possible risk on Android camera timestamps).
- **Firefox gives no `captureTime`.** Its metadata keys are `expectedDisplayTime, height, mediaTime, presentationTime, presentedFrames, width`. The readout shows `~100/105`, measured from the callback, which misses the 30–60 ms before it. So Firefox (and probably Safari) numbers can't be compared with Chrome.
- The A/B is also skewed by the tiers: the tier filter (beta 30 at low) only applies to `new`. Baseline keeps its own pose rate of 250 ms, which tiers then raise to 1000–4000 ms depending on the tier.
- Offline (round 1 sweep), `new` 1.5/20 lags about 25 ms against baseline's 20 ms on the laptop, and 20 vs 20 ms on the phone. So `new` is now about as responsive as baseline, within about 5 ms. That is from the recordings, not live.

**Fix**
- Add a live "display lag" figure: for each tracked hand, the distance between the raw and the shown palm centre, divided by the hand's speed, as a median while moving. Show it next to `e2e`.
- Clamp `captureTime` to `now − capture < 500 ms`, else treat it as missing.
- For the live A/B, fix the tier (`?tier=medium`) on both configs, and say so in the test steps.

### 7. The pose model still overlaps hand detection (minor)

**Evidence**
- `poseAfter` sends the pose frame when the hand result arrives (`src/tracking/handLandmarker.ts:179-182`). The next camera frame then starts a hand detection 0–33 ms later, while pose (about 48 ms in the Firefox run) is still on the GPU. So the overlap moved to the next frame. It was not removed.
- `round1-results.md` says "it never delays a hand detection". That is not true.
- The impact is small in `new`: pose runs every 2 s while searching, so about 1 hand frame in 20–30.

**Fix**
- While `poseBusy`, either skip sending the next hand frame (lose one frame every 2 s), or run pose in the hand worker right after the hand result.
- Check with a recording: detection time on frames that follow a pose send, against the others.

### 8. The orientation guards don't change the drawn skeleton, and they delay real turns (important for expectation, minor for numbers)

**Evidence**
- The label lock and the jump guard only change `HandPoseState` (facing, label sign). That feeds the pinch weights and the classifier's hand frame (`pinchFeatures.ts:154`). The skeleton is drawn from MediaPipe's landmarks unchanged. So the user will still *see* flipped skeletons as often as before.
- In picker mode (the default), the results doc reports no change in pinches from the guards.
- Palm/back correct on the active hand, by time into the step (`qa2v-orient` section A). The shipped metric starts at 600 ms, which hides the start of the step:

  | angles/laptop | 0–600 ms | 600–1500 ms | after 1500 ms |
  |---|---|---|---|
  | guards off | 81% | 80% | 44% |
  | lock only | 69% | 74% | 66% |
  | jump guard only | 52% | 80% | 71% |
  | all on (shipped) | 62% | 74% | 70% |

  Other recordings change by under 3 points in any bucket.
- So the guards trade early accuracy for later accuracy. The jump guard holds a real fast palm↔back turn for up to 700 ms when no side-on frame was seen, which is common at 10–15 processed fps. `flipPending` was set on 7.9% of active-hand frames on angles/laptop, and 0.2–3.9% elsewhere.
- This is one recording with 86 early frames. Treat it as a warning, not a verdict.

**Fix**
- While `flipPending`, report `side` (uncertain), not the old face, so the weights blend instead of being wrong.
- Optionally dim the skeleton while `flipPending`, so the guard is visible.
- Report the full-step numbers (from 0 ms) in the results, not only from 600 ms.
- Tell the user that flipped skeletons are still drawn.

### 9. The same-label fix is a coin flip, and it acts across two people (minor)

**Evidence** (`qa2v-orient` section B; truth from position)
- In every recording, the "Left" label belongs to the hand with the larger raw x when the labels differ: 705/705 (laptop), 1926/1933 (phone), 1315/1316 (phone-2). So position is a very reliable truth while the hands don't cross.
- The fix rarely fires, because both labels must score ≥ 0.85. For example, laptop-2 had 55 same-label frames and the fix fired on 7.
- When it fires, it picks the wrong hand often: 9 right and 7 wrong over all recordings (phone: 1 right, 4 wrong). It picks the lower-scoring hand, and the score doesn't tell which one is wrong.
- `PinchTracker` gets every hand in view (`src/gestures/engine.ts:162`). Two people who each show one right hand, at similar size, get one of them relabelled. That flips that hand's palm/back reading.

**Fix**
- Pick by position instead: in the camera image, the "Left" hand has the larger x, unless the hands overlap within 0.15. Or keep the label of a hand that has a lock.
- Apply it only to two hands of the same person (`people.personOf`).
- Measure on a two-hand recording where the hands cross.

### 10. The label lock can carry a wrong label for 1 s after two hands swap tracks (note)

**Evidence**
- The lock belongs to the track id (`HandPinch` per id, `pinch.ts:250`). Ids are not reused (`coasting.ts:622`). But when two hands cross, the tracks can swap detections. After a swap, the lock keeps the old hand's label until 1 s of confident contrary labels (`unlockMs`). The old vote flipped in about 3 frames.
- Overall the lock helps. On two-hand frames, the left/right label matches position 71.5% → 78.5% on laptop-2 and 65.8% → 67.1% on angles/laptop (`qa2v-lock`). The recordings have almost no crossings, so the swap case is not measured.

**Fix**
- Reset the lock (fall back to the vote) when a track is re-acquired after coasting, or when the left/right order by position flips between two tracked hands.
- Add a crossing-hands fixture.

### 11. Safari: the camera `<video>` is `display:none`, and nothing checks that frames arrive (important risk, needs a human check)

**Evidence**
- `index.html:15`: `<video id="camera" playsinline muted hidden>`.
- The frame loop uses `requestVideoFrameCallback` whenever the method exists (`camera.ts:233`). It falls back to `requestAnimationFrame` only when the method is missing.
- Chromium and Firefox fired callbacks for the hidden video in my run. WebKit was not tested, and there is no live WebKit test (Playwright has no fake camera there). If Safari does not present frames for a `display:none` video, the app would stay on "Looking for hands" with no error.

**Fix**
- Add a watchdog: if no frame callback arrives within 1 s of `play()` while `video.currentTime` advances, switch to the rAF path and log it.
- Or hide the video visually instead (`opacity: 0; position: absolute; width: 1px; height: 1px`), as MediaPipe's own web samples do.

### 12. Browser details (minor)

- **Firefox, camera size:** `applyConstraints` did not change the fake camera, and the log said "camera lowered to 1280×720". The check `Math.max(cam.width, cam.height) > 640` stays true, so every later step to low tries again. Fix: compare sizes before and after, and log "could not lower". Moot if finding 1 is fixed.
- **Firefox, renderer string:** `WEBGL_debug_renderer_info` is deprecated in Firefox and logs a warning, and `loseContext()` logs "WebGL context was lost" (`deviceInfo.ts:209-211`). Fix: in Firefox, read `gl.RENDERER`, and skip `loseContext`.
- **Android tablets** report `userAgentData.mobile = false` (`deviceInfo.ts:220`). They get the desktop path, with no 30 fps draw cap and no glow switch. Fix: also treat `(pointer: coarse)` with no fine pointer as mobile.
- **Compute Pressure** is used safely: it checks for the constructor, catches errors and the rejected `observe()`, and runs only in Chrome desktop (present in Chromium, missing in Firefox, as seen live). Two gaps:
  - it watches only `cpu`, while detection heats the GPU;
  - a "serious" reading before 4 s is overwritten by the settle step (`tiers.ts:144`) and never applied again, because the observer reports only changes.
  
  Fix: in `add`, block step-ups and settle-ups while the pressure is serious.
- **`tracker.close()` is never called** from `main.ts`, so the new Firefox try/catch (`detect.worker.ts:178-185`) does not run today. That is harmless; note it for when camera restart is added.
- **WebKit CI** is `continue-on-error` and runs only the replay tests (`playwright.config.ts:43`). The live path (worker, `VideoFrame`, GPU delegate, `getUserMedia`) has no automated check on any Safari.
- **iPhone sound:** Web Audio is muted by the iPhone's silent switch unless `navigator.audioSession.type = 'playback'` is set (Safari 17+). Players will report "no sound" on iPhones with the switch on. Fix: set it in `ensureAudio` where it exists.
- **`support.ts`:** the SIMD probe is valid (`WebAssembly.validate` returns true in Node). The messages and the order of checks are fine.

## Needs a human live check

1. **iPhone Safari:** does it start, are frames processed (finding 11), and does sound play with the silent switch on? Read the camera size from the readout. Today it will show 640×480 (finding 1).
2. **Phone heat:** play for 5 minutes. Note the tier changes (console) and processed fps per minute, with and without a detection cap (finding 3).
3. **Laptop close range:** at 30, 45, 60 and 90 cm, let a hand leave and re-enter the frame. Note re-find time and whether "Move back" shows at the right moments (findings 4, 5).
4. **Phone with a resting second hand** at the bottom of the frame: does "Move your hand back a little" stay on (finding 4)?
5. **Responsiveness A/B:** `?config=new&tier=medium` against `?config=baseline&tier=medium`. Blind "which follows your hand better", plus the `e2e` numbers (finding 6).
6. **Palm↔back turns:** turn quickly palm → back → palm in front of the laptop. Watch the debug orientation (`D` key) for a held old face, and the skeleton for flips (finding 8).
7. **Two people side by side**, each pinching with their right hand: check that both readings stay sensible (finding 9).
8. **Firefox and Safari desktop:** one full play session each. Note the `e2e` value: no `~` means the browser gives a capture time.
