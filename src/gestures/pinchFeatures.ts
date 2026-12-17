/**
 * Per-frame pinch features of one hand, for the learned pinch classifier
 * (pinchModel.ts; PLAN.md, Gesture system: Pinch detection). Pure.
 *
 * Hand-local ("intrinsic") features: the world landmarks are expressed in the
 * hand's own frame, with its origin at the wrist and axes from the palm:
 *   y: wrist → middle knuckle;
 *   x: index knuckle → pinky knuckle (made square to y);
 *   z: the palm normal, turned so that it points out of the palm for left
 *      and right hands alike (MediaPipe's left/right vote).
 * Everything is divided by the rotation-proof hand size (four rigid palm
 * bones), so turning or moving the hand does not change these features;
 * only the fingers' own shape does. Distances in the camera image are kept
 * too (converted to hand sizes with the image scale), because the learned
 * depth of the world landmarks is noisy, mostly side-on and back-facing.
 *
 * Per finger (index, middle, ring, pinky), in hand sizes unless noted:
 *   thumb tip to the fingertip, to the finger's pad (end bone) and to its
 *   middle joint (world); thumb tip to the fingertip and to the pad (image);
 *   log of three of them (closeness matters more than distance when far);
 *   bend at the knuckle, middle and end joints (degrees / 90);
 *   where the fingertip is from the thumb tip, in the hand frame (x, y, z);
 *   closing: how much the thumb–finger gap shrank in the last 300 ms.
 * For the hand: facing (+1 palm … −1 back), |facing|, the thumb tip's
 * position in the hand frame, and the thumb's end-joint bend.
 * The classifier sees all four fingers at once, so it can tell which finger
 * the thumb touches, not only that it touches one.
 */
import { FINGERS, type Finger } from '../model/instruments';
import { LM, type HandFrame, type Point3 } from '../tracking/types';
import { d2, type HandPoseState } from './handPose';
import { TIP, bend, segDist2, segDist3 } from './pinchScore';

type V3 = [number, number, number];

const PER_FINGER = [
  'tipW', 'padW', 'pipW', 'tipI', 'padI',
  'logPadW', 'logTipI', 'logPadI',
  'bendMcp', 'bendPip', 'bendDip',
  'relX', 'relY', 'relZ',
  'closing',
] as const;
/** Names of the per-finger features (the same for every finger). */
export const FINGER_FEATURES: readonly string[] = PER_FINGER;
export const GLOBAL_COUNT = 6;
const GLOBAL = ['facing', 'absFacing', 'thumbX', 'thumbY', 'thumbZ', 'thumbBend'] as const;

/** Feature names, in the order of the vector. */
export const FEATURE_NAMES: readonly string[] = [
  ...GLOBAL,
  ...FINGERS.flatMap((f) => PER_FINGER.map((n) => `${f}.${n}`)),
];

const MCP: Record<Finger, number> = { index: LM.INDEX_MCP, middle: LM.MIDDLE_MCP, ring: LM.RING_MCP, pinky: LM.PINKY_MCP };

const sub = (a: Point3, b: Point3): V3 => [a.x - b.x, a.y - b.y, a.z - b.z];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const d3 = (a: Point3, b: Point3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const LOG_FLOOR = 0.05;
const lg = (d: number) => Math.log(d + LOG_FLOOR);
const clip = (v: number, hi = 3) => (Number.isFinite(v) ? Math.max(-hi, Math.min(hi, v)) : hi);

/** The hand frame: origin at the wrist, axes x, y, z (unit vectors). */
export function handFrame(hand: HandFrame, labelSign: number): { o: Point3; x: V3; y: V3; z: V3 } {
  const w = hand.worldLandmarks;
  const o = w[LM.WRIST]!;
  const y = unit(sub(w[LM.MIDDLE_MCP]!, o));
  const across = sub(w[LM.PINKY_MCP]!, w[LM.INDEX_MCP]!);
  const x = unit([across[0] - dot(across, y) * y[0], across[1] - dot(across, y) * y[1], across[2] - dot(across, y) * y[2]]);
  // x × y points out of the palm for one handedness and out of the back for the other: make it anatomical.
  const z0 = cross(x, y);
  const k = labelSign >= 0 ? 1 : -1;
  return { o, x, y, z: [z0[0] * k, z0[1] * k, z0[2] * k] };
}

/** A world point in the hand frame, in hand sizes. */
export function toLocal(p: Point3, fr: ReturnType<typeof handFrame>, size: number): V3 {
  const v = sub(p, fr.o);
  return [dot(v, fr.x) / size, dot(v, fr.y) / size, dot(v, fr.z) / size];
}

/** Keeps the recent thumb–finger gaps for the closing feature. */
export class PinchFeatureTracker {
  private history: { t: number; g: Record<Finger, number> }[] = [];

  constructor(private readonly windowMs = 300) {}

  /** The feature vector of this frame (FEATURE_NAMES order). */
  update(hand: HandFrame, pose: HandPoseState, aspect: number, t: number): Float64Array {
    const out = new Float64Array(FEATURE_NAMES.length);
    const w = hand.worldLandmarks;
    const l = hand.landmarks;
    const H = pose.size;
    const S = pose.scale * H;
    const fr = handFrame(hand, pose.labelSign);
    const thumbW = w[LM.THUMB_TIP]!;
    const thumbI = l[LM.THUMB_TIP]!;
    const thumbLocal = toLocal(thumbW, fr, H);
    let i = 0;
    out[i++] = pose.facing;
    out[i++] = Math.abs(pose.facing);
    out[i++] = clip(thumbLocal[0]);
    out[i++] = clip(thumbLocal[1]);
    out[i++] = clip(thumbLocal[2]);
    out[i++] = bend(w[LM.THUMB_TIP - 2]!, w[LM.THUMB_TIP - 1]!, thumbW) / 90;

    const gaps = {} as Record<Finger, number>;
    for (const f of FINGERS) {
      const tip = TIP[f];
      const dip = tip - 1;
      const pip = tip - 2;
      const mcp = MCP[f];
      const tipW = d3(thumbW, w[tip]!) / H;
      const padW = segDist3(thumbW, w[dip]!, w[tip]!) / H;
      const pipW = d3(thumbW, w[pip]!) / H;
      const tipI = d2(thumbI, l[tip]!, aspect) / S;
      const padI = segDist2(thumbI, l[dip]!, l[tip]!, aspect) / S;
      gaps[f] = Math.min(tipW, tipI);
      const local = toLocal(w[tip]!, fr, H);
      out[i++] = clip(tipW);
      out[i++] = clip(padW);
      out[i++] = clip(pipW);
      out[i++] = clip(tipI);
      out[i++] = clip(padI);
      out[i++] = lg(clip(padW));
      out[i++] = lg(clip(tipI));
      out[i++] = lg(clip(padI));
      out[i++] = bend(w[LM.WRIST]!, w[mcp]!, w[pip]!) / 90;
      out[i++] = bend(w[mcp]!, w[pip]!, w[dip]!) / 90;
      out[i++] = bend(w[pip]!, w[dip]!, w[tip]!) / 90;
      out[i++] = clip(local[0] - thumbLocal[0]);
      out[i++] = clip(local[1] - thumbLocal[1]);
      out[i++] = clip(local[2] - thumbLocal[2]);
      i++; // closing, below
    }
    this.history.push({ t, g: gaps });
    while (this.history.length && this.history[0]!.t < t - this.windowMs) this.history.shift();
    FINGERS.forEach((f, k) => {
      let widest = gaps[f];
      for (const h of this.history) widest = Math.max(widest, h.g[f]);
      out[GLOBAL.length + k * PER_FINGER.length + PER_FINGER.length - 1] = clip(widest - gaps[f], 2);
    });
    return out;
  }

  reset(): void {
    this.history = [];
  }
}
