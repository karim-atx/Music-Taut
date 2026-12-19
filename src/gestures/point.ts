/**
 * The point pose: the index finger held straight out as a pick for
 * plucking (PLAN.md, Gesture system: Pointing). Pure.
 *
 * Gesture grammar: a pinch (thumb touching a finger) chooses the instrument
 * and makes a string; a point is "play". So while a hand points, its index
 * pinch score is forced to zero and no new pinch can start, and its index
 * fingertip plucks with the most sensitive setting (pluck.ts).
 *
 * A hand points when, in world landmarks (so it works at any hand angle):
 * - the index is straight: little bend at its two finger joints and at the
 *   knuckle (MediaPipe reads a straight finger as 30–45° at its most bent
 *   joint, so the limit is not 0);
 * - middle, ring and pinky are curled: their total bend over three joints is
 *   large on average, each is clearly bent, and they bend much more than the
 *   index (half-bent fingers would collide with a middle-finger pinch, where
 *   the index stays straight);
 * - the thumb is not touching any fingertip (if it clearly touches one, that
 *   is a pinch of that finger, and the pinch wins);
 * - the thumb is not touching the index: the thumb tip is away from the
 *   index between its middle joint and tip, in 3D or in the image (side-on
 *   the thumb overlaps the index in the image without touching it). The
 *   thumb may rest on the curled middle finger, as it does in a natural point.
 * Entering needs the strict limits for `enterMs`; leaving needs the loose
 * limits to fail for `exitMs`, so the pose does not flicker. On frames whose
 * landmarks are not trusted (fingers hidden; pinch.ts decides, see
 * GESTURES.pinch.uncertain) pointing does not end, for a short time.
 */
import { LM, type HandFrame } from '../tracking/types';
import { GESTURES } from './config';
import type { HandPoseState } from './handPose';
import { bend, gap, segDist2, segDist3 } from './pinchScore';

export interface PointShape {
  /** Largest bend at the index's two finger joints, degrees. */
  indexBend: number;
  /** Bend at the index knuckle, degrees. */
  indexKnuckle: number;
  /** Total bend (knuckle + two joints) of middle, ring and pinky, degrees. */
  others: [number, number, number];
  /** Total bend (knuckle + two joints) of the index, degrees. */
  indexTotal: number;
  /** Thumb tip to the index (middle joint to tip), in hand sizes (larger of 3D and image: touching needs both close). */
  thumbGap: number;
  /** Thumb tip to the nearest of the middle, ring and pinky tips, in hand sizes (smaller of 3D and image). */
  tipGap: number;
}

const OTHERS = [LM.MIDDLE_MCP, LM.RING_MCP, LM.PINKY_MCP] as const;

export function pointShape(hand: HandFrame, pose: HandPoseState, aspect: number): PointShape {
  const w = hand.worldLandmarks;
  const l = hand.landmarks;
  const total = (mcp: number) => bend(w[LM.WRIST]!, w[mcp]!, w[mcp + 1]!) + bend(w[mcp]!, w[mcp + 1]!, w[mcp + 2]!) + bend(w[mcp + 1]!, w[mcp + 2]!, w[mcp + 3]!);
  const H = pose.size;
  const world = segDist3(w[LM.THUMB_TIP]!, w[6]!, w[LM.INDEX_TIP]!) / H;
  const image = segDist2(l[LM.THUMB_TIP]!, l[6]!, l[LM.INDEX_TIP]!, aspect) / pose.scale / H;
  return {
    indexBend: Math.max(bend(w[5]!, w[6]!, w[7]!), bend(w[6]!, w[7]!, w[8]!)),
    indexKnuckle: bend(w[LM.WRIST]!, w[5]!, w[6]!),
    indexTotal: total(LM.INDEX_MCP),
    others: OTHERS.map(total) as [number, number, number],
    // Touching needs both close: side-on, the thumb overlaps the index in the image without touching it.
    thumbGap: Math.max(world, image),
    tipGap: Math.min(gap(hand, 'middle', pose, aspect), gap(hand, 'ring', pose, aspect), gap(hand, 'pinky', pose, aspect)),
  };
}

export interface PointLimits {
  /** The index's most bent finger joint below this, degrees. */
  indexBendDeg: number;
  /** The index knuckle bend below this, degrees. */
  knuckleDeg: number;
  /** Mean total bend of middle, ring and pinky at least this, degrees. */
  othersMeanDeg: number;
  /** Each of them at least this, degrees. */
  othersMinDeg: number;
  /** Their mean bends at least this much more than the index, degrees. */
  othersMoreDeg: number;
  /** Thumb tip at least this far from the index, hand sizes. */
  thumbGap: number;
  /** Thumb tip at least this far from the other fingertips, hand sizes. */
  tipGap: number;
}

export function isPointShape(s: PointShape, lim: PointLimits): boolean {
  const mean = (s.others[0] + s.others[1] + s.others[2]) / 3;
  return (
    s.indexBend < lim.indexBendDeg &&
    s.indexKnuckle < lim.knuckleDeg &&
    mean >= lim.othersMeanDeg &&
    Math.min(...s.others) >= lim.othersMinDeg &&
    mean - s.indexTotal >= lim.othersMoreDeg &&
    s.thumbGap >= lim.thumbGap &&
    s.tipGap >= lim.tipGap
  );
}

/** Point pose of one hand, with hysteresis in shape and time. */
export class PointDetector {
  private pointing = false;
  private since: number | null = null;
  shape: PointShape | null = null;
  /** The hand is in (or close to) the point shape: within the loose limits. No new pinch should start. */
  near = false;

  constructor(private readonly cfg = GESTURES.point) {}

  get active(): boolean {
    return this.pointing;
  }

  /**
   * `allowed`: false while a pinch is held (a held pinch is never a point).
   * `hold`: this frame's landmarks are not trusted (fingers hidden: see
   * GESTURES.pinch.uncertain): pointing does not end (its exit timer starts
   * over, so the usual rule applies from the next trusted frame). Starting
   * follows the usual rule.
   */
  update(hand: HandFrame, pose: HandPoseState, aspect: number, t: number, allowed = true, hold = false): boolean {
    if (!allowed) {
      this.pointing = false;
      this.since = null;
      this.near = false;
      return false;
    }
    this.shape = pointShape(hand, pose, aspect);
    this.near = isPointShape(this.shape, this.cfg.stay);
    if (hold && this.pointing) {
      this.since = null;
      // Keep holding off pinches while pointing: a hidden-finger frame must not let one start.
      this.near = true;
      return true;
    }
    const ok = isPointShape(this.shape, this.pointing ? this.cfg.stay : this.cfg.enter);
    if (ok === this.pointing) this.since = null;
    else {
      this.since ??= t;
      if (t - this.since >= (this.pointing ? this.cfg.exitMs : this.cfg.enterMs)) {
        this.pointing = ok;
        this.since = null;
      }
    }
    return this.pointing;
  }

  reset(): void {
    this.pointing = false;
    this.since = null;
    this.near = false;
  }
}
