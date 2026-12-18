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
    /** A held pinch is released after its score stays below `off` this long. */
    releaseMs: 80,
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
    /** Frames in the running medians of hand size. */
    sizeWindow: 15,
    /** In-play ring: shown from this score up, filling towards `on`. */
    ringFrom: 0.3,
  },
  string: {
    /** Both hands must start their pinches within this time to make a string. */
    armWindowMs: 300,
    /** A stretching string is cancelled if a holding hand is out of view this long. */
    cancelAfterMs: 500,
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
  player: {
    /** The main player is released after being out of view this long (strings are kept). */
    leaveMs: 3000,
    /** A take-over confirm with nobody answering switches by itself after this long. */
    confirmTimeoutMs: 8000,
  },
};
