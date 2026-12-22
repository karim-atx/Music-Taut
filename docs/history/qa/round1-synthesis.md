# QA round 1: synthesis

Sources:
- [round1-vision-devices.md](round1-vision-devices.md) (QA-1: vision and devices);
- [round1-gestures-experience.md](round1-gestures-experience.md) (QA-2: gestures and experience).

The two reviewers worked independently, each with their own research and measurements. This file merges their findings into one ranked list of changes, says where they disagreed and how that was resolved, and names the measure for each change.

Implementation follows the order below (Phase C). Before/after numbers are in [round1-results.md](round1-results.md), written after implementation.

## What the user reported, and what explains it

| user report | explanation (who found it) |
|---|---|
| "One hand drops its pinch by itself, and the string pins at a length I didn't want" | The release rule fires after 2 low frames at 11–14 fps, mostly because a neighbouring finger takes the classifier's probability while the hand turns (13 of 21 drops). The first release frame pins the end for good, at the last held frame, when the fingers are already opening (0.27–0.34 palm lengths off). Nothing allows a re-grab (QA-2 F1–F3). |
| "Sometimes it doesn't register the touch at all" | The classifier splits its probability between fingers, and on the held-out laptop file it misses 45% of palm-on index pinches. A plain image-distance rule did not miss them (QA-2 F5). Strings also need both pinches within 300 ms (QA-2 F4). Hands found late add to it (QA-1 F6). |
| "At every rotation" | Side-on, the tracked thumb is often visibly away from the finger: no detector can see that contact (both). Palm/back flips in some sessions make the orientation-dependent rules wrong (QA-1 F4). |
| "Baseline feels slightly more responsive than new" | `new`'s display filter (1.5 Hz / beta 5) lags 40–45 ms, against 20 ms for baseline. Plucks and string ends read the same smoothed points (QA-1 F1). |
| "Better at a distance than close, on the laptop" | Close-up hands are kept while they approach smoothly, but once lost they are not found again: big cut-off palm, fixed-focus webcam, 640×480 (QA-1 F5). The recordings hold almost no close-up play, so this is partly inferred. |
| "Sometimes it finds my hand in the wrong orientation, or a flipped skeleton" | MediaPipe itself: in two sessions 17–24% of frames are flipped skeletons and 24–32% have wrong left/right labels; in 45–56% of two-hand frames both hands carry the same label (QA-1 F4). |
| Phone slows from ~30 to 8–10 fps | GPU heat in the worker, not the camera. Pose competes with hand detection on the same GPU, 4 times a second (QA-1 F2, F7). |

## Conflicts between the reviewers, and how they were resolved

1. **Self-calibration** (the user asked for it; QA-2 found it not worth adding).
   - QA-2 measured: one fixed threshold transferred across devices; the naive version raised phone false pinches 3.4 → 5.4/min; the guarded version gained nothing.
   - **Resolution:** implement QA-2's *guarded* version with its safe limits:
     - learn "touching" only from pinches held ≥ 300 ms;
     - learn "open" only from still, palm-on or back-on frames of the main hands;
     - move at most ±15%;
     - `on` ≤ 0.5 × the open level.
   - It is allowed to make starting *stricter* freely, but *easier* only within those limits. Measure its false pinches on every recording; if it raises them anywhere, ship it as "tighten only".
2. **3D distance check from Round 2b vs QA-2's finding that 3D distance cannot detect contact.**
   - Both are right: the 3D check is only a veto on starts, and it cost side-on recall.
   - **Resolution:**
     - The new default start rule is image distance *gated by the classifier*. The classifier's features include the 3D ones, so a pinch is never decided by image overlap alone, which is what the user asked for in Round 2b.
     - The Round 2b depth veto stays for the classifier's own starts: the advanced finger mode, and fingers other than the index.
     - It is never used to release.
3. **Phantom hands making false strings on the phone** (QA-2: 19 on one phone file). QA-1 calls the phantoms a tracking issue; QA-2 wants a gesture-level guard.
   - **Resolution: both.**
     - The gesture guard: the smaller hand at least 0.5× the larger's palm, pinch points at least 1 palm length apart.
     - Turn on tracking plausibility in `new`: the Round 2b display audit showed it costs no smoothness, and it lowered phone still-hand travel 3682 → 1063.
     - Confirmation frames stay off, because they delay every new hand by 3 detections, which is the opposite of the responsiveness the user wants.
4. **Re-grab window: user "about 400 ms", QA-2 700 ms.**
   - QA-2's data: median re-grab gap 529 ms on the laptop; 9 of 15 laptop gaps are under 700 ms.
   - **Resolution: 600 ms**, close to the user's figure and covering the median.
   - Measure re-grabs live through the decision log.
5. **Hand lost while stretching: today cancel after 500 ms; QA-2 slip then pin.**
   - **Resolution:** a lost end slips for the same 600 ms. A hand found again near it takes it back; otherwise that end pins.
   - If *both* ends are lost, the string is cancelled, so leaving the view with both hands still throws a string away.
6. **Display filter beta: QA-1 recommends 20 (try 30–40 if still sluggish).**
   - QA-1's sweep: 1.5/20 has the same still-hand steadiness as 1.5/5 and lags 20–25 ms.
   - **Resolution:** 1.5/20 in `new`, with the low tier using 1.5/30, since fewer detections there.
7. **Picker mode: which pinches count.**
   - QA-2 recommends "any pinch" with a distance rule that it measured for the index only.
   - **Resolution:** in picker mode, start on the index by the gated distance rule. Other fingers start by the classifier (with the depth veto), so a middle-finger pinch still works.
   - Measure false pinches for the OR. QA-2 warns that classifier OR distance raised phone false pinches; if it does here, restrict picker mode to the index and say so on the cards.

## Ranked list of changes, and how each is measured

Order: the user's top complaint first, then the user's explicit items, then by expected impact.

| # | change | from | measure (before → after) |
|---|---|---|---|
| 1 | **Forgiving release.** A held pinch releases only when the score is low *and* the image gap to the held finger has opened by ≥ 0.25 hand sizes above its smallest value (or ≥ the off distance) for 200 ms, or the hand makes a fist for 200 ms. Safety release after 4 s of low score. Orientation changes never end a hold. Never released by tracking loss (coasting already holds). A "slipping" state is exposed for feedback. | QA-2 F3, user C1 | accidental releases per minute in hold segments, release delay median/p90, false-hold share of open steps (`qa2-releases` method on the shipped code) |
| 2 | **Pin at the last closed frame.** Each held end keeps 600 ms of history (position, image gap). On pin, use the last frame whose gap was within 0.08 hand sizes of the pinch's smallest gap, else the position 250 ms before. | QA-2 F2, user C1 | pin length error at intended releases, median/p90 palm lengths |
| 3 | **Re-grab grace 600 ms.** A released or lost end slips; a pinch by the same hand, or a hand within 1 palm length of the end, continues the same string. A string pins when both ends have pinned. | QA-2 F1, user C1 | unit tests; wrong-length pins per minute on the two-hand clips; live decision log |
| 4 | **Arm window 1.5 s + phantom guard** (palm ratio ≥ 0.5, ≥ 1 palm apart) + plausibility on in `new`. | QA-2 F4, QA-1 | false strings per minute on one-hand recordings; the stretch clip makes a string; phantoms per minute |
| 5 | **Touch detection: gated image-distance start** (index: gap ≤ 0.225 hand sizes with some finger ≥ 0.4; release as #1 with off 0.45), classifier for the other fingers, guarded self-calibration. | QA-2 F5, user C2 | recall / wrong finger / false pinches per minute / delay per view and device, cross-device |
| 6 | **Feedback:** a continuous closing ring from the image distance; a holding anchor; slipping shown as a dashed ring with a countdown arc; "pinch your other hand" while one hand waits; the live length and note while stretching; the end softly flashes while slipping. Picker mode previews the palette's instrument. | QA-2 F6, F7, user C1 | browser test feedback counters; by hand |
| 7 | **Display filter 1.5/20** (responsiveness). | QA-1 F1, user C4 | lag ms and distance behind (QA-1 filter sweep), still-hand travel (display audit); end-to-end estimate |
| 8 | **Pose: every 2 s while searching in `new`, and never overlapping a hand detection.** | QA-1 F2 | share of frames carrying pose; detection time on pose frames (live recording) |
| 9 | **Orientation:** lock left/right per hand (5 confident frames to set, 1 s of confident contrary labels to change), opposite labels for one person's two hands, no palm↔back jump without passing side-on (or 1 s). | QA-1 F4, user C3 | palm/back correct share (QA-1 orient scripts); same-label two-hand frames |
| 10 | **Latency instrumentation:** pass the rVFC metadata on; record capture→callback and the decision time; show end-to-end in the readout. | QA-1 F8, user C4 | end-to-end per stage, new vs baseline |
| 11 | **Capability tiers** (high / medium / low) chosen from measured worker time, with runtime step-down on slowdown (heat) and Compute Pressure where available. Levers: pose rate, drawing effects, drawing rate, display filter. Replaces the camera-size step-down. Record the user agent and WebGL renderer. | QA-1 F7, tiers; user C5 | tier selection unit tests; live 5-minute phone run |
| 12 | **Close range:** "move back" when the hand's larger side is over 50% of the short side, or a big hand was lost and not re-found within 300 ms; "come closer" from 15% on laptops; a framing guide on first use. | QA-1 F5, user C3 | distance-hint unit tests; live distance sweep |
| 13 | **All browsers:** Playwright Firefox and WebKit projects (WebKit in CI); Safari < 16.4 "please update"; wrap `close()` for Firefox; offer touch mode when tracking fails or stays too slow. | QA-1 matrix, user C5 | Playwright per browser |
| 14 | **Tests and logs:** per-string decision-log summary (arm gap, release cause per end, slip time, re-grabs, length change); stretch-and-pin tasks in Guided play with a target length; plan text fixed (levels). | QA-2 F8 | — |

## Deferred, with reasons

- **numHands 1↔2 switching, lite landmark model, CPU-delegate auto-choice** (QA-1 F3). Each needs a live measurement first (graph rebuild on `setOptions`, model compatibility, device timing). The tier system records the needed data; `?delegate=cpu` already exists for a manual test.
- **Pose-based palm/back check for long flipped-skeleton runs** (QA-1 F4 item 4). The recordings don't keep the pose hand points. Recordings will now save them, so this can be measured next round.
- **Undo last string button** (QA-2 modes). Useful, but outside this audit's gesture fixes. Proposed for the next UI phase.
- **A new standalone "Stretch and pin" test.** Instead, its tasks go into Guided play, which the user is about to record, so the next recording measures real string-making.
