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
