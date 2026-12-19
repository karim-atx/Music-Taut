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
   *
   * Image values re-checked with the drawing predictor on top (Round 1.5):
   * - `npm run audit:smooth` (pinch tests, drawn at 60 Hz): a higher beta
   *   lowers lag while moving (0.5/40: −11% laptop, −19% phone);
   * - but on the jitter tests' measure (still moments in the short clips,
   *   tests/unit/jitter.test.ts) beta 20 and up let pinch-hold noise through,
   *   worse than unsmoothed in some clips.
   * Round 3 (the default, profiles.ts `new`): min cutoff 1.5 Hz, beta 20, and
   * no drawing predictor. Round 2b had beta 5, which lagged 40–45 ms behind a
   * moving hand (QA-1, scripts/qa/qa1-filter-sweep.txt); beta 20 is as steady
   * when still and lags 20–25 ms. The predictor made a still hand look
   * jittery, and 0.3/12 lagged (npm run audit:display). Round 1.5 had: min cutoff 0.3 Hz
   * (was 0.5), beta 12. Less jitter on
   * both measures (clips 26.96 vs 28.75 mm in total; pinch tests laptop 0.38
   * vs 0.43, phone 0.67 vs 0.74) for about the same lag (+2%). The same on
   * both devices.
   */
  oneEuro: {
    image: { minCutoff: 1.5, beta: 20, dCutoff: 1 } as OneEuroParams,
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
  /**
   * …and this often while fewer than 2 hands are found (someone may be too far
   * away, or a hand at a hard angle that the pose can point out: refind.ts), ms.
   * 250 since pose has its own worker and no longer delays hand results
   * (Round 1.5; was 500).
   */
  poseSearchMs: 250,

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
    /**
     * Hard angles (frameCheck.ts): while the hand is edge-on (|palm normal
     * depth| below `edgeOnDepth`, now or at its last accepted frame) or has
     * turned by `depthChange` since its last accepted frame, a frame the usual
     * check rejects is looked at again with the overall scale divided out
     * (margin `boneChange`) and, edge-on, without the three knuckle bones. It
     * stays bad with `badBones` other bones off, any bone off by more than
     * `turnBoneFactor`, or the overall scale by more than `turnScaleFactor`.
     * Pinch tests: most bone rejections around turns had every bone 20–30%
     * off together and 0–3 bones off after that; edge-on, the knuckle bones
     * read up to 2.4× their length.
     */
    turn: { enabled: true, edgeOnDepth: 0.5, depthChange: 0.25 },
    turnBoneFactor: 2,
    turnScaleFactor: 1.5,
    /** Jump check: the palm's size in the image is the longest of wrist→index and wrist→middle knuckle and this × the knuckle width (palmScalePx). */
    palmWidthK: 1.25,
  },

  /**
   * Coasting: how long a lost hand stays on screen. Round 2 recordings
   * (12–14 processed fps): with 3 frames / 200 ms, fast swipes and turning
   * the hand over lost the hand 10–11 times per swipe step and 4–8 times
   * per back-of-hand series (each loss is a new hand, which drops its pinch);
   * with about 350–425 ms: 2–4 and 1–3.
   */
  coasting: {
    /** At least this long, in ms. (Round 2 ablation: the longer 300 ms / 5 frames / 450 ms window of Round 1.5 did not clearly help.) */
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
     * The hand size for matching is rotation-stable (coasting.ts stableSize):
     * the larger of the box size and `rigidK` × the palm's rigid size (world
     * palm bones × the least foreshortened bone's image scale), at most
     * `rigidMax` × the box. Pinch tests, palm-on: the box is 1.6–2.1 rigid
     * sizes (p10–p90). Edge-on or with the fingers towards the camera the box
     * shrinks to about half (laptop: 69 px for a 124 px hand), which shrank
     * the radius just when a hand coming back after a turn needs it.
     */
    rigidK: 1.6,
    rigidMax: 2,
    /**
     * Time with no detection result at all (the app stalled) beyond the usual
     * wait, for gaps up to this long (ms), does not count towards a hand's
     * coasting window. The laptop pinch test has six 500 ms gaps with no
     * result; each made new hand ids.
     */
    stallMaxMs: 1500,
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
     * Crossing hands (features.labelTiebreak): each hand keeps a smoothed vote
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

  /**
   * MediaPipe Hand Landmarker confidence (defaults 0.5).
   * - Detection is lowered so hands close to the camera are found.
   * - Presence is the landmark model's own "is there still a hand in last
   *   frame's region" score. In VIDEO mode, while it stays above this value
   *   the tracker keeps following the hand from its previous-frame region,
   *   without the palm detector. The palm detector is weak on the back of the
   *   hand, so once a hand is found it should not be dropped just because
   *   presence dips while the hand turns over: Round 1.5 lowered it to 0.3.
   *   Round 2b default: MediaPipe's 0.5 for all three (live, the lowered
   *   values felt less smooth; profiles.ts `tuned` keeps 0.35 / 0.3).
   *   Broken landmarks that this lets through are caught by the bad-frame
   *   check (frameCheck.ts).
   * - Tracking (how much a hand's box must overlap last frame's) stays 0.5.
   */
  confidence: {
    minHandDetectionConfidence: 0.5 as number,
    minHandPresenceConfidence: 0.5 as number,
    minTrackingConfidence: 0.5 as number,
  },

  /**
   * Tracking mechanisms, each one switchable (Round 2 ablation; presets in
   * profiles.ts, chosen with ?config= and changed one by one with ?mech= in
   * dev). The values here are the `new` configuration (the app's default);
   * applyProfile() overwrites them.
   */
  features: {
    /** Worker: crops where a lost hand should be (refind.ts). Live only. */
    refindCrops: false as boolean,
    /** Worker: crops where the pose shows a hand nobody has found (refind.ts). Live only. */
    poseSeeds: false as boolean,
    /** Worker: the zoomed-in crop around a far-away person (zoom.ts). Live only. */
    zoomCrop: false as boolean,
    /** Bad-frame rejection (frameCheck.ts), with its motion-blur and turning allowances. */
    rejection: false as boolean,
    /** A hand lost while moving fast coasts for `coasting.fastMs`. */
    fastCoast: true as boolean,
    /** Rotation-stable matching size (stableSize). Off: the box size. */
    stableSize: false as boolean,
    /** Time with no result at all does not count against a hand's coasting window. */
    stalls: false as boolean,
    /** Duplicate detections of one hand are dropped (isDuplicate, `matching.dupWristSizes`). */
    duplicates: true as boolean,
    /** A lost hand never takes a detection that a tracked hand is nearer to. */
    strayGuard: false as boolean,
    /** MediaPipe's left/right label breaks ties when two hands are about as near to a detection (crossing, overlapping). */
    labelTiebreak: true as boolean,
    /**
     * A new hand is shown and used only after this many accepted detections in
     * a row; until then a missed frame drops it at once (it never coasts).
     * 1: shown at once. A hand found again where a confirmed hand was lost
     * (within `returnMs` and `returnSizes` hand sizes) is shown at once: phantoms
     * appear where no hand was, a flickering real hand comes back where it was.
     */
    confirmFrames: 1,
    /** A new hand must be plausible (`plausible`): its size, and near a hand of the pose when the pose sees the person. */
    plausibility: true as boolean,
  },

  /** Plausibility of a new hand (features.plausibility). */
  plausible: {
    /** Smallest hand, as a share of the image height (box, larger side). Real hands in the recordings: 0.10–0.40; phantoms 0.03–0.06. */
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
    /** A hand lost this recently (ms) ... */
    returnMs: 1500,
    /** ... and found again within this many of its hand sizes is confirmed at once (features.confirmFrames). */
    returnSizes: 1.5,
  },
};

/** Coasting window for a given time between processed frames. */
export function coastWindowMs(frameIntervalMs: number, c = TRACKING.coasting): number {
  return Math.min(c.maxMs, Math.max(c.minMs, c.frames * frameIntervalMs));
}
