/** Gesture thresholds (PLAN.md, Gesture system). Starting values, to be tuned on recorded data. */
export const GESTURES = {
  /**
   * Pinch detection (PLAN.md, Gesture system: Pinch detection). Every
   * distance is relative to the hand's own size, so nothing is in cm.
   */
  pinch: {
    /**
     * Levels for the classifier's probabilities: a finger's must reach `on` and beat the next finger by `margin` to
     * start a pinch; below `off` it reads low. The model is calibrated (temperature scaling), so 0.6 means about 60%
     * likely. Tuned by `npm run train:pinch` on cross-device folds only (never on the data reported as the test).
     */
    model: { on: 0.6, off: 0.2, margin: 0.2 },
    /** The chosen finger must stay the same for this many processed frames and this long, whichever is longer (tuned with `model`). */
    stableFrames: 2,
    stableMs: 100,
    /**
     * How long the evidence for a pinch must last, by the score: `sure` or more needs only `sureMs`, `model.on` needs
     * `stableMs`, and a faint one, down to `faint`, `faintMs`. A frame that says otherwise takes evidence away
     * (`drain` times as fast) instead of throwing all of it out, so one bad frame costs a moment, not the pinch.
     */
    evidence: { sure: 0.8, sureMs: 60, faint: 0.45, faintMs: 300, drain: 2, faintMargin: 0.2 },
    /**
     * A string takes both hands. While this player's other hand holds a pinch (or let go less than `withinMs` ago
     * without a string between them), this hand's own evidence may be weaker: levels × `ease`, and the finger the
     * other hand uses gets `sameFinger` more.
     */
    partner: { ease: 0.6, sameFinger: 0.1, depth: 1.25 },
    /** No new pinch starts while the hand moves faster than this, hand sizes per second. */
    fastHandSizesPerS: 2.5,
    /** Fist: every fingertip closer to the wrist than this × its knuckle. */
    fistFold: 1.25,
    /**
     * Forgiving release: a held pinch ends only when the fingers are clearly open in the
     * picture *and* the classifier agrees, for `holdMs`; never from one frame,
     * a neighbouring finger taking the classifier's probability, a turn of the
     * hand or a brief tracking loss (coasting holds it).
     * - Classifier pinch: score below `off`, and either the image gap to the
     *   finger's end bone grown by `openImage` hand sizes above its smallest
     *   value, or the classifier's "no pinch" at `noneOpen` or more (side-on,
     *   the gap often never grows in the picture; a neighbouring finger taking
     *   the probability leaves "no pinch" low, so it does not release).
     * - Distance pinch (`distance`): the thumb–index distance at or above
     *   `distance.off` while the classifier does not see an index pinch; or
     *   at or above it for `openLongMs` whatever the classifier says.
     * - Either: a fist; or, as a safety, the classifier sure of "no pinch"
     *   (classifier pinch: the finger's score low; distance pinch: p(none) ≥
     *   `sureNone`) for `maxLowMs`.
     * - Never while the 3D gap is still closed (grown by less than `openWorld`) and "no pinch" is under `noneOpen`:
     *   side-on, the thumb can hide the contact, and the picture shows a gap that is not there.
     * - `switchMs`: finger pairs only, another finger clearly pinched this long while the held one reads low takes over.
     * - Fingers wide apart (the gap grown by `wideImage` in the picture and `wideWorld` in 3D, "no pinch" at `wideNone`
     *   or more and the finger's score under `wideScore`) let go after `wideMs` once the gap has grown
     *   `wideSure` in the picture or been wide for `wideFrames` frames (two bad frames of a held pinch do neither): the classifier
     *   needs 200 to 400 ms to follow an opening hand all the way.
     * - `closedWithin`: a frame is "still closed" while its gap is within
     *   this of the pinch's smallest gap (strings pin at the last such frame).
     */
    release: { openImage: 0.25, openWorld: 0.35, noneOpen: 0.5, switchMs: 200, holdMs: 150, openLongMs: 1000, maxLowMs: 4000, sureNone: 0.8, closedWithin: 0.08, wideImage: 0.45, wideWorld: 0.35, wideScore: 0.6, wideNone: 0.4, wideMs: 50, wideFrames: 3, wideSure: 0.6 },
    /**
     * Picker-mode start for the index: the
     * image thumb-tip–index-tip distance in hand sizes reaches `on`, while the
     * classifier sees some contact (its four finger probabilities add up to
     * `gate` or more), for `stableFrames` and `stableMs`. Cross-device on
     * the pinch tests it matched or beat the classifier for index pinches in
     * every view; both devices' tuning chose 0.225 / 0.45 independently.
     * Other fingers, and finger pairs, start by the classifier only.
     */
    distance: { on: 0.225, off: 0.45, gate: 0.4, minSizeRatio: 0.5 },
    /**
     * Guarded self-calibration of `distance.on`: learns
     * this player's touching distance (median over distance pinches held
     * `minHoldMs`+) and open distance (p10 of still, palm-on or back-on,
     * not pinching frames). Target min(touchK × touch, openK × open), kept
     * within `lo`–`hi` × the shipped `on`, and only after `minTouches`
     * pinches and `minOpen` open frames.
     */
    selfCal: { minTouches: 5, minOpen: 60, minHoldMs: 300, touchK: 1.6, openK: 0.5, lo: 0.85, hi: 1.15, maxOpenSpeed: 1 },
    /**
     * A pinch never starts on image overlap alone: the thumb tip must
     * also be near the finger in MediaPipe's 3D hand landmarks (distance to the
     * finger's last bone over the palm length, wrist to middle knuckle).
     * Measured at the start of real pinches (all pinch tests and Angles tests): palm-on and back-on index ≤ 0.36, middle
     * and ring ≤ 0.56, pinky ≤ 0.48. Side-on, MediaPipe's depth is poor: index
     * ≤ 0.70, middle up to 0.95, ring up to 1.27 (there the index looks nearest
     * even during a real ring pinch, so "nearest finger in 3D" does not work
     * either). The pinky is usually right (0.30–0.51), and the false Oud with
     * the pinky towards the camera was 0.76: side-on the pinky gets the strict
     * limit and, with the ring, a higher score. The index was 0.75 until the net (pinchModel.ts): with it, 0.6 keeps
     * nearly all real ones and stops an open side-on hand whose thumb lies over the index (0.61–0.69).
     */
    depth: {
      /** Palm-on and back-on. */
      max: { index: 0.45, middle: 0.6, ring: 0.6, pinky: 0.55 },
      /** Side-on. */
      sideMax: { index: 0.6, middle: 1.0, ring: 0.9, pinky: 0.6 },
      /** Side-on, past that limit: a score of `sideSure` that lasts `sideSureMs` starts the pinch all the same. */
      sideSure: 0.5,
      sideSureMs: 800,
      /** Side-on, added to the finger's `on` level. */
      sideOnBoost: { index: 0, middle: 0, ring: 0.05, pinky: 0.05 },
    },
    /**
     * A hand with `tips` or more of its five tips (thumb and fingertips), or `outside` or more of its 21 landmarks,
     * outside the image is cut off: MediaPipe guesses them. Its frames are not read; a held pinch and pointing are
     * kept for `holdMs`, then end, and nothing starts. (A hand resting mostly below the bottom edge read as a side-on
     * hand.) `holdMs` is longer than a hand may be fully out of view while stretching a string (0.5 s), so a hand half
     * out is never treated worse than one that is gone.
     */
    cutOff: { tips: 2, outside: 10, holdMs: 1000 },
    /** Orientation: |facing| at or above this is palm or back, below it side-on (with ±`facingBand` hysteresis). */
    facingPalm: 0.5,
    facingBand: 0.08,
    /**
     * Left/right (handPose.ts, and PinchTracker for two hands with the same label). A guard against palm↔back jumps was
     * tried too: it read more faces right and cost pinches (docs/history/README.md).
     */
    orientation: { lockFrames: 5, lockScore: 0.9, voteScore: 0.85, unlockMs: 1000, sameLabelApart: 0.15 },
    /** Frames in the running medians of hand size. */
    sizeWindow: 15,
    /** In-play ring: shown from this score up, filling towards `on`. */
    ringFrom: 0.3,
  },
  string: {
    /**
     * Both hands must hold a pinch, the first started at most this long before
     * the second, to make a string. Round 3: 300 → 1500 ms (QA-2 F4: 12 of 30
     * two-hand pinch pairs in the clips started more than 300 ms apart; the
     * only stretch clip made no string).
     */
    armWindowMs: 1500,
    /**
     * Phantom guard (QA-2 F4): a string is made only between hands of a
     * similar size (the smaller palm at least this share of the larger; the
     * phone's phantom copies were 0.17–0.22) …
     */
    armMinPalmRatio: 0.5,
    /**
     * … whose pinch points are at least this many palm lengths apart: only a
     * copy drawn on top of the hand is refused. Players often start a string
     * with both pinches close together (0.5 palm and less) and pull apart.
     */
    armMinApartPalms: 0.15,
    /**
     * Slip and re-grab (synthesis #3, reworked after QA round 2, gestures
     * F1–F3). An end whose pinch ends, or whose hand is lost, slips instead of
     * pinning at once. A pinch by the same hand (within `regrabSamePalms`), or
     * by another hand of the player within `regrabPalms` of the end, continues
     * the same string.
     * - While the other end is still held, the slipping end waits up to
     *   `slipHeldMs` (the string can't pin before the other hand lets go
     *   anyway, so waiting costs nothing; re-pinches came 270–750 ms later).
     * - Once no end is held: the ends pin `finalReleaseMs` after the last hand
     *   let go by opening (the player is done: the twang comes quickly, and a
     *   new pinch makes a new string), or `regrabMs` after the last hand was
     *   lost (the user's "about 400 ms").
     */
    slipHeldMs: 3000,
    finalReleaseMs: 200,
    regrabMs: 400,
    regrabSamePalms: 1.5,
    regrabPalms: 1,
    /**
     * Pin position (synthesis #2, QA-2 F2): an end pins at the last frame of
     * the pinch whose gap was still closed (PinchState.closed), within the
     * last `pinHistoryMs`; if none, where it was `pinRewindMs` before the
     * release. Measured error at deliberate releases: 0.27–0.34 palm lengths
     * at the last held frame, 0.03–0.04 at the last closed frame. QA round 2:
     * 600 ms fell back to the rewind on 1 pin in 10; 1200 ms on 1 in 40.
     */
    pinHistoryMs: 1200,
    pinRewindMs: 250,
    /**
     * Both hands out of view mid-stretch: the string pins at its last steady length (each end where its fingers were
     * last closed) after this long, unless a hand comes back first. Before, it was cancelled; on slow devices hands
     * that left the frame lost the string. (One lost hand: its end slips and pins after `regrabMs`.)
     */
    bothGoneMs: 500,
    /** …but only a string the player meant: held at least this long and pulled at least this many palm lengths apart.
     * Otherwise (a brush of two pinches while walking off) it is dropped. */
    bothGoneMinHeldMs: 300,
    bothGoneMinPalms: 1,
    /** Up to this many strings; a 7th removes the oldest with a fade. */
    maxStrings: 6,
    /** Fade-out time of a removed string. */
    removeFadeMs: 450,
    /** New plucks are ignored this long after a string is pinned (the releasing fingers are next to it). */
    settleMs: 250,
  },
  /** The point pose (point.ts): index straight, the others curled or relaxed, thumb off the index. */
  point: {
    /** Limits to start pointing. */
    // Round 2 recordings: a natural point curls the other three fingers 175–205° in total; a middle pinch bends
    // them 65–72° (at most ~107°). The thumb rests 0.09–0.2 hand sizes from a curled fingertip when pointing;
    // closer than 0.05–0.06 it is touching that fingertip, and the pinch wins.
    enter: { indexBendDeg: 50, knuckleDeg: 45, othersMeanDeg: 140, othersMinDeg: 110, othersMoreDeg: 80, thumbGap: 0.3, tipGap: 0.06 },
    /** Looser limits to keep pointing (and, while not pointing yet, to hold off new pinches). */
    stay: { indexBendDeg: 60, knuckleDeg: 55, othersMeanDeg: 125, othersMinDeg: 95, othersMoreDeg: 65, thumbGap: 0.22, tipGap: 0.05 },
    /** The shape must hold this long to start pointing, ms. */
    enterMs: 60,
    /** And fail this long to stop, ms. */
    exitMs: 150,
  },
  pluck: {
    /** Each string ignores new plucks this long after one. */
    lockoutMs: 50,
    /** Crossings slower than this (palm lengths per second, across the string) make no sound. */
    minSpeed: 1,
    /** The pointing index fingertip (the pick) needs only this speed: the most sensitive. */
    pointerMinSpeed: 0.5,
    /** Crossing speed that gives full strength. */
    fullSpeed: 10,
    /** Points of one hand crossing the same string within this long are one pluck (a strum), ms. */
    strumMs: 50,
    /** …and within this long when the whole hand carries them over: one swipe is one note, ms. */
    sweepMs: 250,
    /** The hand carries a point when its own speed across the string is at least this share of the point's. */
    carried: 0.6,
    /** …unless the swipe began with a note softer than `soft` (0..1) and this one is `louder` more. */
    soft: 0.25,
    louder: 0.35,
    /** A crossing back over a string within this long of a crossing on a predicted (coasting) path is the prediction being corrected: silent, ms. */
    correctionMs: 300,
    /** Frames further apart than this are not joined into one path (coasting frames keep paths joined), ms. */
    maxGapMs: 300,
  },
  bow: {
    /** The fingertip at most this far from the string to start, palm lengths … */
    startPalms: 0.15,
    /** … moving one way along it for this long, ms … */
    startMs: 400,
    /** … this far, palm lengths … */
    startTravel: 1.2,
    /** … and never slower than this, palm lengths per second. */
    startSpeed: 2,
    /** Once bowing, it may stray this far, palm lengths. */
    keepPalms: 0.4,
    /** Slower than this (palm lengths per second) for `restMs`, the bow stops. */
    restSpeed: 0.5,
    restMs: 200,
    /** Longest gap in tracking a bow survives, ms. */
    lostMs: 150,
    /** Smoothing of the speed, ms. */
    smoothMs: 80,
    /** Speed along the string that gives full strength, palm lengths per second. */
    fullSpeed: 7,
    /** A crossing at least this fast is a flick, not the fingertip wobbling, palm lengths per second. */
    flickSpeed: 2,
  },
  player: {
    /** The main player is released after being out of view this long (strings are kept). */
    leaveMs: 3000,
    /** A take-over confirm with nobody answering switches by itself after this long. */
    confirmTimeoutMs: 8000,
  },
};
