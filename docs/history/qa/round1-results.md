# QA round 1: results (before → after)

> **Updated by QA round 2** ([round2-results.md](round2-results.md)): the string rules, the jump guard and the measurement method changed after this page was written. The tables here are the round 1 state; the current numbers are in round 2's results. Corrections are marked "QA round 2".

"Before" is commit `bef5a0e` (Round 2b, what the user tested live). "After" is this branch with the changes in [round1-synthesis.md](round1-synthesis.md).

Both were measured by the same script on the same recordings:
- `scripts/qa/round3-measure.script.ts` (`PINCH_MODE=picker|fingers`);
- recordings: `pinch-test/{laptop,laptop-2,phone,phone-2}`, plus `angles/*` and `quality/*-480-gpu` for strings.

The recordings are one-hand pinch tests. The string numbers therefore drive the real StringBoard with the recorded hand plus a stand-in second hand that pinches with it (method in the script header).

These are offline numbers. Live feel, close range, Firefox/Safari on real devices and the phone's heat still need a human check (see the PR's "How to test by hand").

## Strings (the user's top complaint)

Picker mode (the default):

| | laptop before | laptop after | phone before | phone after |
|---|---|---|---|---|
| accidental releases / min of holding | 10.61 | **5.78** | 6.47 | **2.99** |
| wrong-length pins / min of holding | 9.02 | **3.37** | 4.98 | **1.00** |
| pin error at a deliberate release, median (p90), palm lengths | 0.24 (0.45) | **0.04 (0.13)** | 0.35 (0.57) | **0.03 (0.09)** |
| re-grabs (an end slipped and was taken back) | 0 | 6 | 0 | 2 |
| Release card → pinch end, median (QA round 2: this was labelled "→ end pinned"; the end pinned later still) | 1176 ms | 1558 ms | 1336 ms | 1535 ms |
| false-hold share of open/move/point steps | 10.4% | 13.6% | 10.0% | 13.0% |

Finger mode (Advanced):

| | laptop before | laptop after | phone before | phone after |
|---|---|---|---|---|
| accidental releases / min | 8.53 | **5.14** | 3.45 | **1.72** |
| wrong-length pins / min | 6.82 | **3.43** | 4.02 | **1.15** |
| pin error median (p90) | 0.24 (0.45) | **0.04 (0.19)** | 0.35 (0.57) | **0.03 (0.09)** |

Reading the table:

- **Pin error** is how far the pinned end lands from where the hand was when it was asked to let go. It drops from about a quarter of a palm to under a twentieth. The end now pins at the last frame the fingers were closed, not at the first frame they opened.
- **Release delay** rose by about 200–400 ms. Most of that is the 600 ms re-grab grace: an end that lets go slips for 600 ms before it pins, so a quick re-pinch can take it back.
  - The pinned *length* is taken from before the release, so the delay does not change where the string ends.
  - The sustained-opening rule (150 ms) is in this figure too, and so is the player's reaction to the card.
- **False-hold** rose about 3 points. This is the cost of holding through brief openings: a pinch now lets go only after the fingers have clearly opened for 150 ms, so it stays held a little longer into the next step.
  - It is not a false *start*: false pinches per minute are in the next section.
- **Accidental releases that remain** are mostly side-on turns in which the tracked thumb is visibly away from the finger for over a second, which no detector can see (QA-2 F5).
  - With the re-grab grace, most of them no longer pin the string: wrong-length pins fell more than releases did.

## Touch

Recall = the share of pinch-and-hold time the pinch is held. In picker mode the table shows "asked finger / any pinch", since any pinch works there.

| view | laptop before | laptop after | phone before | phone after |
|---|---|---|---|---|
| palm-on | 87 / 87% | **93 / 100%** | 81 / 92% | 81 / 93% |
| side-on | 21 / 21% | 17 / **55%** | 20 / 22% | 18 / **50%** |
| back-on | 96 / 96% | 96 / 96% | 92 / 92% | 93 / 93% |
| wrong finger (palm / side / back) | 0 / 0 / 0% | 7 / 38 / 0% | 11 / 3 / 0% | 12 / 32 / 0% |
| false pinches / min (open, move, point, flick, swipe) | 1.16 | 1.55 | 1.15 | 1.15 |

- **Picker mode:** any pinch counts, so "wrong finger" side-on doesn't matter there. A middle finger read as a ring finger still makes the chosen instrument.
  - Side-on, "any pinch" recall more than doubled. This comes from holding through hidden contact and from handing over to the neighbouring finger when the classifier moves.
- **Laptop false pinches 1.16 → 1.55/min:** one more onset in about 2.6 minutes of open-hand steps.
  - The self-calibration is not the cause: switching it off or setting it to tighten-only gives the same 1.55.
  - The cause is the distance start rule, which is what lifts palm-on recall to 100%.
- **Finger mode** (`PINCH_MODE=fingers`): laptop palm 85%, side 23%, back 96%, false 1.16/min; phone 81 / 21 / 93%, 1.15/min. These are the same as before, within one step.
- **Delay from contact to detection, by view (palm / side / back):**
  - laptop: before 101 / 234 / 69 ms, after 133 / 167 / 134 ms;
  - phone: before 67 / 133 / 67 ms, after 100 / 200 / 133 ms.
  - **This is a change in the yardstick, not slower detection.** The script finds the moment of contact on the *display* hand. Its filter is now 20–25 ms quicker (beta 5 → 20), so contact is found earlier.
  - Measured again with the old display filter (`TRACK='{"oneEuro":{"image":{"beta":5}}}'`), the delays are exactly the before values: 101 / 234 / 69 ms laptop, 67 / 133 / 67 ms phone.
  - The detectors read the separately filtered contact points (`oneEuroContact`), which did not change.

### Self-calibration

QA-2's guarded version is implemented and on (`GESTURES.pinch.selfCal`). It only moves the index distance start, within 0.85–1.15× the shipped level, and never above half the player's resting open distance.

On these recordings it changes nothing measurable (QA round 2 correction: it does change behaviour, settling at its lower limit, 15% stricter, on 5 of the 8 recordings, at no measured cost; and it now learns only from the main player's hands):
- false pinches with it on, off, or tighten-only: 1.55 / 1.55 / 1.55 per minute (laptop) and 1.15 / 1.15 / 1.15 (phone);
- recall and string numbers are within one event.

It is kept because it can only help a player whose touches read wider than ours. The `hi` limit and the open-level cap stop the false-pinch loop QA-2 found.

## Orientation (palm vs back, flipped skeletons)

Share of palm/back steps where the main hand is read as the right face (after 600 ms; side readings excluded). Script: `scripts/qa/round3-orient.script.ts`.

| recording | guards off | lock only | jump guard only | all on (shipped) |
|---|---|---|---|---|
| pinch-test/laptop | 97.7% | 97.7% | 96.8% | 96.8% |
| pinch-test/laptop-2 | 57.7% | 60.0% | 59.3% | 59.7% |
| angles/laptop | 60.2% | 69.6% | 75.1% | **72.1%** |
| pinch-test/phone | 93.8% | 93.6% | 93.4% | 93.4% |
| pinch-test/phone-2 | 97.1% | 96.4% | 95.9% | 95.9% |
| angles/phone | 78.4% | 78.4% | 78.7% | 78.7% |

- The guards help most where the user saw the problem: the angles recording, with turns at every angle, goes from 60% to 72%. Elsewhere they cost under 1.2 points.
- laptop-2 stays near 58–60%. Its flipped-skeleton runs last for seconds, beyond what a time guard can hold. The fix is the deferred pose-based check.
- **Trade-off:**
  - In finger mode the jump guard raises laptop false pinches from 0.78 to 1.16/min (one more onset).
  - It changes nothing in picker mode, the default.
  - It is kept on for the orientation gain.
  - **QA round 2: the jump guard is now off.** Measured again it cost finger-mode laptop palm-on recall 86 → 78% and picker palm-on 93 → 87%, more than its orientation gain is worth.
- Same-label fix: when both of one player's hands carry the same confident label, the less sure one is read as the other hand (QA round 2: now by position, and only for one player). It doesn't change these single-hand numbers; it matters for two-hand play.

## Responsiveness and end-to-end latency

| | before (`new`) | after (`new`) | baseline |
|---|---|---|---|
| display filter | 1.5 Hz / beta 5 | 1.5 Hz / beta 20 | 2.5 Hz / beta 20 (light) |
| display lag in moving play (QA-1 sweep) | laptop 45 ms, phone 40 ms | **laptop 25 ms, phone 20 ms** | about 20 ms |
| still-hand jitter (display audit, laptop / phone) | 5.2 | 5.3 | — |
| display wobble (laptop / phone; lower is steadier) | — | 1277 / 1155 | 1567 / 3954 |
| QA-1's end-to-end estimate (capture → string drawn) | ≈ 200 ms | ≈ 175–180 ms | ≈ 175 ms |

The end-to-end figure is an estimate, not a measurement:
- QA-1 measured about 200 ms for `new` against about 175 ms for baseline. The filter accounted for 20–25 ms of that, and is now matched.
- The pose model now runs only after a hand result arrives. (QA round 2: this does **not** mean it never delays a hand detection: a camera frame that arrives while pose runs waits for it.) On the phone it also runs every 2 s while searching, instead of 4 times a second.
- The live loop line in the dev readout now shows `e2e decide/drawn`: camera frame capture → decision, and → drawn, from the camera's own capture time where the browser gives it. **A human must read it live**, on both devices, with `?config=new` and `?config=baseline`.

## Phantom hands, false strings

- New strings need both pinches within 1.5 s (was 300 ms), from hands at least 0.5× each other's size.
- A much smaller copy of a hand (under 0.5× the largest) can't start a distance pinch.
- Phone picker false pinches went 2.3 → 1.15/min during development once small copies were excluded.
- Plausibility is on in `new`.
- The browser test "the fake camera shows no hands" still passes in Chromium and Firefox.
