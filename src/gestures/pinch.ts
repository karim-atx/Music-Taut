/**
 * Pinch detection (PLAN.md, Gesture system: Pinch detection). Pure.
 *
 * Each finger gets a pinch score, 0..1, on every frame, from one of two
 * per-frame detectors (`cfg.detector`):
 * - 'model' (default): the learned classifier (pinchModel.ts) on hand-local
 *   features (pinchFeatures.ts); the score is the probability that the
 *   thumb touches that finger.
 * - 'score': the hand-tuned score, signals weighted by the hand's
 *   orientation (pinchScore.ts, handPose.ts). Kept as the fallback.
 * Every distance is relative to the hand's own size, so the same pinch reads
 * the same near or far, palm-on or side-on.
 *
 * Temporal rules on top (the same for both detectors):
 * - A pinch starts when the best finger's score reaches `on` and beats the
 *   next finger by `margin` (so index and middle never flicker), and the same
 *   finger stays best for 2 processed frames and at least `stableMs`
 *   (whichever is longer: not sluggish at 30 fps, not jumpy at 8 fps).
 * - It is released when that finger's score stays below `off` for
 *   `releaseMs`. `on` and `off` are apart (hysteresis); a personal
 *   calibration (calibration.ts) can shift them a little.
 * - Hold through rotation (`rotationHold`): a pinch started palm-on or
 *   back-on is kept when the hand turns side-on, where the fingers often
 *   hide the contact and the score drops though the fingers still touch. It
 *   is released side-on only when the fingers clearly open (the gap grows in
 *   the image and in 3D, or the classifier is sure of "no pinch" and the gap
 *   grows somewhat).
 * - Fast motion: no new pinch starts while the hand moves faster than
 *   `fastHandSizesPerS` (a fast swipe or flick blurs the fingers into fake
 *   pinches). A pinch already held stays held.
 * - Simple mode (Phase 1a): one finger at a time. Two fingers scoring alike
 *   (a multi-finger touch) fail the margin, so no pinch starts; a finger
 *   already pinching stays pinched while it scores above `off`.
 * - Coasting (tracking/coasting.ts): a coasting hand is uncertain, so no new
 *   pinch starts from it, and a held pinch is kept until the hand is really
 *   gone.
 * - A fist (all fingertips folded in) never starts a pinch and ends a held one.
 * - Uncertain frames (`uncertain`, recognition audit round 2): with one
 *   camera, fingers hide each other at some angles and MediaPipe guesses
 *   them. On such frames the state is held instead of flipping:
 *   - landmarks inconsistent with the hand's own shape (LandmarkConsistency
 *     in tracking/frameCheck.ts: 3 or more finger bones off by 30% after the
 *     overall scale, or the knuckles out of order): a held pinch is not
 *     released and pointing does not end, for at most `holdMs` from the
 *     first such frame. Then the usual rules apply (a release whose time has
 *     come happens on the first trusted frame). Starting a pinch or a point
 *     follows the usual rules (blocking starts there lost back-on pinches);
 *   - side-on with a flat classifier (its top two classes, "no pinch"
 *     included, within `flatGap` and the top under `flatTop`): reported as
 *     'flat'; with `flatHolds` a held pinch's release waits, for at most
 *     `holdMs` (off by default: no recall gained on the pinch tests, and
 *     side-on releases came 70–300 ms later);
 *   - cut off at the image edge (`edgeTips` or more of the five tips, or
 *     `edgeOutside` or more landmarks, outside the image, where MediaPipe
 *     guesses them): the frame is not read at all (as while coasting); held
 *     pinch and pointing are kept for `edgeHoldMs`, then end. Nothing starts
 *     while the hand is cut off. A hand whose wrist and palm are out but
 *     whose fingertips are in view is read as usual.
 *   Uncertainty only ever delays the end of a pinch or a point: it never
 *   starts one, and frames that are consistent release as before. It
 *   combines with the hold through rotation (whichever holds longer).
 * - Pointing (point.ts: index straight, the others curled or relaxed, thumb
 *   off the index) means "play", not "choose": while a hand points, its
 *   index score is forced to zero and no new pinch starts (nor while the
 *   hand is close to the point shape, so a hand closing into a point never
 *   passes through a pinch).
 */
import { FINGERS, type Finger } from '../model/instruments';
import type { HandStatus } from '../tracking/coasting';
import { LM, type HandFrame, type Point3 } from '../tracking/types';
import { GESTURES } from './config';
import { HandPoseTracker, d2, type Facing } from './handPose';
import { PointDetector } from './point';
import { PinchFeatureTracker } from './pinchFeatures';
import { PINCH_MODEL, fingerScores, predict, type PinchModel } from './pinchModel';
import { MotionSignal, TIP, combine, gap, segDist2, segDist3, staticSignals, thresholds as scoreThresholds, weightsFor, type Signals } from './pinchScore';
import { applyCalibration, type PinchCalibration } from './calibration';
import { DistanceSelfCalibration } from './selfCalibration';
import { LandmarkConsistency, landmarksOutside, tipsOutside } from '../tracking/frameCheck';

export { TIP };

const d3 = (a: Point3 | undefined, b: Point3 | undefined) => (a && b ? Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) : Infinity);

/** Thumb-tip to fingertip distance in metres (world landmarks). */
export function pinchDistance(hand: HandFrame, f: Finger): number {
  return d3(hand.worldLandmarks[LM.THUMB_TIP], hand.worldLandmarks[TIP[f]]);
}

const MCP: Record<Finger, number> = { index: LM.INDEX_MCP, middle: LM.MIDDLE_MCP, ring: LM.RING_MCP, pinky: LM.PINKY_MCP };

/**
 * Fist: every fingertip folded in towards the wrist (closer than 1.25× its
 * knuckle; open fingers read about 1.7–1.9). The thumb may lie over the
 * fingers. A pinch keeps the other fingers at least partly open, so a fist
 * never starts one and ends a held one (a hand closing into a fist briefly
 * looks like an index pinch).
 */
export function isFist(hand: HandFrame): boolean {
  const w = hand.worldLandmarks[LM.WRIST];
  return FINGERS.every((f) => d3(hand.worldLandmarks[TIP[f]], w) < d3(hand.worldLandmarks[MCP[f]], w) * GESTURES.pinch.fistFold);
}

export interface PinchState {
  /** The single finger pinching the thumb (stable), or null. */
  finger: Finger | null;
  /** When the current pinch started (became stable), in ms. */
  since: number | null;
  /** Increases with every new pinch, so a pinch can be used only once. */
  serial: number;
  /** Fingers above their thresholds right now (with hysteresis, before the 120 ms check). */
  touching: readonly Finger[];
  /** Pinch score of each finger, 0..1. */
  scores: Readonly<Record<Finger, number>>;
  /** The best-scoring finger right now (even below the threshold), or null. */
  best: Finger | null;
  /** A finger that has passed the threshold and is waiting out the 120 ms, and since when. */
  pending: { finger: Finger; since: number } | null;
  /** +1 palm to camera … 0 side-on … −1 back to camera. */
  facing: number;
  orientation: Facing;
  /** The hand is pointing its index finger (a pick for plucking): no pinch starts. */
  pointing: boolean;
  /** Start and release levels of each finger's score (after calibration). */
  thresholds: Readonly<Record<Finger, { on: number; off: number }>>;
  /** Hand speed, hand sizes per second (image). */
  speed: number;
  /** A held pinch is being kept although its score is low (the fingers have not clearly opened: a turn, a neighbouring finger, hidden contact). */
  heldThroughTurn: boolean;
  /** Thumb-tip to index-tip distance in the image, hand sizes (NaN before the first tracked frame). */
  distance: number;
  /** How close the thumb is to the index, 0 (open, 0.6 hand sizes or more) to 1 (at the start level): the closing ring. */
  closeness: number;
  /** The held pinch was started by the picker-mode distance rule (GESTURES.pinch.distance), not the classifier. */
  byDistance: boolean;
  /** Held, but weakening: the score is low or the fingers are opening. The player can still squeeze again. */
  slipping: boolean;
  /** Held, and the fingers are open: the release countdown's progress 0..1, or null. */
  releasing: number | null;
  /** Held, and this frame's gap is still within `release.closedWithin` of the pinch's smallest: strings pin at the last such frame. */
  closed: boolean;
  /**
   * This frame's reading is not trusted and the state is being held as it
   * was (GESTURES.pinch.uncertain): a held pinch is not released, or
   * pointing does not end, because fingers are hidden; or the hand is cut
   * off at the image edge (then nothing starts either, and held gestures
   * end after `edgeHoldMs`). Unchanged while the hand coasts.
   */
  uncertain: boolean;
  /** Why this frame's reading is unsure, even once the hold has run out: 'landmarks', 'flat', 'edge', or null. */
  uncertainWhy: UncertainWhy | null;
  /** Inconsistency of this frame's landmarks (LandmarkConsistency: suspect finger bones, +16 for knuckles out of order). */
  inconsistency: number;
}

export type UncertainWhy = 'landmarks' | 'flat' | 'edge';

export interface PinchOptions {
  cfg?: typeof GESTURES.pinch;
  pointCfg?: typeof GESTURES.point;
  /** The classifier ('model' detector); default: the bundled one. */
  model?: PinchModel;
  calibration?: PinchCalibration | null;
  /** Picker mode: the index starts by the distance rule (GESTURES.pinch.distance); otherwise the classifier only. */
  picker?: boolean;
  /** Shared self-calibration of the distance start (one per player); default: none (the shipped level). */
  selfCal?: DistanceSelfCalibration | null;
}

/** Start and release levels of a finger for a detector, before calibration. */
export function baseThresholds(f: Finger, cfg = GESTURES.pinch): { on: number; off: number } {
  if (cfg.detector === 'model') {
    const slack = f === 'ring' || f === 'pinky' ? cfg.model.weakFingerSlack : 0;
    return { on: cfg.model.on - slack, off: cfg.model.off - slack };
  }
  return scoreThresholds(f, cfg);
}

const ZERO: Record<Finger, number> = { index: 0, middle: 0, ring: 0, pinky: 0 };

/** Pinch state of one hand. */
export class HandPinch {
  private readonly pose: HandPoseTracker;
  /** The hand was coasting (lost) since its last tracked frame. */
  private wasCoasting = false;
  private readonly motion: Record<Finger, MotionSignal>;
  private readonly touching = new Set<Finger>();
  private readonly point: PointDetector;
  private readonly features = new PinchFeatureTracker();
  private readonly cfg: typeof GESTURES.pinch;
  private readonly model: PinchModel;
  private readonly th: Record<Finger, { on: number; off: number }>;
  private lastPalm: { x: number; y: number; t: number } | null = null;
  private speed = 0;
  private pendingFrames = 0;
  private scores: Record<Finger, number> = { ...ZERO };
  private best: Finger | null = null;
  private pending: { finger: Finger; since: number } | null = null;
  private lowSince: number | null = null;
  /** Since when another finger has been clearly pinched while the held one reads low (the gap rule's switch). */
  private switchSince: number | null = null;
  private finger: Finger | null = null;
  private since: number | null = null;
  private serial = 0;
  /** Orientation when the held pinch started, and the smallest image and world gaps to its finger since. */
  private startFacing: Facing | null = null;
  private holdGap = { image: Infinity, world: Infinity };
  private throughTurn = false;
  /** Forgiving release ('gap' mode): the held pinch's kind, smallest gap, and the timers of its release conditions. */
  private byDistance = false;
  private minGap = Infinity;
  /** Smallest 3D gap of the held pair since the pinch started (world units, hand sizes). */
  private minWorld = Infinity;
  private holdDs: number[] = [];
  private releaseSince: number | null = null;
  private openSince: number | null = null;
  private dIndex = NaN;
  private slipping = false;
  private releasing: number | null = null;
  private closedNow = false;
  /** Picker mode (index by the distance rule). */
  picker: boolean;
  /** Much smaller than the largest hand in view (set by PinchTracker): no distance-rule start. */
  smallCopy = false;
  /** This hand may teach the self-calibration (the main player's hands; set by PinchTracker). */
  learns = true;
  private weakSince: number | null = null;
  private readonly selfCal: DistanceSelfCalibration | null;
  /** The classifier's "no pinch" probability on the last frame (0 with the 'score' detector, which has none). */
  private pNone = 0;
  private readonly consistency: LandmarkConsistency;
  /** Start of the current spell of unsure frames (landmarks or flat), or null. */
  private unsureSince: number | null = null;
  /** Start of the current spell of frames cut off at the image edge, or null. */
  private edgeSince: number | null = null;
  private uncertain = false;
  private why: UncertainWhy | null = null;
  private inconsistency = 0;
  /** Shape of the point pose on the last frame (dev view, tests). */
  get pointShape() {
    return this.point.shape;
  }
  /** Last signals per finger (for the dev view and the tests). */
  signals: Partial<Record<Finger, Signals>> = {};
  /** The classifier's input on the last tracked frame (FEATURE_NAMES order), for the decision log; null with the 'score' detector. */
  lastFeatures: Float64Array | null = null;

  constructor(opts: PinchOptions = {}) {
    const cfg = (this.cfg = opts.cfg ?? GESTURES.pinch);
    this.model = opts.model ?? PINCH_MODEL;
    this.th = Object.fromEntries(FINGERS.map((f) => [f, applyCalibration(baseThresholds(f, cfg), f, opts.calibration ?? null, cfg)])) as Record<
      Finger,
      { on: number; off: number }
    >;
    this.pose = new HandPoseTracker(cfg);
    this.point = new PointDetector(opts.pointCfg ?? GESTURES.point);
    this.motion = { index: new MotionSignal(cfg), middle: new MotionSignal(cfg), ring: new MotionSignal(cfg), pinky: new MotionSignal(cfg) };
    this.consistency = new LandmarkConsistency(cfg.uncertain);
    this.picker = opts.picker ?? false;
    this.selfCal = opts.selfCal ?? null;
  }

  /** The distance start level now (self-calibrated, or the shipped value). */
  private get distanceOn(): number {
    return this.selfCal?.on ?? this.cfg.distance.on;
  }

  /** Ends the held pinch (and its hold through rotation). */
  private release(): void {
    this.finger = null;
    this.since = null;
    this.lowSince = null;
    this.switchSince = null;
    this.startFacing = null;
    this.throughTurn = false;
    this.byDistance = false;
    this.releaseSince = null;
    this.openSince = null;
    this.slipping = false;
    this.weakSince = null;
    this.releasing = null;
    this.closedNow = false;
    this.holdDs = [];
  }

  /**
   * Cut off at the image edge: the frame is not read. Held pinch and pointing
   * are kept for `edgeHoldMs`, then end; nothing starts. Returns the state.
   */
  private cutOff(t: number): PinchState {
    const u = this.cfg.uncertain;
    this.edgeSince ??= t;
    this.unsureSince = null;
    this.why = 'edge';
    this.uncertain = true;
    this.pending = null;
    if (t - this.edgeSince >= u.edgeHoldMs) {
      if (this.finger) this.release();
      this.point.reset();
      this.touching.clear();
      this.scores = { ...ZERO };
      this.best = null;
    }
    return this.state;
  }

  /** `aspect`: camera image width / height (the image landmarks are normalised separately in x and y). */
  update(hand: HandFrame, status: HandStatus, t: number, aspect = 16 / 9): PinchState {
    // Coasting: nothing changes; a held pinch stays held, and nothing new starts.
    if (status !== 'tracked') {
      this.wasCoasting = true;
      return this.state;
    }
    // Found again: its left/right is read afresh (the track may now hold the other hand).
    if (this.wasCoasting) {
      this.wasCoasting = false;
      this.pose.unlock();
    }
    const u = this.cfg.uncertain;
    if (u.edgeCut && (tipsOutside(hand) >= u.edgeTips || landmarksOutside(hand) >= u.edgeOutside)) return this.cutOff(t);
    this.edgeSince = null;

    const pose = this.pose.update(hand, aspect, t);
    if (!(pose.size > 0) || !(pose.scale > 0)) return this.state;
    const w = weightsFor(pose.facing, this.cfg);
    this.updateSpeed(hand, pose.scale * pose.size, aspect, t);
    this.lastFeatures = this.cfg.detector === 'model' ? this.features.update(hand, pose, aspect, t) : null;
    const probs = this.lastFeatures ? predict(this.model, this.lastFeatures) : null;
    const learned = probs ? fingerScores(probs) : null;

    // Is this frame's reading trusted? Fingers hidden (landmarks off the hand's own shape), or side-on and flat.
    this.inconsistency = u.enabled ? this.consistency.update(hand, u.suspectBones) : 0;
    const hidden = u.enabled && this.inconsistency >= u.suspectBones;
    const flat = u.enabled && !hidden && probs !== null && pose.orientation === 'side' && isFlat(probs, u.flatTop, u.flatGap);
    this.why = hidden ? 'landmarks' : flat ? 'flat' : null;
    // A flat reading is reported, and holds the state only with `flatHolds` (off: see config.ts).
    if (hidden || (flat && u.flatHolds)) this.unsureSince ??= t;
    else this.unsureSince = null;
    const holding = this.unsureSince !== null && t - this.unsureSince < u.holdMs;
    // Landmarks not trusted: pointing is held too. A flat reading only delays a release.
    const frozen = holding && hidden;

    const pointing = this.point.update(hand, pose, aspect, t, this.finger === null, frozen);
    for (const f of FINGERS) {
      const s = { ...staticSignals(hand, f, pose, aspect, this.cfg), motion: this.motion[f].update(gap(hand, f, pose, aspect), t) };
      this.signals[f] = s;
      this.scores[f] = pointing && f === 'index' ? 0 : learned ? learned[f] : combine(s, w);
      const th = this.th[f];
      if (this.touching.has(f)) {
        if (this.scores[f] < th.off) this.touching.delete(f);
      } else if (this.scores[f] >= th.on) this.touching.add(f);
    }
    const ranked = [...FINGERS].sort((a, b) => this.scores[b] - this.scores[a]);
    const top = ranked[0]!;
    this.best = this.scores[top] > 0 ? top : null;
    this.pNone = probs ? probs.none : 0;
    const l = hand.landmarks;
    this.dIndex = d2(l[LM.THUMB_TIP]!, l[LM.INDEX_TIP]!, aspect) / pose.scale / pose.size;

    const fist = isFist(hand);
    if (this.finger && this.cfg.release.mode === 'gap') return this.holdGapRule(hand, pose, aspect, t, fist, hidden, holding);
    if (this.finger) {
      // Held: release once the score stays below `off` (or the hand is a fist) for releaseMs; longer while the hand
      // has turned side-on from palm or back and the fingers have not clearly opened (hold through rotation), and
      // not on an unsure frame within the uncertain hold (the release happens on the first trusted frame after it).
      const g = pairGaps(hand, this.finger, pose, aspect);
      this.throughTurn = false;
      this.uncertain = false;
      if (fist || this.scores[this.finger] < this.th[this.finger].off) {
        this.lowSince ??= t;
        this.throughTurn = !fist && this.keepsThroughTurn(pose.orientation, g);
        if (t - this.lowSince >= (this.throughTurn ? this.cfg.rotationHold.maxMs : this.cfg.releaseMs)) {
          // The hidden-finger hold applies only on frames whose landmarks look hidden (`holding`); the first clearly
          // visible frame releases as usual. (The gap itself is not trusted on hidden frames, so it is not checked here.)
          if (holding) this.uncertain = true;
          else this.release();
        }
      } else this.lowSince = null;
      // The contact gap: the smallest seen while the score says pinched (on trusted frames).
      if (this.finger && !this.throughTurn && this.lowSince === null && !hidden) {
        this.holdGap.image = Math.min(this.holdGap.image, g.image);
        this.holdGap.world = Math.min(this.holdGap.world, g.world);
      }
      this.pending = null;
      return this.state;
    }
    this.uncertain = frozen && this.point.active;

    // Pointing (or nearly: the hand is closing into the point shape, with the thumb away from every fingertip):
    // play, not choose. Nothing is touching and no pinch starts.
    if (pointing || this.point.near) {
      this.touching.clear();
      this.pending = null;
      return this.state;
    }
    // Not held: the best finger must clear `on`, beat the next by `margin`, and stay best for 2 frames and stableMs,
    // while the hand is not moving fast.
    const margin = this.cfg.detector === 'model' ? this.cfg.model.margin : this.cfg.margin;
    const dc = this.cfg.depth;
    const side = pose.orientation === 'side';
    const calm = !fist && this.speed <= this.cfg.fastHandSizesPerS && !(this.cfg.orientation.blockStarts && pose.flipPending);
    // Picker mode: the index starts by the thumb–index distance in the picture, gated by the classifier seeing some
    // contact (so overlap in the picture alone never starts a pinch); the other fingers by the classifier.
    const dist = this.picker && this.cfg.distance.enabled;
    const some = FINGERS.reduce((s, f) => s + this.scores[f], 0);
    const byDistance = dist && calm && !this.smallCopy && this.dIndex <= this.distanceOn && some >= this.cfg.distance.gate;
    // A small hand (`smallCopy`: under half the largest in view, e.g. a player behind someone nearer the camera) has
    // no distance start, so its index starts by the classifier, with the depth check (QA round 2, gestures F10).
    const byClassifier =
      calm &&
      !(dist && top === 'index' && !this.smallCopy) &&
      this.scores[top] >= this.th[top].on + (dc.enabled && side ? dc.sideOnBoost[top] : 0) &&
      (!dc.enabled || depthGap(hand, top) <= (side ? dc.sideMax : dc.max)[top]) &&
      this.scores[top] - this.scores[ranked[1]!] >= margin;
    const candidate: Finger | null = byDistance ? 'index' : byClassifier ? top : null;
    if (dist && this.learns && !this.smallCopy && !candidate && !this.pending) this.selfCal?.openFrame(this.dIndex, this.speed, pose.orientation);
    if (!candidate) this.pending = null;
    else if (!this.pending || this.pending.finger !== candidate) {
      this.pending = { finger: candidate, since: t };
      this.pendingFrames = 1;
    } else if (++this.pendingFrames >= this.cfg.stableFrames && t - this.pending.since >= this.cfg.stableMs) {
      this.finger = candidate;
      this.since = t;
      this.serial++;
      this.pending = null;
      this.startFacing = pose.orientation;
      this.holdGap = pairGaps(hand, candidate, pose, aspect);
      this.byDistance = byDistance;
      this.minGap = byDistance ? this.dIndex : this.holdGap.image;
      this.minWorld = this.holdGap.world;
      this.holdDs = byDistance ? [this.dIndex] : [];
      this.closedNow = true;
    }
    return this.state;
  }

  /**
   * Forgiving release (GESTURES.pinch.release, 'gap' mode). Ends the held
   * pinch only when the fingers are clearly open in the picture and the
   * classifier agrees, for `holdMs`; or a fist for `holdMs`; or, as a
   * safety, the classifier sure of "no pinch" for `maxLowMs`. A distance
   * pinch also ends when it stays open `openLongMs`. Hidden-finger frames
   * (the uncertain hold) never release, and their gap is not trusted.
   */
  private holdGapRule(
    hand: HandFrame,
    pose: { size: number; scale: number; orientation: Facing },
    aspect: number,
    t: number,
    fist: boolean,
    hidden: boolean,
    holding: boolean,
  ): PinchState {
    const r = this.cfg.release;
    const f = this.finger!;
    this.uncertain = false;
    this.pending = null;
    const gaps = pairGaps(hand, f, pose, aspect);
    const g = this.byDistance ? this.dIndex : gaps.image;
    const lowScore = this.scores[f] < this.th[f].off;
    // Side-on, the thumb can hide the contact: the picture shows a gap while the 3D gap is still closed. That is
    // not an opening unless the classifier is fairly sure there is no pinch (hold through rotation, PLAN.md).
    if (!hidden) this.minWorld = Math.min(this.minWorld, gaps.world);
    const shut3d = r.check3d && gaps.world - this.minWorld < this.cfg.rotationHold.openWorld && this.pNone < r.noneOpen;
    if (!hidden) this.minGap = Math.min(this.minGap, g);
    this.closedNow = !hidden && g <= this.minGap + r.closedWithin;
    // Self-calibration learns the touching distance from closed frames only (not the opening ones; QA round 2, F9).
    if (this.byDistance && this.closedNow) this.holdDs.push(g);
    let opening: boolean;
    let sure: boolean;
    if (this.byDistance) {
      const open = !hidden && !shut3d && g >= this.cfg.distance.off;
      this.openSince = open ? (this.openSince ?? t) : null;
      opening = open && lowScore;
      // Safety (QA round 2, gestures F12): sure of "no pinch", or not closed with the index score low, for `maxLowMs`.
      sure = this.pNone >= r.sureNone || (!this.closedNow && lowScore);
    } else {
      opening = !hidden && !shut3d && lowScore && (g - this.minGap >= r.openImage || this.pNone >= r.noneOpen);
      sure = lowScore;
    }
    // A fist ends the pinch only once the pinched gap is no longer closed: a tight back-on pinch with the other
    // fingers curled reads as a fist (QA round 2, gestures F7).
    const releasingNow = (fist && !this.closedNow) || opening;
    this.releaseSince = releasingNow ? (this.releaseSince ?? t) : null;
    this.lowSince = sure ? (this.lowSince ?? t) : null;
    // Another finger clearly pinched (score over its `on`) while the held one reads low, for `switchMs`: the player
    // moved to another finger. Release, so the new finger can start (the string board's re-grab grace keeps the
    // string). Shorter spells are the classifier mixing up neighbours on a held pinch, which this rule holds through.
    // Picker mode: the finger does not choose the instrument, so the pinch is simply held.
    const other = !this.picker && !this.byDistance && lowScore && FINGERS.some((x) => x !== f && this.scores[x] >= this.th[x].on);
    this.switchSince = other ? (this.switchSince ?? t) : null;
    const due =
      (this.switchSince !== null && t - this.switchSince >= r.switchMs) ||
      (this.releaseSince !== null && t - this.releaseSince >= r.holdMs) ||
      (this.openSince !== null && t - this.openSince >= r.openLongMs) ||
      (this.lowSince !== null && t - this.lowSince >= r.maxLowMs);
    this.releasing = this.releaseSince !== null ? Math.min(1, (t - this.releaseSince) / r.holdMs) : null;
    // "Letting go" feedback (QA round 2, gestures F8): while the release rule runs, or for a distance pinch whose gap
    // has stayed half open for `holdMs`. A classifier pinch reading low (common side-on, held through) is not shown:
    // 1–2-frame spells made the ring blink during steady holds.
    const weak = this.byDistance && g >= (this.distanceOn + this.cfg.distance.off) / 2;
    this.weakSince = weak ? (this.weakSince ?? t) : null;
    this.slipping = releasingNow || (this.weakSince !== null && t - this.weakSince >= r.holdMs);
    this.throughTurn = lowScore && !due;
    if (due) {
      if (holding) this.uncertain = true;
      else {
        if (this.byDistance && this.learns && !this.smallCopy) this.selfCal?.pinchEnded(this.holdDs, t - (this.since ?? t), fist);
        this.release();
      }
    }
    return this.state;
  }

  /**
   * Hold through rotation: the pinch started palm-on or back-on, the hand is
   * side-on now, and the fingers have not clearly opened.
   */
  private keepsThroughTurn(now: Facing, g: { image: number; world: number }): boolean {
    const c = this.cfg.rotationHold;
    if (!c.enabled || this.startFacing === null || this.startFacing === 'side' || now !== 'side') return false;
    return !this.opened(g);
  }

  /** The held pinch has clearly opened since contact: the gap grew by `openImage` and `openWorld`, or half that with a strong "none". */
  private opened(g: { image: number; world: number }): boolean {
    const c = this.cfg.rotationHold;
    const dImage = g.image - this.holdGap.image;
    const dWorld = g.world - this.holdGap.world;
    return (dImage >= c.openImage && dWorld >= c.openWorld) || (this.pNone >= c.strongNone && (dImage >= c.openImage / 2 || dWorld >= c.openWorld / 2));
  }

  /** Palm-centre speed in the image, hand sizes per second (from the last tracked frame, at most 250 ms back). */
  private updateSpeed(hand: HandFrame, handPx: number, aspect: number, t: number): void {
    const l = hand.landmarks;
    const ids: readonly number[] = [LM.WRIST, LM.INDEX_MCP, LM.MIDDLE_MCP, LM.RING_MCP, LM.PINKY_MCP];
    const c = { x: ids.reduce((a, i) => a + l[i]!.x, 0) / ids.length, y: ids.reduce((a, i) => a + l[i]!.y, 0) / ids.length, z: 0 };
    const last = this.lastPalm;
    this.speed = last && t > last.t && t - last.t <= 250 && handPx > 0 ? d2(c, { x: last.x, y: last.y, z: 0 }, aspect) / handPx / ((t - last.t) / 1000) : 0;
    this.lastPalm = { x: c.x, y: c.y, t };
  }

  get state(): PinchState {
    const p = this.pose.state;
    return {
      finger: this.finger,
      since: this.since,
      serial: this.serial,
      touching: FINGERS.filter((f) => this.touching.has(f)),
      scores: { ...this.scores },
      best: this.best,
      pending: this.pending ? { ...this.pending } : null,
      facing: p.facing,
      orientation: p.orientation,
      pointing: this.point.active,
      thresholds: this.th,
      speed: this.speed,
      heldThroughTurn: this.throughTurn,
      distance: this.dIndex,
      closeness: Number.isFinite(this.dIndex) ? Math.max(0, Math.min(1, (0.6 - this.dIndex) / (0.6 - this.distanceOn))) : 0,
      byDistance: this.byDistance,
      slipping: this.finger !== null && this.slipping,
      releasing: this.finger !== null ? this.releasing : null,
      closed: this.finger !== null && this.closedNow,
      uncertain: this.uncertain,
      uncertainWhy: this.why,
      inconsistency: this.inconsistency,
    };
  }
}

/** The classifier cannot decide: its top two classes ("no pinch" included) are within `gap`, and the top is under `top`. */
export function isFlat(p: Readonly<Record<string, number>>, top: number, gap: number): boolean {
  let a = 0;
  let b = 0;
  for (const k in p) {
    const v = p[k]!;
    if (v > a) {
      b = a;
      a = v;
    } else if (v > b) b = v;
  }
  return a < top && a - b < gap;
}

/** Thumb tip to a finger's end bone, in the image and in 3D, in hand sizes (for the hold through rotation). */
function pairGaps(hand: HandFrame, f: Finger, pose: { size: number; scale: number }, aspect: number): { image: number; world: number } {
  const tip = TIP[f];
  const w = hand.worldLandmarks;
  const l = hand.landmarks;
  return {
    image: segDist2(l[LM.THUMB_TIP]!, l[tip - 1]!, l[tip]!, aspect) / pose.scale / pose.size,
    world: segDist3(w[LM.THUMB_TIP]!, w[tip - 1]!, w[tip]!) / pose.size,
  };
}

/**
 * The thumb tip's distance to finger `f`'s last bone in MediaPipe's 3D hand
 * landmarks, over the 3D palm length (wrist to middle knuckle). Without
 * world landmarks it is 0 (no 3D check possible).
 */
export function depthGap(hand: HandFrame, f: Finger): number {
  const w = hand.worldLandmarks;
  if (!w || w.length < 21) return 0;
  const tip = TIP[f];
  const palm = Math.hypot(w[LM.WRIST]!.x - w[LM.MIDDLE_MCP]!.x, w[LM.WRIST]!.y - w[LM.MIDDLE_MCP]!.y, w[LM.WRIST]!.z - w[LM.MIDDLE_MCP]!.z);
  return palm > 0 ? segDist3(w[LM.THUMB_TIP]!, w[tip - 1]!, w[tip]!) / palm : 0;
}

/** A hand as the pinch tracker gets it: display landmarks, and (optionally) the lightly smoothed contact landmarks. */
export interface PinchInput {
  id: number;
  hand: HandFrame;
  contact?: HandFrame;
  status: HandStatus;
}

/** The landmarks the detectors read (GESTURES.pinch.input). */
export function pinchInputHand(h: { hand: HandFrame; contact?: HandFrame }, cfg = GESTURES.pinch): HandFrame {
  return cfg.input === 'contact' && h.contact ? h.contact : h.hand;
}

/** Pinch states for all hands, keyed by the hand's track id. A hand that is gone is dropped (its pinch released). */
export class PinchTracker {
  private hands = new Map<number, HandPinch>();
  /** One self-calibration for everyone this tracker follows (the player); reset with the calibration. */
  readonly selfCal: DistanceSelfCalibration;
  /** Hands that may teach the self-calibration (the main player's, from the last frame); null: every hand. */
  learnFrom: ReadonlySet<number> | null = null;

  constructor(private opts: PinchOptions = {}) {
    this.selfCal = opts.selfCal ?? new DistanceSelfCalibration(opts.cfg?.selfCal ?? GESTURES.pinch.selfCal, opts.cfg?.distance.on ?? GESTURES.pinch.distance.on);
    this.opts = { ...opts, selfCal: this.selfCal };
  }

  /** Picker mode (any instrument from the palette): the index starts by the distance rule. Applies to every hand now. */
  setPicker(on: boolean): void {
    this.opts = { ...this.opts, picker: on };
    for (const h of this.hands.values()) h.picker = on;
  }

  /** A new personal calibration (or none): applies to every hand from the next frame. */
  setCalibration(c: PinchCalibration | null): void {
    this.opts = { ...this.opts, calibration: c };
    this.hands.clear();
    this.selfCal.reset();
  }

  /** `onePerson`: no second body is seen (the same-label fix applies only to one person's two hands). */
  update(hands: readonly PinchInput[], t: number, aspect = 16 / 9, onePerson = true): Map<number, PinchState> {
    const out = new Map<number, PinchState>();
    const seen = new Set<number>();
    const cfg = this.opts.cfg ?? GESTURES.pinch;
    const flip = onePerson ? sameLabelFix(hands, cfg) : null;
    // A hand much smaller than the largest one in view is most often a phantom copy (or someone far behind): the
    // distance rule does not start pinches on it (Round 3: most phone false pinches in picker mode).
    const sizes = new Map(hands.map((h) => [h.id, boxSize(pinchInputHand(h, cfg))]));
    const largest = Math.max(0, ...sizes.values());
    for (const h0 of hands) {
      const h = flip === h0.id ? withOtherLabel(h0) : h0;
      seen.add(h.id);
      let p = this.hands.get(h.id);
      if (!p) {
        p = new HandPinch(this.opts);
        this.hands.set(h.id, p);
      }
      p.smallCopy = (sizes.get(h.id) ?? 0) < cfg.distance.minSizeRatio * largest;
      p.learns = this.learnFrom === null || this.learnFrom.has(h.id);
      out.set(h.id, p.update(pinchInputHand(h, this.opts.cfg), h.status, t, aspect));
    }
    for (const id of [...this.hands.keys()]) if (!seen.has(id)) this.hands.delete(id);
    return out;
  }

  /** The detector of one hand (for the dev view). */
  get(id: number): HandPinch | undefined {
    return this.hands.get(id);
  }

  reset(): void {
    this.hands.clear();
  }
}

/**
 * Two tracked hands of a similar size (one player) can't both be left or
 * both be right. When both carry the same confident label, the one on the
 * wrong side of the image is read as the other hand (QA-1 F4: 45–56% of
 * two-hand frames in two laptop sessions). Returns that hand's id, or null.
 * More than two hands, or a second person in view (the caller): nothing.
 */
export function sameLabelFix(hands: readonly PinchInput[], cfg = GESTURES.pinch): number | null {
  const o = cfg.orientation;
  if (!o.enabled || !o.sameLabel) return null;
  const tracked = hands.filter((h) => h.status === 'tracked');
  if (tracked.length !== 2) return null;
  const [a, b] = tracked as [PinchInput, PinchInput];
  const ha = pinchInputHand(a, cfg);
  const hb = pinchInputHand(b, cfg);
  // Only two real hands of one player: a phantom copy (much smaller) says nothing about the real hand's label.
  const sa = boxSize(ha);
  const sb = boxSize(hb);
  if (!(Math.min(sa, sb) >= 0.5 * Math.max(sa, sb))) return null;
  const la = ha.handedness;
  const lb = hb.handedness;
  if (la.label !== lb.label || la.score < o.voteScore || lb.score < o.voteScore) return null;
  // Which one is wrong: by position, not by score (QA round 2: the lower score was the wrong hand only 9 of 16
  // times). In the camera image (landmarks are never mirrored), MediaPipe's "Left" hand is the one with the larger
  // x: 705 of 705, 1926 of 1933 and 1315 of 1316 two-hand frames with different labels. Hands closer than
  // `sameLabelApart` (crossing or overlapping) are left alone.
  const xa = meanX(ha);
  const xb = meanX(hb);
  if (Math.abs(xa - xb) < o.sameLabelApart) return null;
  const [leftOne, rightOne] = xa > xb ? [a, b] : [b, a];
  return la.label === 'Left' ? rightOne.id : leftOne.id;
}

const meanX = (h: HandFrame): number => h.landmarks.reduce((s, p) => s + p.x, 0) / Math.max(1, h.landmarks.length);

/** Diagonal of a hand's landmark box in the image (normalised units). */
function boxSize(h: HandFrame): number {
  const xs = h.landmarks.map((p) => p.x);
  const ys = h.landmarks.map((p) => p.y);
  return Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
}

function withOtherLabel(h: PinchInput): PinchInput {
  const swap = (f: HandFrame): HandFrame => ({ ...f, handedness: { ...f.handedness, label: f.handedness.label === 'Left' ? 'Right' : 'Left' } });
  return { ...h, hand: swap(h.hand), ...(h.contact ? { contact: swap(h.contact) } : {}) };
}

/** Where a pinch holds the string: the midpoint of the thumb tip and the pinching fingertip (image coordinates). */
export function pinchPoint(hand: HandFrame, f: Finger): { x: number; y: number } {
  const a = hand.landmarks[LM.THUMB_TIP]!;
  const b = hand.landmarks[TIP[f]]!;
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}
