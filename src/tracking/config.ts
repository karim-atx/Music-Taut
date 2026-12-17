/**
 * Tracking settings in one place: smoothing, bad-frame rejection, coasting
 * and MediaPipe confidence. Pure data.
 *
 * `TRACKING` is a live object: the ?dev=1 panel's sliders change the One Euro
 * values while the app runs, so they can be tuned by hand.
 */

export interface OneEuroParams {
  /** Cutoff frequency for a still hand, in Hz. Lower = steadier, but more lag. */
  minCutoff: number;
  /** How fast the cutoff rises with speed. Higher = less lag on fast moves. */
  beta: number;
  /** Cutoff for the speed estimate, in Hz. */
  dCutoff: number;
}

export const TRACKING = {
  /**
   * One Euro filter (Casiez et al.). Times are in seconds, so it behaves the
   * same at 8 fps and 30 fps.
   * - image: landmarks in normalised image units (0..1 of the frame).
   * - world: landmarks in metres, relative to the hand's centre.
   */
  oneEuro: {
    image: { minCutoff: 0.5, beta: 12, dCutoff: 1 } as OneEuroParams,
    world: { minCutoff: 0.5, beta: 12, dCutoff: 1 } as OneEuroParams,
  },

  /**
   * Most hands the tracker looks for: up to 3 people. Add ?hands=2 to the URL
   * to compare the cost (see the readout's detect time).
   */
  maxHands: 6,

  /** Pose results per second while more than 2 hands are in view (to tell whose hands are whose). */
  poseFps: 5,

  /** Bad-frame rejection (see frameCheck.ts). */
  rejection: {
    /** A bone that changes length by more than this share of its running average is suspect. */
    boneChange: 0.3,
    /** This many suspect bones (of 21) make the frame bad. Fists and multi-finger pinches often show 3–4 as MediaPipe guesses hidden bones; broken frames show 6 or more. */
    badBones: 5,
    /** A landmark moving more than this many palm lengths in one frame (at 30 fps) is a bad frame. */
    jumpPalms: 1.5,
    /** Frame time the jump limit refers to, in ms; slower frames get a proportionally larger limit. */
    jumpRefMs: 1000 / 30,
    /** Frames accepted unchecked to learn a new hand's bone lengths. */
    warmupFrames: 3,
    /** On the this-many-th bad frame in a row, start over and trust the hand again (so at most 2 frames are hidden in a row). */
    maxRejectStreak: 3,
  },

  /** Coasting: how long a lost hand stays on screen. */
  coasting: {
    /** At least this long, in ms. */
    minMs: 200,
    /** Or this many processed frames, whichever is longer. */
    frames: 3,
    /** But never longer than this, in ms. */
    maxMs: 400,
  },

  /**
   * MediaPipe Hand Landmarker confidence (defaults 0.5). Detection is lowered
   * so hands close to the camera are found; presence and tracking stay at
   * 0.5 so low-quality landmarks during fast motion are not kept.
   */
  confidence: {
    minHandDetectionConfidence: 0.35,
    minHandPresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  },
};

/** Coasting window for a given time between processed frames. */
export function coastWindowMs(frameIntervalMs: number, c = TRACKING.coasting): number {
  return Math.min(c.maxMs, Math.max(c.minMs, c.frames * frameIntervalMs));
}
