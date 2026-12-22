# QA round 2: what was fixed, the numbers, what is deferred

Two fresh reviewers checked the QA round 1 changes separately:
- [round2-vision-devices.md](round2-vision-devices.md) (vision and devices, findings V1–V12);
- [round2-gestures-experience.md](round2-gestures-experience.md) (gestures and experience, findings G1–G18).

"Before" is commit `bef5a0e` (Round 2b, what the user tested live). "After" is this branch. Both were measured with the same script, `scripts/qa/round3-measure.script.ts`, on `pinch-test/{laptop,laptop-2,phone,phone-2}`, plus `angles/*` and `quality/*-480-gpu` for strings. All numbers are offline; live feel needs a human (see the PR's "How to test by hand").

## The numbers

### Picker mode (the default)

| | laptop before | laptop after | phone before | phone after |
|---|---|---|---|---|
| accidental releases / min of holding | 10.61 | **5.38** | 6.47 | **2.99** |
| wrong-length pins / min of holding (see the method below) | 9.02 | **1.47** | 4.98 | **0.50** |
| pin error at a deliberate release, palm lengths, median (p90) | 0.24 | **0.04 (0.13)** | 0.35 | **0.03 (0.12)** |
| Release card → pinch end, median | 1176 ms | 1558 ms | 1336 ms | 1535 ms |
| Release card → end pinned, median | 1147 ms | 1886 ms | 1220 ms | 1531 ms |
| index-only releases / min | 7.84 | 4.66 | 6.03 | 0.92 |
| false pinches / min | 1.16 | 1.55 | 1.15 | 1.15 |
| any-pinch recall palm / side / back | 87 / 21 / 96% | **100 / 52 / 96%** | — | **93 / 50 / 93%** |
| false-hold share of time | 10.36% | 13.58% | 10.02% | 13.34% |

### Finger-pair mode (Advanced)

| | laptop before | laptop after | phone before | phone after |
|---|---|---|---|---|
| false pinches / min | 1.16 | **0.78** | 1.15 | **0.77** |
| accidental releases / min | 8.53 | **5.14** | 3.45 | **1.72** |
| wrong-length pins / min | 6.82 | **1.14** | 4.02 | **0** |
| recall palm / side / back | — | 86 / 23 / 96% | — | — |

### How the string numbers are counted (G6)

The review found that the round 1 numbers flattered the result. Now:
- **A wrong-length pin** is counted when an end slipped while the hand was still meant to hold it, and the string then pinned. It is counted at the slip, from the `end` events, not by polling.
- **The stand-in second hand** lets go when the recorded hand deliberately lets go, and once the real end has pinned. Before, it held on, so "card → pinned" read about 4 s.
- **"Card → pinch end" and "card → pinned"** are reported separately. Round 1 labelled the first one as the second.

The "before" code has no slip events, so its wrong-length pins are counted by the round 1 method: a pin more than 0.15 palm lengths away from where the fingers were.

### Pinning takes longer (G1), on purpose

From the Release card, the end pins about 300–700 ms later than before. The slip time is now chosen by the situation:
- **While the other hand still holds:** up to 3 s. The string can't pin before the other hand lets go anyway, so the wait costs nothing.
- **After the last hand opens:** 200 ms. The twang comes quickly, and a new pinch makes a new string (G2).
- **After the last hand is lost:** 400 ms.

Most of what is left is the 150 ms sustained-opening rule, plus the time the fingers take to open on the recordings.

### Orientation

Share of palm/back steps read as the right face, with the shipped setting (left/right lock and same-label fix, jump guard off). From `scripts/qa/round3-orient.txt`.

| recording | guards off | **shipped** | all on (jump guard too) |
|---|---|---|---|
| pinch-test/laptop | 97.7% | **97.7%** | 97.7% |
| pinch-test/laptop-2 | 57.7% | **60.0%** | 60.4% |
| angles/laptop | 61.3% | **70.2%** | 76.7% |
| pinch-test/phone | 93.8% | **93.8%** | 94.0% |
| pinch-test/phone-2 | 97.1% | **96.4%** | 96.4% |
| angles/phone | 78.7% | **78.7%** | 78.7% |

The jump guard would add 6.5 points on the angles recording. It is **off** because it cost pinch recall:
- finger-pair mode laptop palm-on 86 → 78%;
- picker palm-on 93 → 87%;
- finger-pair false pinches 0.78 → 1.16/min.

## What was fixed

### Gestures and experience

- **G1 / G2 / G3, slip rules:**
  - an end slips for up to 3 s while the other is held;
  - 200 ms after a final opening, so a quick new pinch makes a new string, not a re-grab;
  - 400 ms after a lost hand;
  - no pin when both hands are gone (the cancel applies).
  - Unit tests cover each one (`strings.test.ts`).
- **G4, Guided play:** three stretch-and-pin tasks, one per view: "Pin a Harp string at G3". Success needs a pin within 2 semitones.
  - Each recording saves the target and the pinned notes.
  - At a new task only pinned strings are cleared, so a live string isn't thrown away.
  - The report counts, per recording, one-sided slips, how many of them were re-grabbed or pinned anyway, the length change, the time from creation to pin, and the stretch-and-pin results.
- **G5:** the pin history is 1.2 s (was 600 ms).
- **G6:** the measurements, as above.
- **G7:** a fist whose thumb and finger still touch in 3D is not a release.
- **G8, the "letting go" ring:** it shows only a real opening (the release rule's own opening test, or a weak distance pinch that stays weak for 150 ms), not every frame with a low score.
- **G9, self-calibration:**
  - it learns only from the main player's hands, never from small copies, and is reset on a player switch;
  - its touch samples are only the closed frames, not the opening ones.
- **G10:** the classifier may start the index on a smaller hand. Only the distance rule is limited to full-size hands.
- **G11:** the same-label fix acts only when one person is in view.
- **G12:** a distance pinch has a safety release: "no pinch" at 0.8 or more, or a low index score while the fingers are not closed, for 4 s.
- **G13:** re-grab needs a hand at least half the size; the end's own hand is preferred, then the nearest.
- **G14:** coasting frames enter the pin history as not closed.
- **G17:** picker-mode tests (`pickerMode.test.ts`):
  - one open frame does not release;
  - a sustained opening releases within `holdMs` + 200 ms;
  - an open hand never pinches;
  - recall and false-pinch limits on laptop-2 and phone-2.
- **G18:** PLAN.md text now matches the code: fist 150 ms, the slipping display, the slip rules.

### Vision and devices

- **V1:** the low tier no longer changes the camera resolution. Phones start in medium; only phones with 3 GB of memory or less, the CPU delegate and software graphics start in low.
- **V2, per hand count:** the tier controller compares the worker time with a reference for each hand count (0, 1, 2), so a second hand is not read as heat.
  - It settles on the first 20 results with a hand in view; that is also the ceiling it may later climb back to.
  - Replaying the recordings: laptops settle once; phones step down on real heat (19 → 29–75 ms after 17–35 s).
- **V3:** `?detectfps=N` caps hand detection per second, for a live A/B of heat against responsiveness. It is not the default.
- **V4:** "Move back" at the image edge needs the hand's larger side over 35% of the short side. On phone-2 it showed 30% of the time; now under 2% (unit test).
- **V6:**
  - capture times over 500 ms old are ignored;
  - to compare `new` and `baseline`, fix the tier: `?tier=medium`;
  - Firefox gives no capture time (the readout marks the figure with `~`).
- **V8:** while a palm↔back jump is pending (guard on), the hand reads side-on, never the wrong face.
- **V9:** the same-label fix works by position, not score; it does nothing when the hands are under 0.15 of the image apart, or when two people are in view.
- **V10:** the left/right lock resets after the hand was coasting.
- **V11:** the camera `<video>` is hidden visually instead of with `display:none` (Safari risk).
- **V12:**
  - Android tablets count as mobile;
  - Firefox reads the WebGL renderer without the deprecated extension;
  - the iPhone silent-switch fix (`audioSession`) was already in `audio/engine.ts`.
- **Layout:** "Looking for your hands" now stays below the hints. The phone-portrait layout test shows all three hints at once (slow camera, toast, distance) and passes in Chromium and Firefox.

## Deferred, with reasons

- **V3, capped detection by default:** needs the live heat and responsiveness A/B with `?detectfps=20`.
- **V5, close range is messaged, not improved:** the hand tracker loses hands over about half the frame. Pose seeds or lowered thresholds need an A/B on new close-range recordings.
- **V7, pose can delay one hand frame:** documented. Skipping a frame while pose runs would need a live latency check.
- **V8, flipped skeletons are still drawn as MediaPipe gives them:** only the labels are guarded. The pose-based palm/back check is the real fix, and laptop-2's long flipped runs (60%) need it.
- **V11, rVFC watchdog:** only if Safari still shows no frames after the `<video>` change (human check on an iPhone).
- **G15, both hands leaving cancels the string:** kept for now; it needs a human opinion.
- **Index-only releases on the laptop (4.66/min):** above the target. Most are tracking losses during turns, not the release rule.
- **Live length bar:** only the live note is shown on the string.
- **Undo button**, **touch mode** (Phase 1b), **switching the number of hands / the lite model:** later phases.
- **WebKit live path:** WebKit tests run in CI (`continue-on-error`); the camera on Safari needs a human.

## Needs a human

- Is `new` as responsive as baseline? Read `e2e decide/drawn` on the dev loop line with `?config=new&tier=medium` and with `?config=baseline&tier=medium`, on the laptop and the phone.
- Strings:
  - does letting go of one hand ever pin the string at a length you didn't want?
  - does a quick new string after a twang start fresh?
- Phone heat over 5 minutes: does the tier on the loop line step down, and does play stay smooth? Then the same with `?detectfps=20`.
- iPhone Safari: the camera starts and hands are found (the `<video>` change).
