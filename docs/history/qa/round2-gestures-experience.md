# QA round 2: gestures and experience

Reviewed: commit `5e3a6f4` on `recognition-audit`. Compared with `bef5a0e`. I did not change any app code or tests.

## How I checked

- I re-ran `scripts/qa/round3-measure.script.ts` in picker and finger mode. The output matches `scripts/qa/round3-measure-picker.txt` exactly.
- I also ran it on a copy of `bef5a0e`. The "before" numbers in `round1-results.md` match too.
- I wrote scratch scripts. They are not in the repository; they live in the session scratchpad (`qa2-gestures/`):
  - `sweep.script.ts`: the round3-measure method, with settings changes applied in-process. It adds four things:
    - time from the Release card to the string end actually pinning (the round3 script measures to the pinch ending);
    - the release delay measured from the fingers being half open;
    - the cause of each release;
    - false-hold runs, and how often `pinPoint` falls back to the rewind.
  - `clips.script.ts`: the real two-hand clips (`tests/fixtures/recordings/*`, 7.6 fps) through `PlayPipeline` in picker mode, with every string event.
  - `board.script.ts`: `StringBoard` edge cases.
  - `slipshare.script.ts`: how often the hold ring shows "letting go".
- Unit tests: 461 of 461 pass.

## Findings

### 1. A string now pins 0.5–0.9 s later than before, and the results table mislabels this (important)

**Evidence.**

- In `round1-results.md`, the row "release delay, Release card → end pinned" (1176 → 1558 ms) measures the card to the **pinch ending**, not the pin (`round3-measure.script.ts:226-233`).
- The end pins `regrabMs` (600 ms) later (`strings.ts:291`).
- Measured from the card to the actual pin:

  | | before | after |
  |---|---|---|
  | laptop | 1176 ms | **2116 ms** (p90 3180) |
  | phone | 1336 ms | **1867 ms** (p90 3018) |

  Before, the pin came on the same frame as the pinch ending.
- The added time has two parts:
  - the gap rule: 167 ms median from half-open to pinch end on the laptop, 200 ms on the phone (p90 300 / 700 ms);
  - the 600 ms grace, which runs even when **both** hands have let go.
- The pinned length is right, but the snap, the twang and the moment the string can be plucked (`settleMs` after the pin) all come later.
- The text "Most of that is the 600 ms re-grab grace" is also wrong: the grace is not in the 1558 ms figure at all.

**Fix.**

- Pin at once (or after 200 ms or less) when the **last** holding end lets go by opening (`why: 'released'`), both ends at their last closed points.
- Keep the grace only for an end that slips while the other end is still held. See finding 3.
- Correct the row in `round1-results.md`, and add a "card → pinned" row.

### 2. A new string started soon after letting go re-grabs the old one instead (important)

**Evidence.**

- `clips.script.ts`, `recordings/pinch-index`: the player lets go with both hands and pinches again 270–530 ms later, four times. Each time both ends re-grab the same live string. That string never pins, and no new string is made.
- `board.script.ts` S2: both ends let go at ±0.2 and both hands pinch 400 ms later at ±0.15. The result is two re-grabs and 1 live string, not a pinned string plus a new one.
- Cause: while both ends slip, the string is still `live`. `tryArm` only runs with no live string (`strings.ts:165-166`), and the same hand re-grabs within 1.5 palm lengths (`strings.ts:270-275`).

**Fix.** The rule in finding 1: when both ends have been released by opening, pin at once. A new pinch then arms a new string.

### 3. A one-sided slip pins after 600 ms even though the other hand still holds the string (important)

**Evidence.**

- While one end is held, the string is still live. Waiting longer costs no latency there, because the string cannot pin until the other hand lets go anyway.
- Yet the slipping end pins for good after 600 ms (`strings.ts:291-296`), and a pinned end can never be re-grabbed (`ends[end] = null`). This is exactly the user's "pinned at a length I did not want".
- Re-pinch gaps that missed 600 ms:
  - `recordings/pinch-middle`: 660 ms;
  - `recordings/pinch-4fingers`: 670 ms;
  - `angles/laptop` at 81.6 s: 750 ms.
- Wrong-length pins on the stand-in method, counted by when the end **slipped** (see finding 6):

  | `regrabMs` | laptop | phone |
  |---|---|---|
  | 0 | 11 | 1 |
  | 400 | 9 | 2 |
  | 600 (shipped) | 9 | 2 |
  | 1000 | 6 | 2 |

  The grace as shipped saves only 2 of 11 on the laptop.

**Fix.**

- While the other end is held, keep a slipping end re-grabbable, with a cap of about 3 s.
- Start the pin countdown only when no end is held. Combined with finding 1, that countdown can be 0–400 ms (the user asked for about 400).
- Keep the slipping-end ring visible the whole time the end can be re-grabbed.

### 4. Guided play cannot yet measure the main complaint (important)

**Evidence.**

- A task succeeds when a string of the instrument is **created** (`guidedSession.ts:244-247`).
- The next task clears the board (`pinchTestUi.ts` `clearStrings`). A string still held is removed, never pinned.
- With finding 1's delay, a string pins before the next clear only if the player starts letting go within about 0.7 s of making it.
- `guidedSession.ts` and `guidedTests.ts` did not change in this round. The synthesis (#14) promised stretch-and-pin tasks with a target length; they were not built.
- The new per-string summary (`scripts/guided.script.ts:27-56`) has three problems:
  - **"Pinned under 80% of its longest stretch"** flags a deliberate shortening to tune the note. It misses the real fault: one end drops while the hands move apart, so the length never falls below its maximum.
  - **The slip, re-grab and end-pin counts** mix deliberate releases (every pinned string has two slips) with accidental ones.
  - **Per minute** divides by the whole file, intro included.

**Fix.** Before the user records:

- Add 3–4 tasks of the form "Make a string and pin it at about [note]": a length bar, success only on pin, one per view plus one while turning.
- Do not clear a live string at task start; wait until it pins or 2 s pass.
- Report these per string:
  - ends that slipped **while the other end was held**, and how many of them pinned rather than being re-grabbed. This is the one-sided pin count, the user's complaint.
  - the length change from the first slip to the pin;
  - the time from creation to pin;
  - strings cleared while still live;
  - the pinned note against the asked note.

### 5. The pin history window is too short: 1 pin in 10 falls back to the rewind (minor)

**Evidence.**

- `pinPoint` looks for the last closed frame only within `pinHistoryMs` = 600 ms (`strings.ts:221-227`). If there is none, it falls back to "250 ms before release".
- The last closed frame was older than 600 ms in 12 of 125 laptop pins and 9 of 82 phone pins. Its age was median 267 / 100 ms, p90 533 / 500 ms, max 833 ms.
- With 1200 ms, the fallback drops to 2 and 3 pins, and the pin error p90 improves: laptop 0.13 → 0.11, phone 0.09 → 0.07.
- With `holdMs` 250, more pins fall back and the p90 jumps to 0.40 / 0.24.

**Fix.** Set `pinHistoryMs` to 1200 (the history prune follows it).

### 6. The string measurements flatter the result (important for reading the numbers)

**Evidence.**

- **Wrong-length pins are counted at pin time inside the hold window** (`round3-measure.script.ts:209`). An end that slips near the window's end pins after it and is not counted.
  - Counted by when the end slipped, it is laptop 9 (4.3/min), not 7 (3.37/min); phone stays 2.
  - This bias grows with `regrabMs`, so it favours a longer grace.
- **The stand-in second hand never drops.** In real play both hands can drop, so expect roughly twice the one-hand rate. It also arms at once, so the arm window and the phantom guard are not tested.
- **The holds are still or turning, not stretching.** QA-2 found drops come from moving hands.
- **"Accidental releases" count any hand.** In picker mode another hand holding a pinch hides a drop.
- **Index-only holds are what picker play asks for:**
  - laptop: 5 drops in 65 s = 4.65/min;
  - phone: 1 in 65 s = 0.92/min.

  QA-2's target was under 2/min. Four of the laptop five are tracking: the tracked gap jumps to 0.5–0.9 hand sizes. One is a logic fault (finding 7).

**Fix.**

- Count wrong pins by slip time.
- Report index-only rates for picker mode.
- Rename the release-delay row and add "card → pinned".
- Treat the stand-in numbers as a lower bound until Guided play has stretch tasks (finding 4).

### 7. The fist rule ends a closed pinch and then blocks the re-pinch (minor)

**Evidence.**

- `angles/laptop` at 77.9 s: a back-on index pinch with an image gap of 0.10–0.11 hand sizes (clearly closed) reads as a fist. It is released after 150 ms (`pinch.ts:465`).
- No new pinch can start while the hand still reads as a fist (`calm` needs `!fist`, `pinch.ts:387`), although the fingers still touch.
- It is 1 of the 12 laptop drops.

**Fix.** A fist ends a pinch only when the gap is no longer closed (`!closedNow`), or after 400 ms or more.

### 8. The "letting go" ring flickers during steady holds (minor)

**Evidence.**

- The hold ring turns dashed whenever `slipping` is true (`main.ts:639-645`).
- For classifier pinches, `slipping` is simply "score low" (`pinch.ts:480-481`). That is common side-on, where the pinch is deliberately held through.
- In hold steps, the ring shows "letting go":
  - picker: laptop 14.7% of held time, phone 5.7%;
  - finger mode: 11%.
- The spells last a median of 120–170 ms (1–2 frames), so the ring blinks between solid and dashed. This teaches players to ignore it.
- The ring's own countdown is `holdMs` (150 ms), too short to see at 12 fps.

**Fix.**

- Show slipping only once it has lasted 150 ms or more.
- For classifier pinches, show it only while `releasing`.
- Let the string-end countdown (finding 3) carry the "grab it again" message.

### 9. Self-calibration is bounded, but its guard is weaker than claimed and it learns from the wrong hands (minor)

**Evidence.**

- **It cannot run away:** `on` is clamped to 0.85–1.15× (`selfCalibration.ts:68`).
- **The "half the open level" cap is close to empty:**
  - open frames are kept only when `d > distance.off` (0.45) (`selfCalibration.ts:51`), so `openK × open p10` is always above 0.225;
  - so the cap never pulls `on` below the shipped value, and above it only binds when open p10 < 0.52;
  - against the false-pinch loop, only the `hi` limit really guards.
- **It does change behaviour:**
  - it settles at the lower limit, 0.191, on 5 of the 8 recordings (touch medians 0.09–0.12);
  - so in practice it is "15% stricter", not "changes nothing";
  - no cost on these files: phone drops 7 with it off, 6 with it on; false pinches and recall unchanged.
- **It learns from every hand in view.** `openFrame` and `pinchEnded` run for every `HandPinch` (`pinch.ts:400`, `486`), including other people and small phantom copies. It is not reset on a player switch (`engine.ts` `resetAll` only clears hands).
- **The touch samples include the opening frames** (`pinch.ts:451`). For 300–500 ms pinches, half the frames can be over 0.45, which pushes the median up.

**Fix.**

- Feed it only the main player's hands, and never `smallCopy` hands.
- Reset it on a player switch.
- Push touch samples only while `closedNow`.
- Either drop the open cap or describe it truthfully in `config.ts:79-86` and `round1-results.md`.

### 10. Another person's bigger hands switch off the index start for the player (minor)

**Evidence.**

- `smallCopy` compares each hand with the largest hand of **anyone** in view (`pinch.ts:632-642`).
- A player standing behind someone closer to the camera (hand box under 0.5×) gets no distance start. The classifier is not allowed to start the index in picker mode (`pinch.ts:395`), so index pinches cannot start at all.
- The guard does matter: with `minSizeRatio` 0, phone false pinches go 1.15 → 2.30/min.

**Fix.** Compare within the same person, or within 2 palm lengths of the hand. When `smallCopy` blocks the distance rule, let the classifier start the index (with the depth check).

### 11. The same-label fix assumes the two hands belong to one player (minor)

**Evidence.** `sameLabelFix` flips the less sure of any two similar-sized tracked hands with the same label (`pinch.ts:665-681`). Two people each showing a right hand get one hand's palm and back read wrongly. That feeds the classifier's features and the label lock.

**Fix.** Apply it only when `People` puts both hands on the same person, or when the wrists are within arm's reach.

### 12. A distance pinch has no guaranteed safety release (minor)

**Evidence.**

- A distance pinch releases when:
  - the gap is at least 0.45 and the classifier is low, for 150 ms;
  - the gap is at least 0.45 for 1 s;
  - the hand makes a fist;
  - or p(none) is at least 0.8 for 4 s (`pinch.ts:456-460`).
- If `shut3d` stays true (the 3D gap has not grown 0.35 and p(none) < 0.5), or the thumb overlaps the index side-on (image gap < 0.45), and p(none) stays under 0.8, nothing ends it. The live string then stays live, and no new string can be made (`board.script.ts` S4).
- Classifier pinches do have a 4 s safety (`sure = lowScore`).
- Not seen on the recordings: the longest false hold was 1.47 s.

**Fix.** Also release a distance pinch after `maxLowMs` of "not closed and index score < off".

### 13. Re-grab has no size guard and prefers end A (minor)

**Evidence.**

- Any main-player hand that pinches within 1 palm length takes a slipping end (`strings.ts:270-275`), including a small phantom copy. `board.script.ts` S3: a third hand took end A.
- The loop checks end `a` before `b`. When both ends slip on a short string, the first hand to pinch can take the wrong end.

**Fix.**

- Apply `armMinPalmRatio` to re-grabs.
- Give each end to its own hand first, then to the nearest hand.

### 14. Coasting frames enter the pin history as "closed" (minor)

**Evidence.**

- While a hand coasts, its pinch state is frozen (`pinch.ts:304`), so `closed` keeps its last value.
- Meanwhile the end follows the predicted pinch point (`engine.ts:214`), and `strings.ts:251` records it.
- A hand that coasts and is then lost pins at a predicted point. After a fast move, that point can overshoot.

**Fix.** Record coasting frames with `closed: false`, or leave them out of the history.

### 15. Leaving the view with both hands throws the string away (note)

**Evidence.**

- Six of the 9 two-hand clips end with "both ends lost → cancelled" after a long stretch. In `recordings/stretch`, the string was stretched to 5.1 palm lengths for 2 s, then cancelled.
- `board.script.ts` S5: letting go and leaving within about 100 ms also cancels (`cancelAfterMs` 500 ms < `regrabMs` 600 ms).

**Fix.** Needs a human check. If players drop their hands as a way of finishing, pin at the last closed points instead of cancelling.

### 16. The settings chosen, checked by sweeps (note)

All numbers are stand-in method, picker mode.

**`release.holdMs` 150 is right.**

| `holdMs` | laptop drops | phone wrong pins | false-hold | release (half-open → end) | pin error p90 | phone false pinches |
|---|---|---|---|---|---|---|
| 150 (shipped) | 12 | 2 | — | — | — | 1.15/min |
| 250 | 11 | 1 | +1.4 points | +100 ms | 0.13 → 0.40 (finding 5) | — |
| 100 | — | — | — | — | — | 1.91/min |

At 250, laptop wrong pins stay at 7.

**`regrabMs`:**

- 400 and 600 catch exactly the same on the pinch tests (same wrong pins and re-grabs). 400 pins 150–230 ms sooner.
- The two-hand clips show re-pinch gaps of 267–534 ms at 7.6 fps, plus misses at 660–750 ms.
- With findings 1–3, use about 400 ms only for the final release, and "re-grabbable while the other end is held" for one-sided slips.

**`distance.gate`:**

- The gate is the **sum** of the four finger probabilities, where QA-2 proposed the largest one.
- Gate 0.6 removed one phone false onset (1.15 → 0.77/min) and changed nothing else. Gate 0.2 changed nothing.
- Worth retesting on Guided play.

**`release.check3d`:** off gives laptop false pinches 1.55 → 1.16/min, but drops 12 → 14 and recall 81 → 79%. Keep it on.

**Finger mode:** the switch rule caused 3 releases inside hold steps (2 laptop, 1 phone): wrong-finger handovers. Watch for these in finger-mode Guided play.

### 17. Gaps in test coverage (minor)

`pinch.test.ts` tests the gap rule only with the `score` detector.

Nothing covers these at all:
- the picker-mode distance start;
- the distance hold path (`byDistance`, `openLongMs`, `sureNone`, `shut3d` on a distance pinch);
- `PinchState.closed`;
- the switch rule;
- `smallCopy`;
- `maxLowMs`.

No fixture test pins picker-mode recall, false pinches or drops. A change to the default mode can regress silently.

Missing regression tests:
1. Picker mode on `pinch-test/laptop-2` and `phone-2` (held out): index recall per view, false pinches per minute, index drops per minute, with current values as limits.
2. `HandPinch` in picker mode: one open frame (gap 0.5) inside a hold does not release; 150 ms open does; a closed pinch read as a fist is not released (finding 7).
3. `StringBoard`:
   - both ends released, then a new pinch pins the old string and makes a new one (finding 2);
   - a one-sided slip re-grabbed after 900 ms while the other end is held (finding 3);
   - a last closed frame 800 ms old is still used (finding 5);
   - a small hand cannot re-grab (finding 13);
   - a coasting end does not pin at the predicted point (finding 14).
4. Engine level: a fixture clip (`recordings/pinch-4fingers`) asserting re-grab and pin events, so the pinch and string layers are tested together. Today the "brief false release" test feeds `StringBoard` hand-made states only.
5. Orientation:
   - lock combined with `sameLabelFix` over several frames (the label passed in alternates);
   - a real fast turn that skips side-on at 8 fps, and what the 700 ms hold costs the pinch.
6. Self-calibration through `PinchTracker`: non-main and `smallCopy` hands do not teach it; a player switch resets it.

### 18. The plan text disagrees with the code (minor)

- PLAN.md:150 says a fist ends a pinch after 200 ms. The code uses `holdMs`, 150 ms.
- PLAN.md:365 says "while pinching, a dashed ring spins around each pinch point". The code draws a solid ring while holding and a dashed ring while letting go.
- PLAN.md:210 says a slipping string end shows "a dashed, turning ring". The code shows a blinking solid arc (`render/strings.ts`).
- The user asked for "live length/note". Only the note is shown; there is no length or target.

**Fix.** Update the plan text. Add the target note when the stretch tasks of finding 4 exist.

### What works

- **Accessibility:**
  - nothing flashes full screen;
  - the slipping-end blink is 2.5 Hz on a 12 px ring, under the 3-per-second flash limit, and stops with reduced motion;
  - with reduced motion, the dash rotation and the pulse growth stop too;
  - ring colours use the plan's instrument colours, and picker mode previews the palette's instrument (`main.ts:619`);
  - the framing guide and the waiting hint are clear.
- **Pin error is fixed:** median 0.24–0.35 → 0.03–0.04 palm lengths.
- **No stuck pinches** on the recordings: the longest false hold in open, move, point or swipe steps was 1.47 s.

## What needs a human live check

1. **Letting go:** does the string feel slow to snap after letting go (about 2 s from the cue now, 1.2 s before)? Compare with the fix from finding 1.
2. **Quick new string:** let go, then quickly start a new string near the old one. Today it re-grabs the old one (finding 2).
3. **One hand slips:** while stretching, let one hand slip for about 0.7 s, then pinch again. Today that end is pinned for good (finding 3).
4. **The hold ring:** does it flicker between solid and dashed while holding side-on (finding 8)? Is the blinking string end noticed in time?
5. **Dropping both hands:** after stretching, drop both hands out of view. Should the string stay or go (finding 15)?
6. **Two people in view:** a player behind a closer person's hands (finding 10), and two people each with one right hand (finding 11).
7. **A tight back-on pinch with the other fingers curled** (finding 7).
8. **Guided play after finding 4's changes,** in picker mode first, then finger mode. It is the first real two-hand stretch data. Every string number above comes from one-hand recordings with a stand-in hand.
