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
   * Light smoothing for the pinch, point and fist detectors ("contact"
   * landmarks). The display smoothing above settles slowly once a hand is
   * still (0.5 Hz): after a thumb touches a finger, the smoothed gap took
   * 133 ms (laptop) and 267 ms (phone) to settle, against 65 ms raw
   * (recognition audit), so quick pinches in real play were read late or not
   * at all. Contact features need the shape now, with only frame-to-frame
   * noise removed.
   */
  oneEuroContact: {
    image: { minCutoff: 2.5, beta: 20, dCutoff: 1 } as OneEuroParams,
    world: { minCutoff: 2.5, beta: 20, dCutoff: 1 } as OneEuroParams,
  },

  /**
   * Most hands the tracker looks for while several people are on camera (up
   * to 3 people). ?hands=N in the URL fixes the number instead.
   */
  maxHands: 6,
  /**
   * Hands looked for with one person on camera. MediaPipe only runs its palm
   * detector (the expensive whole-frame search) while it follows fewer hands
   * than this; at 6 it ran on every frame even with both hands tracked.
   */
  soloHands: 2,
  /** Back to `soloHands` this long after the last sight of a second body, ms. */
  soloAfterMs: 5000,

  /** Pose results per second while more than 2 hands are in view (to tell whose hands are whose). */
  poseFps: 5,
  /** Otherwise a pose result this often: to notice a second person, and a far-away person whose hands need the zoom, ms. */
  poseCensusMs: 1000,
  /** …and this often while fewer than 2 hands are found (someone may be too far away), ms. */
  poseSearchMs: 500,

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
    /**
     * While the hand moves fast (TRACKING.coasting.fastSpeed), motion blur
     * makes MediaPipe misjudge the hand's world size: in the Round 2 swipes
     * most bones shrank or grew together by 20–40%, with the image landmarks
     * still in place (no jump). So, while fast, a frame the usual check
     * rejects is looked at again with the frame's overall scale (the median
     * bone change) divided out: it stays bad only if `badBones` bones are
     * still off by more than `fastBoneChange`, any one bone by more than
     * `fastBoneFactor` (a finger plainly broken), or the overall scale by
     * more than `fastScaleFactor`. The fast check never rejects a frame the
     * usual check accepts. Swipe step rejections: laptop 9 → 5, phone 16 → 8;
     * phone "move back" 12 → 2.
     */
    fastBoneChange: 0.4,
    fastBoneFactor: 2,
    fastScaleFactor: 1.7,
  },

  /**
   * Coasting: how long a lost hand stays on screen. Round 2 recordings
   * (12–14 processed fps): with 3 frames / 200 ms, fast swipes and turning
   * the hand over lost the hand 10–11 times per swipe step and 4–8 times
   * per back-of-hand series (each loss is a new hand, which drops its pinch);
   * with about 350–425 ms: 2–4 and 1–3.
   */
  coasting: {
    /** At least this long, in ms. */
    minMs: 300,
    /** Or this many processed frames, whichever is longer. */
    frames: 5,
    /** But never longer than this, in ms. */
    maxMs: 450,
    /**
     * A hand lost while moving at least this fast (palm centre, in hand sizes
     * per second: the hand's size in the image, so the same at any distance)
     * coasts longer. The speed is the hand's recent peak (`peakMs`), so a hand
     * lost at the turn of a wave still counts as fast. Round 2 recordings:
     * still hands (open, pinch, point steps) read this fast in 0–5% of
     * frames, hands in the move, flick and swipe steps in about half.
     */
    fastSpeed: 1,
    /** Only a hand accepted in at least this many frames counts as fast (phantom detections last a frame or two). */
    fastMinFrames: 4,
    /** Coasting window for a hand lost while moving fast, in ms. */
    fastMs: 650,
    /** The recent-peak speed decays with this time constant, in ms. */
    peakMs: 250,
    /**
     * While coasting, the predicted velocity decays with this time constant,
     * so a lost hand slows to a stop (at most `decayMs` × its speed away)
     * instead of flying off.
     */
    decayMs: 100,
  },

  /**
   * Matching a detected hand to a hand already on screen, by the wrist
   * distance from where that hand is predicted to be, in hand sizes (so
   * it works the same near and far). A hand that coasts for longer, or was
   * moving faster, may come back further from its prediction.
   */
  matching: {
    /** Radius for a hand seen in the previous frame, hand sizes. */
    sizes: 1.5,
    /** Plus this share of the distance it could have moved since (speed in hand sizes per second × time lost). */
    speedGrowth: 0.5,
    /** Never more than this, hand sizes. */
    maxSizes: 3,
  },

  /**
   * MediaPipe Hand Landmarker confidence (defaults 0.5).
   * - Detection is lowered so hands close to the camera are found.
   * - Presence is the landmark model's own "is there still a hand in last
   *   frame's region" score. In VIDEO mode, while it stays above this value
   *   the tracker keeps following the hand from its previous-frame region,
   *   without the palm detector. The palm detector is weak on the back of the
   *   hand, so once a hand is found it should not be dropped just because
   *   presence dips while the hand turns over: lowered from 0.5 to 0.3.
   *   Broken landmarks that this lets through are caught by the bad-frame
   *   check (frameCheck.ts).
   * - Tracking (how much a hand's box must overlap last frame's) stays 0.5.
   */
  confidence: {
    minHandDetectionConfidence: 0.35 as number,
    minHandPresenceConfidence: 0.3 as number,
    minTrackingConfidence: 0.5 as number,
  },
};

/** Coasting window for a given time between processed frames. */
export function coastWindowMs(frameIntervalMs: number, c = TRACKING.coasting): number {
  return Math.min(c.maxMs, Math.max(c.minMs, c.frames * frameIntervalMs));
}
