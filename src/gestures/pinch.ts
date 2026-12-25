/**
 * Pinch detection (PLAN.md, Gesture system: Pinch detection). Pure.
 *
 * On every frame the learned classifier (pinchModel.ts) gives each finger a
 * score, 0..1: the probability that the thumb touches it, from hand-local
 * features (pinchFeatures.ts). Every distance is relative to the hand's own
 * size, so the same pinch reads the same near or far, palm-on or side-on.
 *
 * Temporal rules on top:
 * - A pinch starts when the best finger's score reaches `on` and beats the
 *   next finger by `margin` (so index and middle never flicker, and two
 *   fingers touching alike start nothing), and the same finger stays best for
 *   2 processed frames and at least `stableMs` (not sluggish at 30 fps, not
 *   jumpy at 8 fps). In picker mode the index starts by its distance to the
 *   thumb instead, gated by the classifier.
 * - Side-on, where the 3D landmarks often put touching fingers apart, a score that stays sure starts it too, later.
 * - It ends only when the fingers have clearly opened (`release`; sooner when they are wide apart), so one odd
 *   frame, a neighbouring finger or a turn of the hand never drops it.
 * - Fast motion: no new pinch starts while the hand moves faster than
 *   `fastHandSizesPerS` (blur makes fake pinches). A held one stays held.
 * - Coasting (tracking/coasting.ts): a coasting hand is uncertain, so no new
 *   pinch starts from it, and a held pinch is kept until the hand is really
 *   gone.
 * - A fist (all fingertips folded in) never starts a pinch and ends a held one.
 * - A hand cut off at the image edge (`cutOff`), where MediaPipe guesses the
 *   fingers, is not read at all: a held pinch and pointing are kept for
 *   `holdMs`, then end, and nothing starts. A hand whose wrist and palm are
 *   out but whose fingertips are in view is read as usual.
 * - Pointing (point.ts: index straight, the others curled, thumb off the
 *   index) means "play", not "choose": while a hand points, its index score
 *   is forced to zero and no new pinch starts (nor while the hand is close to
 *   the point shape, so a hand closing into a point never passes through a
 *   pinch).
 */
import { FINGERS, type Finger } from '../model/instruments';
import type { HandStatus } from '../tracking/coasting';
import { LM, type HandFrame, type Point3 } from '../tracking/types';
import { GESTURES } from './config';
import { HandPoseTracker, d2, type Facing } from './handPose';
import { PointDetector } from './point';
import { PinchFeatureTracker } from './pinchFeatures';
import { PINCH_MODEL, fingerScores, predict, type PinchModel } from './pinchModel';
import { TIP, segDist2, segDist3 } from './fingerGeometry';
import { applyCalibration, type PinchCalibration } from './calibration';
import { DistanceSelfCalibration } from './selfCalibration';
import { landmarksOutside, tipsOutside } from '../tracking/handBox';

export { TIP };

const d3 = (a: Point3 | undefined, b: Point3 | undefined) => (a && b ? Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) : Infinity);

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
  /** Pinch score of each finger, 0..1. */
  scores: Readonly<Record<Finger, number>>;
  /** The best-scoring finger right now (even below the threshold), or null. */
  best: Finger | null;
  /** A finger that has passed the threshold and is waiting out the stable time, and since when. */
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
  /** The hand is cut off at the image edge (GESTURES.pinch.cutOff): not read, and what it held ends after a moment. */
  cutOff: boolean;
}

export interface PinchOptions {
  cfg?: typeof GESTURES.pinch;
  pointCfg?: typeof GESTURES.point;
  /** The classifier; default: the bundled one. */
  model?: PinchModel;
  calibration?: PinchCalibration | null;
  /** Picker mode: the index starts by the distance rule (GESTURES.pinch.distance); otherwise the classifier only. */
  picker?: boolean;
  /** Shared self-calibration of the distance start (one per player); default: none (the shipped level). */
  selfCal?: DistanceSelfCalibration | null;
}

/** Start and release levels, before calibration. */
export function baseThresholds(cfg = GESTURES.pinch): { on: number; off: number } {
  return { on: cfg.model.on, off: cfg.model.off };
}

const ZERO: Record<Finger, number> = { index: 0, middle: 0, ring: 0, pinky: 0 };

/** Frames further apart than this count as this long, ms: evidence needs frames, not only time. */
const MAX_STEP_MS = 130;
const mix = (a: number, b: number, k: number) => a + (b - a) * Math.min(1, Math.max(0, k));

/** Pinch state of one hand. */
export class HandPinch {
  private readonly pose: HandPoseTracker;
  /** The hand was coasting (lost) since its last tracked frame. */
  private wasCoasting = false;
  private readonly point: PointDetector;
  private readonly features = new PinchFeatureTracker();
  private readonly cfg: typeof GESTURES.pinch;
  private readonly model: PinchModel;
  private readonly th: Record<Finger, { on: number; off: number }>;
  private lastPalm: { x: number; y: number; t: number } | null = null;
  private speed = 0;
  private pendingFrames = 0;
  /** Evidence for the pending finger, 0..1 (1 starts the pinch). */
  private proof = 0;
  private lastT = -Infinity;
  /** The finger this player's other hand is pinching with, or null (set by PinchTracker). */
  partner: Finger | null = null;
  private scores: Record<Finger, number> = { ...ZERO };
  private best: Finger | null = null;
  private pending: { finger: Finger; since: number } | null = null;
  private lowSince: number | null = null;
  /** Since when another finger has been clearly pinched while the held one reads low (the gap rule's switch). */
  private switchSince: number | null = null;
  private finger: Finger | null = null;
  private since: number | null = null;
  private serial = 0;
  /** The held pinch: how it started, its smallest gap, and the timers of its release conditions. */
  private byDistance = false;
  private minGap = Infinity;
  /** Smallest 3D gap of the held pair since the pinch started (hand sizes). */
  private minWorld = Infinity;
  private holdDs: number[] = [];
  private releaseSince: number | null = null;
  private openSince: number | null = null;
  /** Since when the fingers have been wide apart (GESTURES.pinch.release.wideImage). */
  private wideSince: number | null = null;
  /** Frames wide apart since. */
  private wideCount = 0;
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
  /** The classifier's "no pinch" probability on the last frame. */
  private pNone = 0;
  /** Start of the current spell of frames cut off at the image edge, or null. */
  private edgeSince: number | null = null;
  /** The classifier's input on the last tracked frame (FEATURE_NAMES order), for the decision log. */
  lastFeatures: Float64Array | null = null;

  constructor(opts: PinchOptions = {}) {
    const cfg = (this.cfg = opts.cfg ?? GESTURES.pinch);
    this.model = opts.model ?? PINCH_MODEL;
    this.th = Object.fromEntries(FINGERS.map((f) => [f, applyCalibration(baseThresholds(cfg), f, opts.calibration ?? null)])) as Record<
      Finger,
      { on: number; off: number }
    >;
    this.pose = new HandPoseTracker(cfg);
    this.point = new PointDetector(opts.pointCfg ?? GESTURES.point);
    this.picker = opts.picker ?? false;
    this.selfCal = opts.selfCal ?? null;
  }

  /** The distance start level now (self-calibrated, or the shipped value). */
  private get distanceOn(): number {
    return this.selfCal?.on ?? this.cfg.distance.on;
  }

  /** Ends the held pinch. */
  private release(): void {
    this.finger = null;
    this.since = null;
    this.lowSince = null;
    this.switchSince = null;
    this.byDistance = false;
    this.releaseSince = null;
    this.openSince = null;
    this.wideSince = null;
    this.slipping = false;
    this.weakSince = null;
    this.releasing = null;
    this.closedNow = false;
    this.holdDs = [];
  }

  /**
   * Cut off at the image edge: the frame is not read. Held pinch and pointing
   * are kept for `holdMs`, then end; nothing starts. Returns the state.
   */
  private cutOff(t: number): PinchState {
    this.edgeSince ??= t;
    this.pending = null;
    if (t - this.edgeSince >= this.cfg.cutOff.holdMs) {
      if (this.finger) this.release();
      this.point.reset();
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
    if (tipsOutside(hand) >= this.cfg.cutOff.tips || landmarksOutside(hand) >= this.cfg.cutOff.outside) return this.cutOff(t);
    this.edgeSince = null;

    const pose = this.pose.update(hand, aspect, t);
    if (!(pose.size > 0) || !(pose.scale > 0)) return this.state;
    this.updateSpeed(hand, pose.scale * pose.size, aspect, t);
    this.lastFeatures = this.features.update(hand, pose, aspect, t);
    const probs = predict(this.model, this.lastFeatures);
    const pointing = this.point.update(hand, pose, aspect, t, this.finger === null);
    this.scores = fingerScores(probs);
    if (pointing) this.scores.index = 0;
    const ranked = [...FINGERS].sort((a, b) => this.scores[b] - this.scores[a]);
    const top = ranked[0]!;
    this.best = this.scores[top] > 0 ? top : null;
    this.pNone = probs.none;
    const l = hand.landmarks;
    this.dIndex = d2(l[LM.THUMB_TIP]!, l[LM.INDEX_TIP]!, aspect) / pose.scale / pose.size;

    const fist = isFist(hand);
    if (this.finger) return this.holdPinch(hand, pose, aspect, t, fist);

    // Pointing (or nearly: the hand is closing into the point shape, with the thumb away from every fingertip):
    // play, not choose. No pinch starts.
    if (pointing || this.point.near) {
      this.pending = null;
      return this.state;
    }
    // Not held: evidence for a finger builds up over the frames, faster the surer it is, and drains when a frame
    // says otherwise. Never while the hand moves fast, or in a fist.
    const dt = Math.min(MAX_STEP_MS, Math.max(0, t - this.lastT));
    this.lastT = t;
    const ev = !fist && this.speed <= this.cfg.fastHandSizesPerS ? this.evidence(hand, pose.orientation === 'side', ranked) : null;
    if (this.picker && this.learns && !this.smallCopy && !ev && !this.pending) this.selfCal?.openFrame(this.dIndex, this.speed, pose.orientation);
    if (!ev) {
      this.proof -= (dt * this.cfg.evidence.drain) / this.cfg.stableMs;
      if (this.proof <= 0) this.pending = null;
      return this.state;
    }
    if (this.pending?.finger !== ev.finger) {
      this.pending = { finger: ev.finger, since: t };
      this.pendingFrames = 0;
      this.proof = 0;
    }
    this.pendingFrames++;
    // The first frame is where it begins; the time counts from there.
    if (this.pendingFrames > 1) this.proof += dt / ev.needMs;
    if (this.pendingFrames >= this.cfg.stableFrames && this.proof >= 1 - 1e-6) {
      this.finger = ev.finger;
      this.since = t;
      this.serial++;
      this.pending = null;
      this.proof = 0;
      const gaps = pairGaps(hand, ev.finger, pose, aspect);
      this.byDistance = ev.byDistance;
      this.minGap = ev.byDistance ? this.dIndex : gaps.image;
      this.minWorld = gaps.world;
      this.holdDs = ev.byDistance ? [this.dIndex] : [];
      this.closedNow = true;
    }
    return this.state;
  }

  /**
   * What this frame says for a pinch: the finger, and how long evidence this strong must last. Null: nothing.
   * `ranked`: the fingers, best score first.
   */
  private evidence(hand: HandFrame, side: boolean, ranked: readonly Finger[]): { finger: Finger; needMs: number; byDistance: boolean } | null {
    const { evidence: e, partner: mate, distance, depth, model, stableMs } = this.cfg;
    // The other hand is already pinching: this one closing is very likely a pinch too.
    const ease = this.partner ? mate.ease : 1;
    // Picker mode: the index starts by the thumb–index distance in the picture, gated by the classifier seeing some
    // contact (so overlap in the picture alone never starts a pinch); the other fingers by the classifier.
    // A small hand (`smallCopy`: under half the largest in view, e.g. a player behind someone nearer the camera) has
    // no distance start, so its index starts by the classifier, with the depth check (QA round 2, gestures F10).
    const byDistance = this.picker && !this.smallCopy;
    if (byDistance) {
      const some = FINGERS.reduce((a, f) => a + this.scores[f], 0);
      if (this.dIndex <= this.distanceOn && some >= distance.gate * ease) return { finger: 'index', needMs: this.dIndex <= 0.6 * this.distanceOn ? e.sureMs : stableMs, byDistance: true };
    }
    const adj = (f: Finger) => this.scores[f] + (f === this.partner ? mate.sameFinger : 0);
    const [top, next] = this.partner ? [...ranked].sort((a, b) => adj(b) - adj(a)) : ranked;
    if (byDistance && top === 'index') return null;
    // The score as if on its own: levels shrink by `ease`, and side-on ring and pinky need a little more.
    const q = (adj(top!) - (side ? depth.sideOnBoost[top!] : 0)) / ease + model.on - this.th[top!].on;
    if (q < e.faint) return null;
    // Too far apart in 3D. Side-on that depth is poor (real ring and pinky pinches read up to 1.3), so there a score
    // that stays sure is believed after all, only later.
    const apart = depthGap(hand, top!) > (side ? depth.sideMax : depth.max)[top!] * (this.partner ? mate.depth : 1);
    if (apart && !(side && this.scores[top!] >= depth.sideSure)) return null;
    if (adj(top!) - adj(next!) < (q >= model.on ? model.margin * ease : e.faintMargin)) return null;
    const needMs = q >= model.on ? mix(stableMs, e.sureMs, (q - model.on) / (e.sure - model.on)) : mix(e.faintMs, stableMs, (q - e.faint) / (model.on - e.faint));
    return { finger: top!, needMs: apart ? Math.max(needMs, depth.sideSureMs) : needMs, byDistance: false };
  }

  /**
   * Forgiving release (GESTURES.pinch.release). Ends the held
   * pinch only when the fingers are clearly open in the picture and the
   * classifier agrees, for `holdMs`; or a fist for `holdMs`; or, as a
   * safety, the classifier sure of "no pinch" for `maxLowMs`. A distance
   * pinch also ends when it stays open `openLongMs`.
   */
  private holdPinch(hand: HandFrame, pose: { size: number; scale: number }, aspect: number, t: number, fist: boolean): PinchState {
    const r = this.cfg.release;
    const f = this.finger!;
    this.pending = null;
    const gaps = pairGaps(hand, f, pose, aspect);
    const g = this.byDistance ? this.dIndex : gaps.image;
    const lowScore = this.scores[f] < this.th[f].off;
    // Side-on, the thumb can hide the contact: the picture shows a gap while the 3D gap is still closed. That is
    // not an opening unless the classifier is fairly sure there is no pinch.
    this.minWorld = Math.min(this.minWorld, gaps.world);
    const shut3d = gaps.world - this.minWorld < r.openWorld && this.pNone < r.noneOpen;
    this.minGap = Math.min(this.minGap, g);
    this.closedNow = g <= this.minGap + r.closedWithin;
    // Self-calibration learns the touching distance from closed frames only (not the opening ones; QA round 2, F9).
    if (this.byDistance && this.closedNow) this.holdDs.push(g);
    let opening: boolean;
    let sure: boolean;
    if (this.byDistance) {
      const open = !shut3d && g >= this.cfg.distance.off;
      this.openSince = open ? (this.openSince ?? t) : null;
      opening = open && lowScore;
      // Safety (QA round 2, gestures F12): sure of "no pinch", or not closed with the index score low, for `maxLowMs`.
      sure = this.pNone >= r.sureNone || (!this.closedNow && lowScore);
    } else {
      opening = !shut3d && lowScore && (g - this.minGap >= r.openImage || this.pNone >= r.noneOpen);
      sure = lowScore;
    }
    // A fist ends the pinch only once the pinched gap is no longer closed: a tight back-on pinch with the other
    // fingers curled reads as a fist (QA round 2, gestures F7).
    // Fingers wide apart, in the picture and in 3D, need no long proof: the classifier is slow to follow an opening
    // hand (200 to 400 ms in play), and only has to stop being sure of the pinch.
    const wide = g - this.minGap >= r.wideImage && gaps.world - this.minWorld >= r.wideWorld && this.scores[f] < r.wideScore && this.pNone >= r.wideNone;
    if (!wide) this.wideSince = null;
    else if (this.wideSince === null) {
      this.wideSince = t;
      this.wideCount = 1;
    } else this.wideCount++;
    const wideForGood = this.wideCount >= r.wideFrames || g - this.minGap >= r.wideSure;
    const releasingNow = (fist && !this.closedNow) || opening || wide;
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
      (this.wideSince !== null && wideForGood && t - this.wideSince >= r.wideMs) ||
      (this.openSince !== null && t - this.openSince >= r.openLongMs) ||
      (this.lowSince !== null && t - this.lowSince >= r.maxLowMs);
    this.releasing = this.releaseSince !== null ? Math.min(1, (t - this.releaseSince) / r.holdMs) : null;
    // "Letting go" feedback (QA round 2, gestures F8): while the release rule runs, or for a distance pinch whose gap
    // has stayed half open for `holdMs`. A classifier pinch reading low (common side-on, held through) is not shown:
    // 1–2-frame spells made the ring blink during steady holds.
    const weak = this.byDistance && g >= (this.distanceOn + this.cfg.distance.off) / 2;
    this.weakSince = weak ? (this.weakSince ?? t) : null;
    this.slipping = releasingNow || (this.weakSince !== null && t - this.weakSince >= r.holdMs);
    if (due) {
      if (this.byDistance && this.learns && !this.smallCopy) this.selfCal?.pinchEnded(this.holdDs, t - (this.since ?? t), fist);
      this.release();
    }
    return this.state;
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
      scores: { ...this.scores },
      best: this.best,
      pending: this.pending ? { ...this.pending } : null,
      facing: p.facing,
      orientation: p.orientation,
      pointing: this.point.active,
      thresholds: this.th,
      speed: this.speed,
      distance: this.dIndex,
      closeness: Number.isFinite(this.dIndex) ? Math.max(0, Math.min(1, (0.6 - this.dIndex) / (0.6 - this.distanceOn))) : 0,
      byDistance: this.byDistance,
      slipping: this.finger !== null && this.slipping,
      releasing: this.finger !== null ? this.releasing : null,
      closed: this.finger !== null && this.closedNow,
      cutOff: this.edgeSince !== null,
    };
  }
}

/** Thumb tip to a finger's end bone, in the image and in 3D, in hand sizes. */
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

/** The landmarks the detectors read: the lightly smoothed ones, without the display smoothing's lag. */
export const pinchInputHand = (h: { hand: HandFrame; contact?: HandFrame }): HandFrame => h.contact ?? h.hand;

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
    const flip = onePerson ? sameLabelFix(hands, cfg, aspect) : null;
    // A hand much smaller than the largest one in view is most often a phantom copy (or someone far behind): the
    // distance rule does not start pinches on it (Round 3: most phone false pinches in picker mode).
    const sizes = new Map(hands.map((h) => [h.id, boxSize(pinchInputHand(h), aspect)]));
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
      // One person's other hand, seen now and about as large (never a phantom copy), already pinching.
      const mate = onePerson && hands.length === 2 ? hands.find((o) => o.id !== h.id && o.status === 'tracked' && !p.smallCopy && (sizes.get(o.id) ?? 0) >= cfg.distance.minSizeRatio * largest) : undefined;
      p.partner = (mate && this.hands.get(mate.id)?.state.finger) ?? null;
      out.set(h.id, p.update(pinchInputHand(h), h.status, t, aspect));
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
export function sameLabelFix(hands: readonly PinchInput[], cfg = GESTURES.pinch, aspect = 16 / 9): number | null {
  const o = cfg.orientation;
  const tracked = hands.filter((h) => h.status === 'tracked');
  if (tracked.length !== 2) return null;
  const [a, b] = tracked as [PinchInput, PinchInput];
  const ha = pinchInputHand(a);
  const hb = pinchInputHand(b);
  // Only two real hands of one player: a phantom copy (much smaller) says nothing about the real hand's label.
  const sa = boxSize(ha, aspect);
  const sb = boxSize(hb, aspect);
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

/** Diagonal of a hand's landmark box in the image (image heights). */
function boxSize(h: HandFrame, aspect: number): number {
  const xs = h.landmarks.map((p) => p.x);
  const ys = h.landmarks.map((p) => p.y);
  return Math.hypot((Math.max(...xs) - Math.min(...xs)) * aspect, Math.max(...ys) - Math.min(...ys));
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
