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
}

/** Orientation and size of one tracked hand, smoothed over its frames. */
export class HandPoseTracker {
  private readonly size: RunningMedian;
  private readonly scale: RunningMedian;
  /** Running vote of the left/right label: > 0 means "Left". */
  private labelVote = 0;
  private kind: Facing | null = null;
  private last: HandPoseState = { facing: 0, orientation: 'side', size: NaN, scale: NaN, labelSign: 1 };

  constructor(private readonly cfg = GESTURES.pinch) {
    this.size = new RunningMedian(cfg.sizeWindow);
    this.scale = new RunningMedian(cfg.sizeWindow);
  }

  update(hand: HandFrame, aspect: number): HandPoseState {
    const vote = (hand.handedness.label === 'Left' ? 1 : -1) * Math.max(0.05, hand.handedness.score);
    this.labelVote = Math.max(-5, Math.min(5, this.labelVote * 0.9 + vote));
    const labelSign = this.labelVote >= 0 ? 1 : -1;
    const facing = facingValue(hand, aspect, labelSign);
    this.kind = classifyFacing(facing, this.kind, this.cfg);
    this.last = {
      facing,
      orientation: this.kind,
      size: this.size.push(worldHandSize(hand)),
      scale: this.scale.push(imageScale(hand, aspect)),
      labelSign,
    };
    return this.last;
  }

  get state(): HandPoseState {
    return this.last;
  }
}
