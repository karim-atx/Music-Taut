# QA round 1 — Gestures and experience (QA-2)

Branch `recognition-audit` (draft PR #8), commit `bef5a0e`. Offline audit only: no app code or tests were changed.

My measurement scripts and their outputs are in `scripts/qa/`:

- `qa2-releases.script.ts` → `qa2-releases.txt`: accidental releases, their causes, length errors, and simulated forgiving release rules.
- `qa2-detectors.script.ts` → `qa2-detectors.txt`: the shipped classifier against distance rules, cross-device, with self-calibration and combinations.
- `qa2-strings.script.ts` → `qa2-strings.txt`: the two-hand clips through the full pipeline, the arm window, and false strings.
- `qa2-inventory.script.ts` → `qa2-inventory.txt`: what each recording contains.

Run any of them with `npx vitest run --config scripts/vitest.config.ts qa2-<name>`. Every script uses the default tracking profile (`new`) and the shipped settings.

**Data limits, read first.**

- Every recording is of one person, on one laptop and one phone.
- No real two-hand play session exists. There is no Guided play recording. No decision log of a session with strings exists.
- The only two-hand clips with string-making are the short `recordings/*` clips, at about 7.6 fps and without labels.
- Most cells hold 2–6 pinch steps. Treat a single percentage as a hint, not a result.
- The shipped classifier was trained on `pinch-test/laptop` and `pinch-test/phone`. Only `laptop-2`, `phone-2` and the Angles tests are held out for it.

## Executive summary

The user's main complaint is: "one hand drops its pinch by itself, and the string is pinned at a length I did not want". Four separate faults lead there. All four can be fixed in gesture logic, without a better tracker.

1. **A dropped pinch pins its end at once and for good.** The first frame without a pinch pins that end. There is no grace period and no way to grab it again (`src/model/strings.ts:195-198`).
2. **The pinned point is wrong even when the player releases on purpose.** The end is pinned at the last held frame. By then the fingers are already opening. The error is a median of 0.27–0.34 palm lengths per end, while one note step is 0.6 palm lengths. Pinning at the last frame where the fingers were still closed cuts this to 0.03–0.04.
3. **The release rule is twitchy.** It releases when the held finger's probability stays under 0.2 for 80 ms. At 11–14 fps that is two frames.
   - Holding a pinch while the hand turns, the shipped app dropped it 8.5 times a minute on the laptop and 3.4 on the phone.
   - All 21 drops happened while the hand turned (Pinch test 2's turn steps and the Angles test). None happened in a still hold.
   - The most common cause (13 of 21): a neighbouring finger "took" the probability. The thumb still touched, but the classifier split its belief between fingers.
   - A release rule that also needs the fingers to visibly open roughly halves the drops (laptop 8.5 → 4.5/min) or more (phone 3.4 → 1.1/min). It adds about 100 ms to a real release.
4. **Strings are made only if both pinches start within 300 ms of each other.**
   - The only "stretch" clip in the fixtures makes no string at all, because its pinches started 540 ms apart.
   - On the phone, a tiny phantom copy of the real hand pinches at the same moment as the real hand. In the one-hand Pinch test 2 this made 19 false strings (4.2 a minute).

On missed touches, the shipped classifier is not more reliable than a simple rule:

- The rule is: image-plane thumb–index distance, divided by hand size, with hysteresis (start at 0.225, release at 0.45).
- Tuned on one device and tested on the other, the rule matched or beat the classifier for index pinches in every view on both devices. It also held the pinch through more of the Angles test (laptop 47% vs 40%, phone 100% vs 84%).
- Its cost is more false pinches on the phone: 3.4/min, or 2.3/min when gated by the classifier, against 1.2/min.
- The same threshold pair came out of the tuning on each device independently. Self-calibration added nothing here, and the naive version made false pinches worse.

I recommend:

- **Default:** picker mode with "any pinch", detected by a combined rule (distance start gated by the classifier, release only when the fingers visibly open).
- **Advanced:** finger = instrument stays a labelled experiment. Middle, ring and pinky pinches side-on were 0% on held-out data on both devices.

## Findings, ranked by expected impact on the user's problems

### F1. A string end pins on the first frame its pinch drops, and can never be grabbed again

**Evidence (code).**

- `StringBoard.stretch` (`src/model/strings.ts:195-198`) works per end. While the hand has `finger`, the end follows it. On the first frame `finger` is null, the end's hand is set to `null`, and the end is frozen for good.
- Nothing re-attaches a hand to an end whose hand is `null`. A new pinch cannot start a string while one is live: `update` only calls `tryArm` when there is no live string (`strings.ts:135-137`).
- So after an accidental drop, the player's only way out is to let go with the other hand too (which pins the string) and then clear it.
- The traced path from a released pinch to a pinned anchor:
  1. `HandPinch.update` (`src/gestures/pinch.ts:301-309`): the held finger's score is under `off` for `releaseMs`, so `release()` runs.
  2. `PlayEngine.update` (`src/gestures/engine.ts:190-201`) passes `finger: null` to the string board.
  3. `StringBoard.stretch` sets `aHand` or `bHand` to null.
  4. When both are null, `pin()` (`strings.ts:216`).
- The pinned coordinates are whatever `s[end]` held on the last frame with a pinch (`strings.ts:196`), which is `pinchPoint(h.hand, finger)` (`engine.ts:197`).
- If the hand is lost for longer than its coasting window (200–400 ms), it gets a new id. The old end then waits 500 ms and the whole string is cancelled (`strings.ts:185-192`). The new id cannot take the end over.

**Evidence (data, `qa2-strings.txt`).**

- In `recordings/pinch-index-middle`, hand 1 drops its index pinch at 3.64 s and pinches again at 4.04 s (a 400 ms gap). Its end was already pinned and stays pinned.
- `recordings/pinch-3fingers` shows the same pattern, with a 260 ms gap at 7.11 s.
- In the pinch tests (`qa2-releases.txt`), the point where a player grabs again lies a median 0.35 palm lengths (laptop) to 0.87 (phone) from where the end was pinned. So the player can find the end again.

**Fix.**

1. **Re-grab grace.** When an end loses its pinch, keep it "slipping" for **700 ms** instead of pinning it. If the same hand, or a hand found again within 1 palm length of the end, pinches (any finger) during that time, the end follows it again. After 700 ms the end pins at the position from F2.
2. **Tracking loss.** Treat a held hand that is lost (or gets a new id) the same way: slipping for 700 ms, then pin, instead of cancelling after 500 ms. Rebind a new id that pinches within 1 palm length of the end.
3. Only pin the whole string when both ends have been released for longer than the grace period.

**How to measure.**

- Add a "re-grab" event to the decision log. Metric: one-sided drops that end in a re-grab, per minute of two-hand stretching.
- Target: under 1 pinned-by-accident end per 10 strings in a new two-hand test (see "Testing-method changes").
- There is no recording to measure this on today.
- In my layer simulation, loss grace changed nothing (L4 vs L3, L13), because no drop in the one-hand recordings came from tracking loss. Its value can only be checked with two-hand recordings.

### F2. Even a real release pins the end a third of a palm length off

**Evidence (`qa2-releases.txt`, "intended releases").**

- Setup: for each "Release" step that follows a held pinch, I compared the pinned point with the pinch point when the Release card appeared.
- The pinned point is the last held frame, as the app does it today. Its error is:
  - laptop: median 0.27 palm lengths, p90 0.46 (35 releases);
  - phone: median 0.34, p90 0.57 (36 releases).
- The pinch point is the midpoint of the thumb tip and the fingertip (`pinch.ts:495-499`). So it moves as soon as the fingers start to part. The release then comes 100–130 ms (median) after the fingers are half open.
- Other rules, measured on the same releases:

  | Pin at… | laptop median / p90 | phone median / p90 |
  | --- | --- | --- |
  | last held frame (today) | 0.27 / 0.46 | 0.34 / 0.57 |
  | position 150 ms before the release frame | 0.08 / 0.34 | 0.14 / 0.49 |
  | position 250 ms before the release frame | 0.03 / 0.25 | 0.04 / 0.40 |
  | **last "still closed" frame** (image gap to the finger's end bone within 0.08 hand sizes of its smallest value in this pinch) | **0.03 / 0.20** | **0.04 / 0.25** |

- Scale: `src/model/pitch.ts` maps 1–7 palm lengths onto 11 pentatonic notes, which is 0.6 palm lengths per step. The note changes once the length passes a boundary by 30% of a step.
- So an error of 0.3 palm lengths per end, at both ends, can move a string by a note.
- **That last step is my estimate, not a measurement.** The direction of each end's error relative to the string is unknown offline.

**Fix.**

- Keep a short history (about 600 ms) of each held end: position and image gap.
- On release, pin the end at the last frame where the gap was still within **0.08 hand sizes** of the smallest gap seen in this pinch. This can be computed live.
- If no such frame exists in the history, use the position 250 ms before the release.
- This also makes a slower, more forgiving release (F3) free in terms of length.

**How to measure.** Use the same metric as above (`qa2-releases` "intended releases"), and add it to the new two-hand test as "pin length error". Target: median under 0.05 and p90 under 0.25 palm lengths per end.

### F3. The release rule drops held pinches while the hand moves or turns

**Evidence (`qa2-releases.txt`).**

- The rule (`pinch.ts:301-309`, `config.ts:34`, `config.ts:43`): release when the held finger's probability is under `off` = 0.2 for `releaseMs` = 80 ms.
- The recordings run at 10.7–14.3 fps (`qa2-inventory.txt`). There, 80 ms means "2 frames in a row".
- Hold segments: "pinch and hold", "keep pinching and turn" and the Angles test holds. Each window runs from the first detection to 200 ms before the segment ends.

| | laptop | phone |
| --- | --- | --- |
| hold segments (never detected) | 70 (22) | 70 (26) |
| hold time | 106 s | 104 s |
| accidental drops | 15 = **8.5/min** | 6 = **3.4/min** |
| gap until held again, median | 529 ms | 1800 ms |
| gaps under 700 ms | 9 | 1 |
| point moved inside the 80 ms release window, median / p90 | 0.17 / 0.66 palm lengths | 0.11 / 0.19 |

- **Where:** all 21 drops were in holds where the hand turned: Pinch test 2 "pinch, then turn" segments, or Angles test holds.
- Zero drops came from the still holds: every pinch step of the PR #7 pinch test, the plain steps of Pinch test 2, and the Quality check. So the pinch test's still holds do not show this problem. Real play, where hands move to stretch a string, does show it.
- **What triggered each drop** (the state on the release frame):
  - **a neighbouring finger took the probability** (the held finger fell under 0.2 while a neighbour scored higher): laptop 9, phone 4;
  - "no pinch" won: laptop 3, phone 2;
  - **hold-through-rotation ended because the hand was read as "back" again**: laptop 3. `keepsThroughTurn` returns false as soon as the orientation is not "side" (`pinch.ts:360`). The low-score timer (`lowSince`) kept running during the side-on hold, so the release fires on the first frame read as back;
  - fist rule: laptop 1;
  - tracking loss (new id), edge cut, depth check, speed: **0**.
- The depth check and the speed rule only block starts (`pinch.ts:333-338`), so they cannot release a pinch. They can only delay a re-grab.
- I used the shipped tracking profile `new`, where the hidden-finger hold is off (`config.ts:119`).

**Fix (rules and values).** While a pinch is held:

1. Count a frame as "low" when the held finger's probability is under `off` (unchanged).
2. **Release only when, in addition, the image gap from the thumb tip to the held finger's end bone has grown by at least 0.25 hand sizes above its smallest value in this pinch, for 150 ms.**
   - This is the hold-through-rotation idea (`rotationHold`), applied in every orientation.
3. **Safety:** release anyway after 4 s of low scores. This is the existing `rotationHold.maxMs`.
4. Do not end a hold because the orientation changes (fixes the `pinch.ts:360` case).
5. Keep the fist rule. A fist really ends a pinch.
6. A held hand that is lost: see F1 (700 ms grace).

**Effect, simulated** as a layer on top of the shipped tracker (layer L13 in `qa2-releases.txt`; L3 is the same with a 1.5 s safety):

| rule | drops/min laptop, phone | release delay median / p90 ms (laptop; phone) | false-hold share of open/move steps (laptop, phone) |
| --- | --- | --- | --- |
| shipped | 8.5, 3.4 | 101/334; 100/400 | 10.4%, 10.0% |
| L13: low **and** gap opened 0.25 for 150 ms (else 4 s) + 700 ms loss grace | **4.5, 1.1** | 199/432; 200/700 | 11.5%, 11.7% |
| L6: low and gap opened 0.15 for 100 ms (else 1 s) | 5.7, 2.3 | 134/334; 130/400 | 11.0%, 9.4% |
| L1: only a longer delay (250 ms) | 4.5, 4.6 | 300/1767; 267/767 | 12.5%, 12.0% |
| L7: release on "no finger" (1 − p(none) < 0.2) | 1.4, 0.6 | 300/1767; 433/1700 | **27.9%, 40.1%** |
| L10: release only when p(none) ≥ 0.5 | 2.4, 0.6 | 134/1634; 133/1200 | 18.4%, 19.9% |

What the table shows:

- Holding on "some finger touches" (L7–L12) removes more drops. But it leaves pinches stuck on open hands for 18–42% of the open-hand time.
- The classifier's "no pinch" probability on an open hand is not reliable enough to decide a release by itself.
- The gap rule (L13) is the best trade-off. The extra ~100 ms of release delay costs nothing in length if F2's pin-at-last-closed-frame is used.
- The drops left after L13 are long gaps (0.9–15 s) at side-on and back-on angles. There the tracked landmarks lose the contact for seconds. That is recognition, not release logic.

**How to measure.**

- Metric: `qa2-releases` drops per minute of moving holds, release delay p90, and false-hold share.
- Recordings: Pinch test 2 turn segments, the Angles test, and the new two-hand test.
- Targets: drops under 2/min on both devices; release delay p90 under 500 ms; false-hold share within 2 points of today.
- Also report the cause counts for every drop in the decision log (F8).

**A note on the existing "stuck" pinches.**

- The shipped app already holds pinches into the following "open hand" steps for 36–58% of that time in Pinch test 2 (laptop-2 open/palm 36%, open/back 58%; phone-2 open/palm 55%). See `qa2-releases.txt`, "false-hold time by step".
- On phone-2, half of that time is the phantom hand of F4.
- Any new release rule must be checked against this metric, not only against drops.

### F4. Strings arm only when both pinches start within 300 ms, and phantom hands arm them on the phone

**Evidence (code).** `tryArm` makes a string only if the two most recent unused pinches started within `armWindowMs` = 300 ms (`strings.ts:141-146`, `config.ts:168`). A player who pinches one hand and then the other a moment later gets nothing, and nothing on screen says why.

**Evidence (data, `qa2-strings.txt`).**

- **`recordings/stretch`, the only stretch clip, makes no string.** Hand 1 pinches at 2.08 s and hand 2 at 2.62 s: 540 ms apart. Both then hold for 4 s.
- With a 1500 ms window, the clip makes its string at 2.62 s. `pinch-4fingers` also makes its first string 1.45 s earlier. The other 7 clips are unchanged.
- Across the two-hand clips, 12 of 30 overlapping two-hand pinch pairs started more than 300 ms apart.
- **Phantom hands.** In the one-hand pinch tests, run through the full pipeline in picker mode, every string is a false string:
  - `pinch-test/phone-2`: **19 strings in 4.5 min (4.2/min)**. Every one is between the real hand and a "hand" about 0.2 times its size, near the image corner (x 0.95–0.96, y 0.87–0.89, or x 0.05). That hand pinches the same finger in the same frame as the real one.
  - `angles/phone`: 5 strings. One has a 0.2 size ratio. Four are between two hands of equal size; I cannot tell offline whether that is the resting real hand or a duplicate.
  - Laptop: 1 false string; `pinch-test/phone`: 2.
- A string made between a real hand and a phantom, then pinned when the phantom drops or copies the release, would look to the player like "my string pinned at a length I did not want". **This is a likely contributor, not a proven one.** Why the tracker keeps these hands is QA-1's area. The tracking `plausibility` rule (at least 40% of another hand's size) would drop them, but it is off in `new`.

**Fix.**

1. **Arm window 1500 ms**: arm when both hands hold an unused pinch at the same moment and the first one started at most 1.5 s earlier.
   - Effect: the stretch clip makes its string.
   - Cost, measured: in one-hand tests, other-hand pinches that would newly arm go from 1 to 2 (`pinch-test/phone`). The other files do not change, because the phantom cases are already within 300 ms.
   - False strings in one-hand tests: phone-2 19 → 20, angles/phone 5 → 7.
   - The future Re-tune gesture (one pinch near a string end waits 300 ms) can keep its own 300 ms check for pinches that start on a string end.
2. **Gesture-level guard against phantoms and resting hands.** Arm only if:
   - the smaller hand's image palm length is at least 0.5 times the larger's (the 19 phone-2 phantoms are 0.17–0.22);
   - the two pinch points are at least 1 palm length apart.

   This is independent of whatever tracking does.

**How to measure.** Add "false strings per minute in one-hand tests" (`qa2-strings`) to the decision report. Target: 0 on every pinch test and Angles test. Also: "stretch clip makes a string", and arm success in the two-hand test.

### F5. Missed touches: a tuned distance rule is at least as reliable as the classifier for index pinches

See the comparison table below. In short:

- **Image-plane thumb–index distance in hand sizes** separates touching from open well on both devices:
  - pinch frames: median 0.05–0.11;
  - open-hand frames: median 0.65–0.93.
  - (`qa2-detectors.txt`, distances section.)
- MediaPipe's **3D world** distance does not separate them. During a real pinch it reads 0.22–0.89 hand sizes, and side-on 0.83–0.89, so a 3D rule gets 0% side-on.
  - This matches MediaPipe's own note that depth is relative and approximate ([Hand Landmarker docs](https://developers.google.com/edge/mediapipe/solutions/vision/hand_landmarker)).
  - It also explains why the first cm-based detector failed.
- Where both fail: in laptop-2 side-on index steps, the tracked thumb sits 1.12 hand sizes from the index (median) while the user touches. No rule on these landmarks can see that contact. This agrees with the plan's "landmarks wrong 34" finding.

**Fix.** For the picker default, start a pinch with the **distance rule (on 0.225 hand sizes, off 0.45, 2 frames and 100 ms)**, gated by the classifier: some finger's probability ≥ 0.4. Hold it with the F3 rule. Keep the classifier's finger only for the advanced mode.

**How to measure.**

- Metric: `qa2-detectors` index recall per view, false pinches per minute, and the Angles held share.
- Data: cross-device, plus new recordings of another person.
- Target: recall ≥ the classifier's in every view on held-out files; false pinches at most 1.5/min on each device.

### F6. "Finger = instrument" is not realistic with one camera; picker mode previews the wrong instrument

**Evidence (data, held-out files only: `pinch-test/laptop-2` and `phone-2`, recall % with wrong-finger % in brackets).**

| finger | laptop-2 palm / side / back | phone-2 palm / side / back |
| --- | --- | --- |
| index | 55 / 22 / 100 | 100 / 69 / 100 |
| middle | 100 / **0** / 100 | 75 (25 wrong) / **0** / 100 |
| ring | 100 / **0** / 100 | 91 (9 wrong) / **0** / 100 |
| pinky | 65 / **0** / 14 | 42 (27 wrong) / **0** / 49 |

- Side-on, middle, ring and pinky were never held on either device (4 of 4 steps missed per cell).
- **Design guidance agrees:**
  - Meta: index pinch is the most precise, and accuracy drops for middle, ring and pinky ([gesture design](https://developers.meta.com/horizon/design/hands-gesture-design/)).
  - Meta: keep the gesture vocabulary small, with one core selection gesture ([best practices](https://developers.meta.com/horizon/design/hands-best-practices/)).
  - Meta's newer microgestures add thumb taps and swipes on the index rather than other-finger pinches ([microgestures](https://developers.meta.com/horizon/design/design-microgestures/), read through a search summary).
  - Apple: avoid gestures that need a specific hand or several fingers, and never make a custom gesture the only way to do something important ([HIG Gestures](https://developer.apple.com/design/human-interface-guidelines/gestures)).
  - Research: a recent skeleton benchmark notes that a thumb-to-index tap and a thumb-to-middle tap differ only in fine detail ([OMG-Bench, arXiv 2512.16727](https://arxiv.org/abs/2512.16727)). The plan already cites ShadowTouch and GestureGPT for ring and pinky errors.
- **Code: the picker-mode preview is misleading.**
  - The ring, the fingertip dot and the hand tag all use the finger's own instrument. `fingerColour = instrumentForSingleFinger(f)` (`src/main.ts:567`), and `colourTargets` uses `instrumentForSingleFinger` and `instrumentForPair` (`src/model/handColour.ts:101`, `110`) without knowing the picker (`engine.ts:230-234`).
  - With Guitar picked, a pinch read as the middle finger shows a Violin colour and a "Violin" tag. Ring + pinky shows "No instrument". The string that is then made is a Guitar.
  - The preview was meant to let the player fix a misread before committing. In picker mode it reports a "misread" that does not matter.

**Fix.**

- Keep picker mode the default. In picker mode, preview the palette's instrument and never show a finger's instrument or "No instrument".
- Keep "Advanced: choose instrument by finger". Limit it to **index and middle** (Guitar, Violin, Bass), labelled "experimental, palm towards the camera".
- Keep the plan's gate: becoming the default needs at least 90% correct instruments in Guided play in finger-pair mode.

**How to measure.** Guided play in finger mode, per view: correct instrument on the first try. Picker mode: no wrong-instrument tag ever shown (a unit test on `colourTargets` with a picker).

### F7. The player cannot see a pinch building, holding, slipping, or waiting

**Evidence (code).**

- **Building:**
  - The ring fills from probability `ringFrom` = 0.3 to `on` = 0.4 (`config.ts:164`, `main.ts:584-592`). That is a 0.1 band, so in practice the ring is either empty or full.
  - Once the pinch is pending, the ring is full (`main.ts:591`). A player cannot see "almost there".
- **Start:** one 280 ms pulse (`render/pinchRings.ts:32`), the skeleton colour, and the tag. OK.
- **Holding:** no ring at all once `finger` is set (`main.ts:587`).
  - Nothing shows a pinch going weak before it drops.
  - The plan's dashed ring spinning around each pinch point while pinching (PLAN.md, Visuals: Anchors) is not drawn. `render/strings.ts:95` draws only the anchor dot.
- **One hand pinched, waiting for the other:** nothing. After 300 ms the chance is gone without a sign (F4).
- **One end pinned during a stretch:** the end freezes. Nothing says it can (or cannot) be grabbed again.

**Fix.** See "Feedback design" below.

**How to measure.**

- Feedback counts already exist for browser tests (`feedback` in `main.ts:539`). Add "slipping shown before a drop" (share of drops preceded by ≥ 150 ms of slipping) and "re-grabbed while slipping".
- Final check: by hand, with a person.

### F8. The tests measure still, one-hand pinches; play is two moving hands

**Evidence.**

- All 21 accidental drops came from turning holds. The still 2-s holds had none (F3).
- The pinch test's "recall" counts any hand holding the finger, so a phantom hand copying the pinch also scores.
- Guided play's success is "a string of the asked instrument was made". It does not look at whether the string kept both ends until the player let go, or at its length.
- No two-hand recording exists. My string-level findings (F1, F4) rest on nine 6–23 s clips at 7.6 fps.
- The decision log saves per-frame decisions, but no per-string summary of why each end was released.

**Fix.** See "Testing-method changes".

### Smaller points

- **Plan and config disagree.** PLAN.md "Temporal rules" says start 0.6, margin 0.2, release 0.3 (`docs/PLAN.md:149-150`). The shipped model levels are on 0.4, margin 0.1, off 0.2 (`config.ts:34`). Update the plan text.
- **The Round 2b depth check** only gates starts. During a hold, MediaPipe's 3D gap reaches 0.75–0.92 hand sizes at p90 on the palm steps of laptop-2 and phone-2 (world p90 in the distances section). So the depth check can block a re-grab even while the player is touching. This is a guess about its share; I did not separate it out.
- **The fixed thresholds match XR practice.**
  - Adult palm bones average roughly 8 cm (my assumption). On that basis, 0.225 / 0.45 hand sizes is about 1.8 / 3.6 cm.
  - Compare Meta: start 1.6 cm, release 2 cm above the closest point, always at 3 cm ([grab specs](https://developers.meta.com/horizon/design/grab_specs/)).
  - Ultraleap's pinch detector: 2.5 / 3.0 cm ([docs](https://docs.ultraleap.com/xr-and-tabletop/xr/unity/plugin/features/pinch-detector.html)).
  - A-Frame: 1.5 / 2.0 cm ([source](https://github.com/aframevr/aframe/blob/master/src/components/hand-tracking-controls.js)).
  - Meta's own pinch is a thresholded thumb–index distance, about 97% precision and recall with four headset cameras ([UmeTrack, arXiv 2211.00099](https://arxiv.org/abs/2211.00099)).

## Classifier vs distance rule

**Setup** (`qa2-detectors.script.ts`):

- Same tracking (`new`) and the app's own evaluation (`tests/helpers/pinchEval.ts`). Time-weighted recall is measured from contact plus 150 ms. False pinches are onsets in open, move, point, flick and swipe steps.
- Distance rules use the app's temporal rules: start after 2 frames and 100 ms; release after 80 ms; no start while moving faster than 2.5 hand sizes per second; fist rule.
- Thresholds were tuned on one device's two pinch tests and tested on the other device. Objective: mean index recall over palm, side and back, minus 10 points per false pinch per minute.
- Both tunings independently chose **on 0.225, off 0.45** for the image distance.
- Index pinches only: 6 palm, 6 side, 4 back steps per device.

| detector (index pinches) | laptop recall palm / side / back | phone recall palm / side / back | false pinches/min laptop / phone | delay median ms (laptop; phone) | Angles test: pinch held (laptop / phone) | Angles: open hand read as pinching |
| --- | --- | --- | --- | --- | --- | --- |
| Shipped classifier, both files (one is its training data) | 66 / 33 / 100 | 100 / 91 / 100 | 1.16 / 1.15 | 68–164; 0–133 | 40% / 84% | 0% / 0% |
| Shipped classifier, held-out file only | 55 / 22 / 100 | 100 / 69 / 100 | 2.60 / 1.70 | 67–164; 0–334 | (held out) | |
| **Image distance 0.225 / 0.45**, tuned on the other device | **100 / 46 / 100** | **100 / 100 / 100** | 0.39 / **3.44** | 68–167; 0–67 | **47% / 100%** | 5% / 2% |
| Image distance, gated by classifier (some finger ≥ 0.4) | 100 / 46 / 100 | 100 / 100 / 100 | 0.39 / **2.30** | same | 47% / 100% | 4% / 1% |
| 3D world distance (MediaPipe world landmarks) | 28 / **0** / 72 | 100 / **0** / 100 | 0.00 / 3.44 | – | 47% / 100% | 5% / 8% |
| Classifier OR image distance | laptop-2: 100 / 38 / 100 | phone-2: 100 / 100 / 100 | 2.60 / 5.95 (the -2 files) | – | 47% / 100% | 5% / 2% |
| Self-calibrating image distance, naive (threshold between touch and open levels, no limits) | 100 / 58 / 100 | 100 / 100 / 100 | 1.16 / **5.36** | – | – | – |
| Self-calibrating, guarded (min(1.6 × touch, 0.6 × open p10), limits 0.8–1.25×) | 100 / 46 / 100 | 100 / 100 / 100 (1 more step missed) | 0.39 / 3.83 | – | – | – |

**Where each one fails.**

- **Classifier:**
  - It splits probability between fingers. That causes most accidental releases (F3) and wrong fingers (phone-2 palm: middle 25% wrong, pinky 27% wrong).
  - It is weaker on the laptop palm view than a plain distance (55–66% vs 100%).
  - It does not generalise across devices for ring and pinky (F6).
  - Its "no pinch" probability on open hands is not decisive enough to hold on (L7–L10).
- **Distance rule:**
  - It does not know which finger (by design).
  - It fires more on relaxed open hands, where the thumb lies over the index in the image (side-on open hands reach 0.10 hand sizes at p5).
  - It fired on 3 phone-2 swipes. Phone false pinches were 3.4/min (2.3 gated) against 1.2/min.
  - It cannot see contact the tracker does not show (laptop-2 side-on).
- **Both:** side-on depends on the landmarks, and every detector is bounded by them.

**Self-calibration and its risks** (`qa2-detectors.txt`, self-calibration section).

- **Naive** learning (threshold = touch level + 0.4 × (open level − touch level)) drifts upward. On the phone the start level rose from 0.225 to 0.58 and false pinches went 3.4 → 5.4/min. Each extra pinch, false or not, adds a "touch" sample, and the open level is far away. That is a feedback loop towards more false pinches.
- With limits (0.8–1.25×), the threshold simply sat at the cap (0.281), with more false pinches (laptop 0.39 → 0.78/min) and no recall gain.
- **Guarded** learning (follow 1.6 × this player's touching distance, but never above 0.6 × their near-open distance) stayed within 0.18–0.22 and changed nothing.
  - Without limits, its "open" level was pulled down by side-on overlaps and phantom hands, which sent the threshold to 0.099. That would cost recall.

**Safe limits, if it is ever added:**

- Learn the touch level only from pinches held ≥ 300 ms and not ended by a fist.
- Learn the open level only from still frames (speed < 1 hand size per second) on the main player's confirmed hands. Exclude side-on frames.
- Move at most ±15% from the shipped value. Never let `on` exceed 0.5 × the open level.
- Reset with "Reset calibration".

On these recordings, self-calibration is **not worth adding**, because one fixed threshold already transferred across devices. It may matter for other people. Measure that with other people's recordings first.

**Recommendation.**

- For the default picker mode, use the image-distance rule (0.225 / 0.45 hand sizes) to start, gated by the classifier's "some finger ≥ 0.4".
- Hold with the F3 gap rule.
- Use the classifier for finger identity only in the advanced mode.
- Keep the shipped classifier as a fallback switch (`GESTURES.pinch.detector`), as the score detector is today.
- Caveat: one person, small cells. Confirm with Guided play and a second person before changing the default.

## Recommended gesture modes

**Default: "Pinch to draw" (picker).**

- Choose the instrument on the palette (point and dwell 0.4 s, or tap). This is already the default.
- Any thumb-to-fingertip contact on both hands makes a string. The cards ask for the index, because it is the most reliable.
- Detection: distance start gated by the classifier (F5), gap-based release (F3), pin at the last closed frame (F2), 700 ms re-grab and loss grace (F1).
- Arm window 1.5 s, with the hand-size and distance guard (F4).
- Fix after the fact: tap or point at a string's tag. Add **Undo last string** (a button and the tag menu), following Meta's and Apple's advice to make actions forgiving and reversible ([Meta best practices](https://developers.meta.com/horizon/design/hands-best-practices/), [Apple HIG Gestures](https://developer.apple.com/design/human-interface-guidelines/gestures)).

**Advanced: "Choose instrument by finger" (experimental).**

- Index → Guitar, middle → Violin, index + middle → Bass. Ring and pinky (Harp, Oud, Sitar) only through the palette.
- Show "Palm towards the camera" in the advanced toggle's text.
- The string's tag stays tappable to fix a misread.
- Becomes the default only by the plan's ≥ 90% Guided play rule.

**Not recommended:** multi-finger styles chosen by finger count, until single-finger pinches are reliable in play. The same evidence applies: ring and pinky side-on 0%.

## Feedback design

Goal: the player sees the state early enough to correct it. No colour-only cues, no flashes, and with reduced motion no movement, only shape and opacity.

| moment | what to show | why |
| --- | --- | --- |
| Hand near a pinch | A **closing ring** at the pinch point. Its fill follows the image thumb–index distance from 0.6 to 0.225 hand sizes, continuously (not the 0.3–0.4 probability band). Colour = the palette instrument. | Continuous progress, like MRTK's pinch progress 0–1 ([MRTK3 hand tracking](https://learn.microsoft.com/en-us/windows/mixed-reality/mrtk-unity/mrtk3-input/packages/input/hand-tracking)), Ultraleap's SquishPercent, and three.js's cursor that shrinks from 5 to 1 cm ([OculusHandPointerModel](https://github.com/mrdoob/three.js/blob/dev/examples/jsm/webxr/OculusHandPointerModel.js)). |
| Pinch starts | Keep the short pulse. The ring becomes a **solid anchor dot** with an ink outline. | Clear "locked" state, like Microsoft's dashed-to-solid ray and donut-to-dot cursor on commit ([point and commit](https://learn.microsoft.com/en-us/windows/mixed-reality/design/point-and-commit)). |
| One hand pinched, other not yet | A faint **dashed guide line** from the anchor towards the other hand, and a small tag "Pinch your other hand". No time limit is visible (arm window 1.5 s). | Tells the player what is missing. |
| Stretching | String preview (exists), the note name (exists), and the **target note** for the length. | Length is the goal of the gesture. |
| Pinch slipping (low score, gap not yet open, or hand lost) | The anchor dot turns into a **dashed ring**, with a 700 ms countdown arc. Reduced motion: dashed and half opacity, no arc movement. | A warning before the end pins, so the player can squeeze again. |
| End pinned while the other end is held | A **lock mark** on the pinned end and, during the grace period, a soft halo meaning "grab here to continue". | Shows that the end can be grabbed again. |
| Both ends released | The existing snap and twang. The note is taken from the last closed frame (F2). | |
| After pinning | The tag with **Undo** for 3 s. | Reversible. |

Text cues: tags and the guide line are drawn on the canvas (they show in recordings). Buttons stay HTML.

## Testing-method changes

1. **New guided test "Stretch and pin"** (two hands, about 3 minutes, never used for tuning). There are 10 tasks, each in a given view (palm, side, back, and turning during the stretch):
   1. "Make a string about this long" (a target note shown as a length bar).
   2. Stretch slowly for 2 s while turning the hands a little.
   3. Let go.

   Each frame is labelled with the task and phase.

   Metrics:
   - arm success, and time from the first pinch to the string;
   - one-sided drops per minute of two-hand holding, with cause;
   - pinned-by-accident ends (an end pinned, then the same hand pinching again within 1 s);
   - **pin length error** against the length 300 ms before the first deliberate release, in palm lengths and in notes;
   - re-grab success.
2. **Add "hold while turning" to the Pinch test** for the index finger, and report drops per minute separately for still and moving holds. The still holds have 0 drops and hide the problem.
3. **Guided play:** count a task as a success only if the string was pinned without an accidental one-sided drop and within ±1 note of the asked length (show the length). Record both the instrument and the length outcome.
4. **Decision log, per string:**
   - the arm gap (ms between the two pinch starts);
   - for each end, the release cause (score low with the top class, gap opened, fist, lost, edge, rotation hold), the time, and the slipping time before it;
   - the length change between the first end's release and the pin;
   - re-grabs;
   - strings undone or cleared within 5 s of pinning (a proxy for a wrong length);
   - a "Wrong length?" button like "Wrong instrument?".
5. **Report false strings per minute on every one-hand recording** (`qa2-strings`). Today: phone-2 4.2/min.
6. **Pinch-test recall on the active hand only,** so a phantom copy cannot score. `pinchEval.ts` counts any hand.
7. **Another person.** Record the pinch tests and Stretch and pin with at least two other people, on two devices each, before changing defaults.

## What I could not measure offline

- Real two-hand play:
  - how often hands occlude each other or cross;
  - how far a held end moves before a player notices a drop (reaction time);
  - how often the length is wrong for the player.
- No such recording exists; the 7.6 fps clips are a weak stand-in.
- Whether a 700 ms grace and a ~100 ms slower release feel better or worse live. That is a human check.
- Whether the proposed feedback is noticed in time. That is a human check.
- Guided play results: no recording.
- Other people's hands, skin tones, lighting and cameras: one person only.
- Whether the phantom hands seen on phone-2 occur in the user's live sessions. That needs QA-1's tracking view or a live decision log.
- Sound: not in my scope, and I cannot hear it.
- The note error caused by pin errors (F2) is estimated from per-end distances, not measured on strings.
- The research summary was compiled by a separate research pass with web access.
  - Apple's HIG pages were read through their JSON data.
  - The Meta microgestures page was read through a search summary.
  - I found no paper that measures pinch false-release rates or the benefit of hysteresis.
