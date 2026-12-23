/**
 * Tracking settings in one place: smoothing, coasting, matching and MediaPipe confidence. Pure data.
 *
 * MediaPipe's own settings, plus only what measurably helped without costing smoothness (docs/history/README.md says
 * what else was tried). `TRACKING` is a live object: the capability tiers change the pose timing and the display
 * filter, and the ?dev=1 panel's sliders the One Euro values.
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
   *
   * Image: as steady for a still hand as beta 5, and 20–25 ms behind a moving one instead of 40–45.
   */
  oneEuro: {
    image: { minCutoff: 1.5, beta: 20, dCutoff: 1 } as OneEuroParams,
    world: { minCutoff: 0.5, beta: 12, dCutoff: 1 } as OneEuroParams,
  },
  /**
   * Light smoothing for the pinch, point and fist detectors ("contact"
   * landmarks): they need the shape of the fingers now, with only
   * frame-to-frame noise removed. The display smoothing settles too slowly
   * after a touch, so quick pinches were read late or not at all.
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
  /** Otherwise a pose result this often, to notice a second person (a pose run holds up the hand result it overlaps), ms. */
  poseCensusMs: 2000,
  /** …and this often while fewer than 2 hands are found, ms. */
  poseSearchMs: 2000,

  /** Coasting: how long a lost hand stays on screen. */
  coasting: {
    /** At least this long, in ms. */
    minMs: 200,
    /** Or this many processed frames, whichever is longer. */
    frames: 3,
    /** But never longer than this, in ms. */
    maxMs: 400,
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
    /**
     * Rotation-stable hand size (coasting.ts stableSize), for what lies on
     * top of a hand or is much smaller than one: the larger of the box size
     * and `rigidK` × the palm's rigid size (world palm bones × the least
     * foreshortened bone's image scale), at most `rigidMax` × the box.
     * Edge-on or with the fingers towards the camera the box shrinks to
     * about half (laptop: 69 px for a 124 px hand).
     */
    rigidK: 1.6,
    rigidMax: 2,
    /** A new hand never starts with its wrist within this many hand sizes of a hand found in the same frame (phone swipe: a stray copy 0.3–0.4 away). */
    dupWristSizes: 0.5,
    /**
     * Duplicate detections (isDuplicate): image landmarks on average within
     * this many hand sizes of a hand found in the same frame (phone pinch
     * test: 0.17)…
     */
    dupSizes: 0.25,
    /** …or a box this much inside that hand's box (laptop pinch test: the fingers found again as a small hand, 100% inside). */
    dupInside: 0.85,
    /** …and only for a box at most this × the hand's size (those phantoms: 0.3–0.77; two real hands crossing are about the same size)… */
    dupInsideSize: 0.8,
    /**
     * …or a box at most this × the hand's size and at least this much inside it.
     * Laptop side-on block: the phantom (0.3–0.5 × the hand) lay 45–100% inside
     * the hand's box for 15 s.
     */
    dupSmallSize: 0.6,
    dupSmallInside: 0.4,
    /**
     * Crossing hands: each hand keeps a smoothed vote
     * of MediaPipe's left/right label (±5 at most). It counts from this size…
     */
    labelVoteMin: 2.5,
    /**
     * …and a detection's label from this score. Only where position cannot
     * tell (a detection about as near to two hands, `labelAmbiguity`), a hand
     * whose vote disagrees costs `labelPenalty` hand sizes more. Never used
     * for instruments, mappings or telling people apart.
     */
    labelMinScore: 0.85,
    labelPenalty: 0.75,
    /** The label is only looked at when the two nearest hands are within this many hand sizes of each other for a detection. */
    labelAmbiguity: 0.5,
  },

  /** MediaPipe Hand Landmarker confidence: its own defaults. Lower values felt less smooth in live play. */
  confidence: {
    minHandDetectionConfidence: 0.5 as number,
    minHandPresenceConfidence: 0.5 as number,
    minTrackingConfidence: 0.5 as number,
  },

  /** Plausibility of a new hand: phantom hands are tiny, or far from the player's arms. */
  plausible: {
    /** Smallest hand, as a share of the image's shorter side (box, larger side). Real hands in the recordings: 0.10–0.40; phantoms 0.03–0.06. */
    minSize: 0.07,
    /** …and at least this share of the size of a hand already shown. */
    minShareOfOther: 0.4,
    /** Pose results this recent are used, ms. */
    poseMs: 400,
    /**
     * The palm centre must be within this many hand sizes of a pose hand (or
     * wrist), or `poseMinDistance` image heights, plus one hand size for every
     * `poseGrowMs` the pose result is old (the hand may have moved since).
     */
    poseSizes: 1,
    poseMinDistance: 0.15,
    poseGrowMs: 250,
    /** A shown hand younger than this many frames is checked against the pose again when a fresh pose result arrives (the face phantoms lasted 3–4 frames). */
    youngFrames: 8,
  },
};

/** Coasting window for a given time between processed frames. */
export function coastWindowMs(frameIntervalMs: number, c = TRACKING.coasting): number {
  return Math.min(c.maxMs, Math.max(c.minMs, c.frames * frameIntervalMs));
}
