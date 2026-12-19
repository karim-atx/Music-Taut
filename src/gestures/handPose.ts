/**
 * Hand orientation and hand size, for pinch detection (PLAN.md, Gesture
 * system: Pinch detection). Pure.
 *
 * Orientation: the palm normal from the world landmarks (wrist, index
 * knuckle, pinky knuckle). Its depth part says how much the palm (or the
 * back of the hand) faces the camera. Telling palm from back needs to know
 * whether it is a left or a right hand: this is the one place Taut uses
 * MediaPipe's left/right label (an agreed exception, see PLAN.md). The label
 * is combined with the image's own orientation, and both flip together when
 * the image is mirrored, so the result does not depend on mirroring. The
 * label is smoothed per tracked hand, so one wrong frame cannot flip it.
 *
 * Round 3 (QA-1 F4: in some sessions MediaPipe gave a wrong left/right label
 * on 24–32% of frames, and a skeleton showing the other face on 17–20%):
 * - Label lock (`GESTURES.pinch.orientation`): once a hand has had `lockFrames`
 *   confident labels (score ≥ `lockScore`) in a row, its left/right is locked;
 *   it changes only after `unlockMs` of confident contrary labels (labels
 *   under `voteScore` neither count against the lock nor reset that timer).
 *   Before a lock, the running vote decides, as before.
 * - No palm↔back jump: a change straight from palm to back (or back to palm)
 *   without the hand reading side-on within `jumpSideMs` is reported as
 *   side-on, unsure (`flipPending`), until the new face has lasted
 *   `jumpHoldMs`; then it is believed. A real turn passes through side-on; a
 *   flipped skeleton does not. (Round 3 first held the old face; QA round 2
 *   found that wrong on real fast turns, so neither face is trusted now.)
 * - Two hands of one player with the same label: see PinchTracker.
 *
 * Hand size: rigid bones only, so it does not change when the hand turns.
 * - World size: mean length of wrist→index knuckle, wrist→middle knuckle,
 *   wrist→pinky knuckle and index knuckle→pinky knuckle (metres).
 * - Image scale: image units per metre, from the least foreshortened of
 *   several rigid bones (a bone can only look shorter when it turns away,
 *   never longer), so some bone always gives the true scale.
 * Both go through a running median per hand.
 */
import { LM, type HandFrame, type Point3 } from '../tracking/types';
import { GESTURES } from './config';

export type Facing = 'palm' | 'side' | 'back';

type V3 = [number, number, number];
const sub = (a: Point3, b: Point3): V3 => [a.x - b.x, a.y - b.y, a.z - b.z];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const d3 = (a: Point3, b: Point3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** Image coordinates are normalised separately in x and y; multiply x by width/height to make them square. */
export const d2 = (a: Point3, b: Point3, aspect: number) => Math.hypot((a.x - b.x) * aspect, a.y - b.y);

/** Unit palm normal from the world landmarks (wrist, index knuckle, pinky knuckle). */
export function palmNormal(hand: HandFrame): V3 {
  const w = hand.worldLandmarks;
  const n = cross(sub(w[LM.INDEX_MCP]!, w[LM.WRIST]!), sub(w[LM.PINKY_MCP]!, w[LM.WRIST]!));
  const l = norm(n) || 1;
  return [n[0] / l, n[1] / l, n[2] / l];
}

/** Sign of the palm triangle's turn in the image: flips between palm and back for the same hand. */
export function imageTurn(hand: HandFrame, aspect: number): number {
  const l = hand.landmarks;
  const ax = (l[LM.INDEX_MCP]!.x - l[LM.WRIST]!.x) * aspect;
  const ay = l[LM.INDEX_MCP]!.y - l[LM.WRIST]!.y;
  const bx = (l[LM.PINKY_MCP]!.x - l[LM.WRIST]!.x) * aspect;
  const by = l[LM.PINKY_MCP]!.y - l[LM.WRIST]!.y;
  return ax * by - ay * bx;
}

/**
 * How much the hand faces the camera: +1 palm straight at the camera, −1 the
 * back straight at it, 0 side-on. `labelSign`: +1 for a hand MediaPipe calls
 * "Left", −1 for "Right" (measured on the recorded fixtures: palm-facing
 * "Right" hands have the normal pointing at −z, "Left" hands at +z).
 * The size comes from the world normal's depth part; the sign from the image
 * (more reliable than learned depth), falling back to the world sign.
 */
export function facingValue(hand: HandFrame, aspect: number, labelSign: number): number {
  const nz = palmNormal(hand)[2];
  const turn = imageTurn(hand, aspect);
  const sign = turn !== 0 ? Math.sign(turn) : Math.sign(nz);
  return labelSign * sign * Math.abs(nz);
}

/** Palm, side-on or back, with hysteresis so it does not flicker at the edge. */
export function classifyFacing(facing: number, previous: Facing | null, cfg = GESTURES.pinch): Facing {
  const edge = (prevIsFacing: boolean) => cfg.facingPalm + (prevIsFacing ? -cfg.facingBand : cfg.facingBand);
  const wasFacing = previous === 'palm' || previous === 'back';
  if (Math.abs(facing) >= edge(wasFacing)) return facing > 0 ? 'palm' : 'back';
  return 'side';
}

/** World hand size in metres: mean of four rigid palm bones. */
export function worldHandSize(hand: HandFrame): number {
  const w = hand.worldLandmarks;
  return (
    (d3(w[LM.WRIST]!, w[LM.INDEX_MCP]!) +
      d3(w[LM.WRIST]!, w[LM.MIDDLE_MCP]!) +
      d3(w[LM.WRIST]!, w[LM.PINKY_MCP]!) +
      d3(w[LM.INDEX_MCP]!, w[LM.PINKY_MCP]!)) /
    4
  );
}

/** Rigid bones for the image scale: palm bones and the first bone of each finger and the thumb. */
const SCALE_BONES: readonly (readonly [number, number])[] = [
  [0, 5], [0, 9], [0, 17], [5, 17], [5, 9], [9, 13], [13, 17],
  [5, 6], [9, 10], [13, 14], [17, 18], [1, 2], [2, 3],
];

/** Image units (width-corrected) per metre, from the least foreshortened rigid bone. */
export function imageScale(hand: HandFrame, aspect: number): number {
  let best = 0;
  for (const [a, b] of SCALE_BONES) {
    const world = d3(hand.worldLandmarks[a]!, hand.worldLandmarks[b]!);
    if (world < 1e-4) continue;
    best = Math.max(best, d2(hand.landmarks[a]!, hand.landmarks[b]!, aspect) / world);
  }
  return best;
}

/** Median of the last `size` values. */
export class RunningMedian {
  private values: number[] = [];
  constructor(private readonly size: number) {}

  push(v: number): number {
    if (Number.isFinite(v) && v > 0) {
      this.values.push(v);
      if (this.values.length > this.size) this.values.shift();
    }
    return this.value;
  }

  get value(): number {
    if (!this.values.length) return NaN;
    const s = [...this.values].sort((a, b) => a - b);
    const m = s.length >> 1;
    return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
  }
}

export interface HandPoseState {
  /** +1 palm at the camera … 0 side-on … −1 back at the camera. */
  facing: number;
  orientation: Facing;
  /** World hand size, metres (running median). */
  size: number;
  /** Image units per metre (running median). */
  scale: number;
  /** +1 for a hand MediaPipe calls "Left", −1 for "Right" (a running vote, so one wrong label does not flip it). */
  labelSign: 1 | -1;
  /** A palm↔back change without passing side-on is waiting to be confirmed: the old face is reported, and no pinch starts. */
  flipPending: boolean;
}

/** Orientation and size of one tracked hand, smoothed over its frames. */
export class HandPoseTracker {
  private readonly size: RunningMedian;
  private readonly scale: RunningMedian;
  /** Running vote of the left/right label: > 0 means "Left". */
  private labelVote = 0;
  private kind: Facing | null = null;
  private last: HandPoseState = { facing: 0, orientation: 'side', size: NaN, scale: NaN, labelSign: 1, flipPending: false };
  /** Locked left/right (+1 Left, −1 Right), the run of confident labels towards a lock, and since when the label has disagreed. */
  private locked: 1 | -1 | null = null;
  private run = { sign: 0, n: 0 };
  private contrarySince: number | null = null;
  /** When the hand last read side-on, and a palm↔back change waiting to be confirmed (its face, since when). */
  private sideAt = -Infinity;
  private jump: { to: Facing; since: number } | null = null;

  constructor(private readonly cfg = GESTURES.pinch) {
    this.size = new RunningMedian(cfg.sizeWindow);
    this.scale = new RunningMedian(cfg.sizeWindow);
  }

  /** `t`: frame time in ms (for the label lock and the jump guard); without it, both are off. */
  update(hand: HandFrame, aspect: number, t?: number): HandPoseState {
    const o = this.cfg.orientation;
    const sign: 1 | -1 = hand.handedness.label === 'Left' ? 1 : -1;
    const score = hand.handedness.score;
    const vote = sign * Math.max(0.05, score);
    this.labelVote = Math.max(-5, Math.min(5, this.labelVote * 0.9 + vote));
    let labelSign: 1 | -1 = this.labelVote >= 0 ? 1 : -1;
    if (o.enabled && o.lock && t !== undefined) labelSign = this.lockLabel(sign, score, t, labelSign);
    let facing = facingValue(hand, aspect, labelSign);
    let kind = classifyFacing(facing, this.kind, this.cfg);
    let flipPending = false;
    if (o.enabled && o.jumpGuard && t !== undefined) {
      if (kind === 'side') this.sideAt = t;
      const jump = (kind === 'palm' && this.kind === 'back') || (kind === 'back' && this.kind === 'palm');
      if (jump && t - this.sideAt > o.jumpSideMs) {
        if (!this.jump || this.jump.to !== kind) this.jump = { to: kind, since: t };
        if (t - this.jump.since < o.jumpHoldMs) {
          // Unsure until the new face has lasted: keep the old face inside (so the jump stays a jump) and report
          // side-on with no facing, so the pinch weights blend instead of trusting either face (QA round 2, F8).
          kind = this.kind!;
          flipPending = true;
        } else this.jump = null;
      } else if (!jump) this.jump = null;
    }
    this.kind = kind;
    this.last = {
      facing: flipPending ? 0 : facing,
      orientation: flipPending ? 'side' : kind,
      size: this.size.push(worldHandSize(hand)),
      scale: this.scale.push(imageScale(hand, aspect)),
      labelSign,
      flipPending,
    };
    return this.last;
  }

  /**
   * Forgets the left/right lock and vote (QA round 2, F10): after the hand was lost and found again, the track
   * may have taken the other hand's detection (hands crossing), whose label the lock would hold wrongly for 1 s.
   */
  unlock(): void {
    this.locked = null;
    this.run = { sign: 0, n: 0 };
    this.contrarySince = null;
    this.labelVote = 0;
  }

  /** The left/right lock: set after a run of confident labels, changed only after `unlockMs` of confident contrary ones. */
  private lockLabel(sign: 1 | -1, score: number, t: number, voted: 1 | -1): 1 | -1 {
    const o = this.cfg.orientation;
    if (this.locked === null) {
      if (score >= o.lockScore) {
        this.run = this.run.sign === sign ? { sign, n: this.run.n + 1 } : { sign, n: 1 };
        if (this.run.n >= o.lockFrames) this.locked = sign;
      } else if (score >= o.voteScore && this.run.sign !== sign) this.run = { sign: 0, n: 0 };
      return this.locked ?? voted;
    }
    if (score >= o.voteScore && sign !== this.locked) {
      this.contrarySince ??= t;
      if (t - this.contrarySince >= o.unlockMs) {
        this.locked = sign;
        this.contrarySince = null;
        this.labelVote = 5 * sign;
      }
    } else if (score >= o.voteScore) this.contrarySince = null;
    return this.locked;
  }

  get state(): HandPoseState {
    return this.last;
  }
}
