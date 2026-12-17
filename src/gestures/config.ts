/** Gesture thresholds (PLAN.md, Gesture system). Starting values, to be tuned on recorded data. */
export const GESTURES = {
  pinch: {
    /** A finger joins the pinch below this thumb-tip distance, in metres (world landmarks). */
    onM: 0.02,
    /** … and leaves above this. */
    offM: 0.032,
    /** Extra slack for ring and pinky, which track less accurately. */
    weakFingerExtraM: 0.005,
    /** The pinch set must stay the same this long before it counts. */
    stableMs: 120,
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
  pluck: {
    /** Each string ignores new plucks this long after one. */
    lockoutMs: 50,
    /** Crossings slower than this (palm lengths per second, across the string) make no sound. */
    minSpeed: 1,
    /** Crossing speed that gives full strength. */
    fullSpeed: 10,
    /** Frames further apart than this are not joined into one fingertip path. */
    maxGapMs: 160,
  },
  player: {
    /** The main player is released after being out of view this long (strings are kept). */
    leaveMs: 3000,
    /** A take-over confirm with nobody answering switches by itself after this long. */
    confirmTimeoutMs: 8000,
  },
};
