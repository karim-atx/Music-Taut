/** Gesture thresholds (PLAN.md, Gesture system). Starting values, to be tuned on recorded data. */
export const GESTURES = {
  /**
   * Pinch detection (PLAN.md, Gesture system: Pinch detection). Every
   * distance is relative to the hand's own size, so nothing is in cm.
   * Starting values: Round 2 tunes them on the pinch-test recordings.
   */
  pinch: {
    /** A finger's score must reach this to start a pinch… */
    on: 0.55,
    /** … and the pinch is released when it falls below this. */
    off: 0.38,
    /** Ring and pinky track less accurately: both thresholds are this much lower for them. */
    weakFingerSlack: 0.05,
    /** The best finger must beat the next one by this much to start a pinch (no index/middle flicker). */
    margin: 0.12,
    /**
     * Per-frame detector: 'model' (the learned classifier, pinchModel.ts) or
     * 'score' (the hand-tuned score below). Both use the temporal rules.
     */
    detector: 'model' as 'model' | 'score',
    /**
     * Which landmarks the detectors read: 'contact' (lightly smoothed, no lag
     * at the moment of contact) or 'display' (the smoothed landmarks drawn on
     * screen). See TRACKING.oneEuroContact.
     */
    input: 'contact' as 'contact' | 'display',
    /**
     * Levels for the classifier's probabilities (the score's levels are `on`,
     * `off`, `margin`). The model is calibrated (temperature scaling), so 0.4
     * means about 40% likely. Round 3: tuned by `npm run train:pinch` on
     * cross-device folds only (never on the data reported as the test).
     */
    model: { on: 0.4, off: 0.2, margin: 0.1, weakFingerSlack: 0 },
    /** The chosen finger must stay the same for this many processed frames and this long, whichever is longer (tuned with `model`). */
    stableFrames: 2,
    stableMs: 100,
    /** No new pinch starts while the hand moves faster than this, hand sizes per second. */
    fastHandSizesPerS: 2.5,
    /** Fist: every fingertip closer to the wrist than this × its knuckle. */
    fistFold: 1.25,
    /** Legacy release (`release.mode` 'score'): a held pinch is released after its score stays below `off` this long. */
    releaseMs: 80,
    /**
     * Forgiving release (Round 3, docs/history/qa/round1-synthesis.md #1). In 'gap'
     * mode a held pinch ends only when the fingers are clearly open in the
     * picture *and* the classifier agrees, for `holdMs`; never from one frame,
     * a neighbouring finger taking the classifier's probability, a turn of the
     * hand or a brief tracking loss (coasting holds it). QA-2 measured the old
     * rule ('score': low for 80 ms, 2 frames at 12 fps) dropping held pinches
     * 8.5/min (laptop) and 3.4/min (phone) while the hand turned.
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
     * - `closedWithin`: a frame is "still closed" while its gap is within
     *   this of the pinch's smallest gap (strings pin at the last such frame).
     */
    release: { mode: 'gap' as 'gap' | 'score', check3d: true, openImage: 0.25, noneOpen: 0.5, switchMs: 200, holdMs: 150, openLongMs: 1000, maxLowMs: 4000, sureNone: 0.8, closedWithin: 0.08 },
    /**
     * Picker-mode start for the index (Round 3, synthesis #5; QA-2 F5): the
     * image thumb-tip–index-tip distance in hand sizes reaches `on`, while the
     * classifier sees some contact (its four finger probabilities add up to
     * `gate` or more), for `stableFrames` and `stableMs`. Cross-device on
     * the pinch tests it matched or beat the classifier for index pinches in
     * every view; both devices' tuning chose 0.225 / 0.45 independently.
     * Other fingers still start by the classifier. Off: the classifier only
     * (the advanced finger mode always uses the classifier).
     */
    distance: { enabled: true, on: 0.225, off: 0.45, gate: 0.4, minSizeRatio: 0.5 },
    /**
     * Guarded self-calibration of `distance.on` (synthesis conflict 1): learns
     * this player's touching distance (median over distance pinches held
     * `minHoldMs`+) and open distance (p10 of still, palm-on or back-on,
     * not pinching frames). Target min(touchK × touch, openK × open), kept
     * within `lo`–`hi` × the shipped `on`, and only after `minTouches`
     * pinches and `minOpen` open frames. `tightenOnly`: never above the
     * shipped value (set when easier starts raised false pinches).
     */
    selfCal: { enabled: true, tightenOnly: false, minTouches: 5, minOpen: 60, minHoldMs: 300, touchK: 1.6, openK: 0.5, lo: 0.85, hi: 1.15, maxOpenSpeed: 1 },
    /**
     * Hold through rotation: a pinch started palm-on or back-on stays held
     * when the hand turns side-on (where the fingers often hide the contact
     * from the tracker, so the score drops while the fingers still touch).
     * Side-on, it is released only when the fingers clearly open: the
     * thumb–finger gap (to the finger's end bone) has grown by `openImage`
     * in the image and `openWorld` in 3D since its smallest value in this
     * pinch (hand sizes), or the classifier is sure of "no pinch"
     * (`strongNone`, its calibrated probability; not used by the 'score'
     * detector) and the gap has grown half as much in either. As a
     * safety, a low score held this way still releases after `maxMs`.
     */
    rotationHold: { enabled: true, openImage: 0.35, openWorld: 0.35, strongNone: 0.95, maxMs: 4000 },
    /**
     * A pinch never starts on image overlap alone (Round 2b): the thumb tip must
     * also be near the finger in MediaPipe's 3D hand landmarks (distance to the
     * finger's last bone over the palm length, wrist to middle knuckle).
     * Measured at the start of real pinches (all pinch tests and Angles tests,
     * scripts/pinch-gap.script.ts): palm-on and back-on index ≤ 0.36, middle
     * and ring ≤ 0.56, pinky ≤ 0.48. Side-on, MediaPipe's depth is poor: index
     * ≤ 0.70, middle up to 0.95, ring up to 1.27 (there the index looks nearest
     * even during a real ring pinch, so "nearest finger in 3D" does not work
     * either). The pinky is usually right (0.30–0.51), and the false Oud with
     * the pinky towards the camera was 0.76: side-on the pinky gets the strict
     * limit and, with the ring, a higher score.
     */
    depth: {
      enabled: true,
      /** Palm-on and back-on. */
      max: { index: 0.45, middle: 0.6, ring: 0.6, pinky: 0.55 },
      /** Side-on. */
      sideMax: { index: 0.75, middle: 1.0, ring: 0.9, pinky: 0.6 },
      /** Side-on, added to the finger's `on` level. */
      sideOnBoost: { index: 0, middle: 0, ring: 0.05, pinky: 0.05 },
    },
    /**
     * Uncertain frames (pinch.ts): fingers hidden from the one camera, so the
     * reading is not trusted and the pinch and point state are held.
     * - `suspectBones`: a frame whose landmarks have this many finger bones
     *   (of 16) off the hand's own running lengths by more than `boneChange`
     *   (overall scale divided out), or knuckles out of order, is unsure
     *   ('landmarks'). Pinch tests: about 1.5% of the active hand's frames,
     *   mostly in turns, back-on pinches and flicks. The running lengths are
     *   learned over `warmupFrames` and restart after `resetAfter` unsure
     *   frames in a row (more frames than `holdMs` lasts even at 50 fps).
     * - `flatTop`/`flatGap`: side-on, a reading whose top two classes are
     *   within `flatGap` with the top under `flatTop` is unsure ('flat',
     *   reported for the dev view). With `flatHolds` it also delays the
     *   release of a held pinch; off, because on the pinch tests it gained no
     *   recall and made 2 of 4 laptop side-on releases 70–300 ms later (flat
     *   readings are 40–60% of side-on frames: too common to hold on).
     * - `holdMs`: the state is held for at most this long from the first
     *   unsure frame, then the usual rules apply. 300 ms: the median unsure
     *   spell in the pinch tests is 133 ms (phone) and 233 ms (laptop), 2–3
     *   frames at 12–14 fps, so 300 ms covers the typical spell with one
     *   frame to spare; the longest spells (600–900 ms, p90 ~600 ms) are
     *   real shape changes that should not be held. It only delays a release
     *   that the landmarks cannot show anyway.
     * - Uncertainty only delays the end of a pinch or a point; starting one
     *   follows the usual rules (blocking starts on unsure frames lost 4–11%
     *   of back-on recall on the phone).
     * - `edgeTips`/`edgeOutside`: a hand with this many of its five tips
     *   (thumb and fingertips), or this many of its 21 landmarks, outside the
     *   image is cut off ('edge'): MediaPipe guesses them. Its frames are not
     *   read; held pinch and pointing are kept for `edgeHoldMs`, then end, and
     *   nothing starts. Phone pinch test: the resting hand, mostly below the
     *   bottom edge for 50 s (fingertips out: 9–11 landmarks, 4–5 tips), read
     *   as a side-on hand and made the side-on hint show in a palm-on step. A
     *   hand with only its wrist and palm out (tips in view) is read as usual.
     *   `edgeHoldMs` (1 s) is longer than a hand may be fully out of view
     *   while stretching a string (0.5 s), so a hand half out is never
     *   treated worse than one that is gone.
     */
    uncertain: {
      // Hold through hidden fingers. Off in the tuned configuration (Round 2 ablation: no gain in recall; tracking/profiles.ts).
      enabled: false,
      // A hand cut off at the image edge is not read (edgeTips / edgeOutside, edgeHoldMs). Its own switch (profiles.ts `edgeCut`).
      edgeCut: true,
      suspectBones: 3,
      boneChange: 0.3,
      warmupFrames: 3,
      resetAfter: 15,
      flatTop: 0.5,
      flatGap: 0.15,
      flatHolds: false,
      holdMs: 300,
      edgeTips: 2,
      edgeOutside: 10,
      edgeHoldMs: 1000,
    },
    /**
     * Distance signals: 1 at or below `touch`, 0 at or above `apart`, in hand
     * sizes. World depth is learned and noisy (pinched fingers in the fixtures
     * read 0.4–0.9 hand sizes apart in world space but 0.1–0.26 in the image),
     * so the world range is looser than the image range.
     */
    worldTouch: 0.3,
    worldApart: 0.8,
    imageTouch: 0.15,
    imageApart: 0.6,
    /** Curl: bend of the finger's two end joints, degrees: 0 at `straight`, 1 at `bent`. */
    curlStraightDeg: 15,
    curlBentDeg: 70,
    /** Motion: how much the thumb–finger gap closed in the last `motionWindowMs`, in hand sizes, for a full signal. */
    motionWindowMs: 300,
    motionClose: 0.35,
    /** How long a closing movement keeps counting after it stops. */
    motionHoldMs: 450,
    /** Signal weights by orientation; blended by how much the palm or back faces the camera. */
    weights: {
      palm: { world: 0.25, image: 0.3, pad: 0.2, curl: 0.1, motion: 0.15 },
      side: { world: 0.12, image: 0.34, pad: 0.14, curl: 0.22, motion: 0.18 },
      back: { world: 0.08, image: 0.34, pad: 0.12, curl: 0.26, motion: 0.2 },
    },
    /** Orientation: |facing| at or above this is palm or back, below it side-on (with ±`facingBand` hysteresis). */
    facingPalm: 0.5,
    facingBand: 0.08,
    /**
     * Left/right lock and palm↔back jump guard (handPose.ts; Round 3, QA-1 F4). The jump guard is off since QA round
     * 2: orientation is used only by pinch detection, and with the guard on, finger-mode laptop palm-on recall fell
     * 86 → 78% and false pinches rose 0.78 → 1.16/min; in picker mode palm-on 93 → 87% (asked finger). It did raise
     * palm/back correctness on the laptop Angles test (60 → 72%), which changes nothing the player sees.
     */
    orientation: { enabled: true, lock: true, jumpGuard: false, blockStarts: false, sameLabel: true, lockFrames: 5, lockScore: 0.9, voteScore: 0.85, unlockMs: 1000, jumpSideMs: 400, jumpHoldMs: 700, sameLabelApart: 0.15 },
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
