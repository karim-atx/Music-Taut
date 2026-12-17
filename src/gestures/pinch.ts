/**
 * Pinch detection (PLAN.md, Gesture system: Pinch detection). Pure.
 *
 * Each finger gets a pinch score, 0..1, from several signals weighted by the
 * hand's orientation (pinchScore.ts, handPose.ts). Every distance is
 * relative to the hand's own size, so the same pinch reads the same near or
 * far, palm-on or side-on.
 *
 * - A pinch starts when the best finger's score reaches `on` and beats the
 *   next finger by `margin` (so index and middle never flicker), and the same
 *   finger stays best for 120 ms.
 * - It is released when that finger's score stays below `off` for 80 ms.
 *   `on` and `off` are apart (hysteresis), and lower for ring and pinky.
 * - Simple mode (Phase 1a): one finger at a time. Two fingers scoring alike
 *   (a multi-finger touch) fail the margin, so no pinch starts; a finger
 *   already pinching stays pinched while it scores above `off`.
 * - Coasting (tracking/coasting.ts): a coasting hand is uncertain, so no new
 *   pinch starts from it, and a held pinch is kept until the hand is really
 *   gone.
 * - A fist (all fingertips folded in) never starts a pinch and ends a held one.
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
import { HandPoseTracker, type Facing } from './handPose';
import { PointDetector } from './point';
import { MotionSignal, TIP, combine, gap, staticSignals, thresholds, weightsFor, type Signals } from './pinchScore';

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
}

const ZERO: Record<Finger, number> = { index: 0, middle: 0, ring: 0, pinky: 0 };

/** Pinch state of one hand. */
export class HandPinch {
  private readonly pose: HandPoseTracker;
  private readonly motion: Record<Finger, MotionSignal>;
  private readonly touching = new Set<Finger>();
  private readonly point: PointDetector;
  private scores: Record<Finger, number> = { ...ZERO };
  private best: Finger | null = null;
  private pending: { finger: Finger; since: number } | null = null;
  private lowSince: number | null = null;
  private finger: Finger | null = null;
  private since: number | null = null;
  private serial = 0;
  /** Shape of the point pose on the last frame (dev view, tests). */
  get pointShape() {
    return this.point.shape;
  }
  /** Last signals per finger (for the dev view and the tests). */
  signals: Partial<Record<Finger, Signals>> = {};

  constructor(private readonly cfg = GESTURES.pinch, pointCfg = GESTURES.point) {
    this.pose = new HandPoseTracker(cfg);
    this.point = new PointDetector(pointCfg);
    this.motion = { index: new MotionSignal(cfg), middle: new MotionSignal(cfg), ring: new MotionSignal(cfg), pinky: new MotionSignal(cfg) };
  }

  /** `aspect`: camera image width / height (the image landmarks are normalised separately in x and y). */
  update(hand: HandFrame, status: HandStatus, t: number, aspect = 16 / 9): PinchState {
    // Coasting: nothing changes; a held pinch stays held, and nothing new starts.
    if (status !== 'tracked') return this.state;

    const pose = this.pose.update(hand, aspect);
    if (!(pose.size > 0) || !(pose.scale > 0)) return this.state;
    const w = weightsFor(pose.facing, this.cfg);
    const pointing = this.point.update(hand, pose, aspect, t, this.finger === null);
    for (const f of FINGERS) {
      const s = { ...staticSignals(hand, f, pose, aspect, this.cfg), motion: this.motion[f].update(gap(hand, f, pose, aspect), t) };
      this.signals[f] = s;
      this.scores[f] = pointing && f === 'index' ? 0 : combine(s, w);
      const th = thresholds(f, this.cfg);
      if (this.touching.has(f)) {
        if (this.scores[f] < th.off) this.touching.delete(f);
      } else if (this.scores[f] >= th.on) this.touching.add(f);
    }
    const ranked = [...FINGERS].sort((a, b) => this.scores[b] - this.scores[a]);
    const top = ranked[0]!;
    this.best = this.scores[top] > 0 ? top : null;

    const fist = isFist(hand);
    if (this.finger) {
      // Held: release once the score stays below `off` (or the hand is a fist) for releaseMs.
      if (fist || this.scores[this.finger] < thresholds(this.finger, this.cfg).off) {
        this.lowSince ??= t;
        if (t - this.lowSince >= this.cfg.releaseMs) {
          this.finger = null;
          this.since = null;
          this.lowSince = null;
        }
      } else this.lowSince = null;
      this.pending = null;
      return this.state;
    }

    // Pointing (or nearly: the hand is closing into the point shape): play, not choose. Nothing is touching and no pinch starts.
    if (pointing || this.point.near) {
      this.touching.clear();
      this.pending = null;
      return this.state;
    }

    // Not held: the best finger must clear `on`, beat the next by `margin`, and stay best for stableMs.
    const clear =
      this.scores[top] >= thresholds(top, this.cfg).on && this.scores[top] - this.scores[ranked[1]!] >= this.cfg.margin && !fist;
    if (!clear) this.pending = null;
    else if (!this.pending || this.pending.finger !== top) this.pending = { finger: top, since: t };
    else if (t - this.pending.since >= this.cfg.stableMs) {
      this.finger = top;
      this.since = t;
      this.serial++;
      this.pending = null;
    }
    return this.state;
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
    };
  }
}

/** Pinch states for all hands, keyed by the hand's track id. A hand that is gone is dropped (its pinch released). */
export class PinchTracker {
  private hands = new Map<number, HandPinch>();

  update(hands: readonly { id: number; hand: HandFrame; status: HandStatus }[], t: number, aspect = 16 / 9): Map<number, PinchState> {
    const out = new Map<number, PinchState>();
    const seen = new Set<number>();
    for (const h of hands) {
      seen.add(h.id);
      let p = this.hands.get(h.id);
      if (!p) {
        p = new HandPinch();
        this.hands.set(h.id, p);
      }
      out.set(h.id, p.update(h.hand, h.status, t, aspect));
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

/** Where a pinch holds the string: the midpoint of the thumb tip and the pinching fingertip (image coordinates). */
export function pinchPoint(hand: HandFrame, f: Finger): { x: number; y: number } {
  const a = hand.landmarks[LM.THUMB_TIP]!;
  const b = hand.landmarks[TIP[f]]!;
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}
