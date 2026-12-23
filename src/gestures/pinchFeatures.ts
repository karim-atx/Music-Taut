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
 *   closing: how much the thumb–finger gap shrank in the last 300 ms;
 *   side-on: where along the finger the thumb tip sits in the image (alongI:
 *   0 middle joint, 1 tip), and how far behind the finger it is in depth,
 *   counted only where the thumb is over the finger (hidden);
 *   against the other fingers: softmin share of the image pad distances
 *   (softI).
 * For the hand: facing (+1 palm … −1 back).
 */
import { FINGERS, type Finger } from '../model/instruments';
import { LM, type HandFrame, type Point3 } from '../tracking/types';
import { d2, type HandPoseState } from './handPose';
import { TIP, bend, segDist2, segDist3 } from './fingerGeometry';

type V3 = [number, number, number];

const PER_FINGER = [
  // This frame: distances, bends, where the fingertip is.
  'tipW', 'padW', 'pipW', 'tipI', 'padI',
  'logPadW', 'logTipI', 'logPadI',
  'bendMcp', 'bendPip', 'bendDip',
  'relX', 'relY', 'relZ',
  // Over the last 300 ms.
  'closing',
  // Side-on: the thumb tip along the finger in the image, and behind it in depth.
  'alongI', 'hidden',
  // Against the other fingers: share of the distances.
  'softI',
] as const;
/** Names of the per-finger features (the same for every finger). */
export const FINGER_FEATURES: readonly string[] = PER_FINGER;
const GLOBAL = ['facing'] as const;
export const GLOBAL_COUNT = GLOBAL.length;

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

/** Settings of the features (the defaults are what the model was trained with). */
const FEATURE_WINDOW = {
  /** Window of the closing feature, ms. */
  windowMs: 300,
  /** Width of the softmin shares, hand sizes. */
  softWidth: 0.1,
  /** Image distance (hand sizes) at which the thumb counts half as "over" the finger, for `hidden`. */
  overlapWidth: 0.15,
};

interface Past {
  t: number;
  /** Per finger: the gap (smaller of world and image, hand sizes). */
  g: number[];
}

/**
 * Computes the feature vector of each frame, keeping the recent frames for
 * the closing feature. One per tracked hand.
 */
export class PinchFeatureTracker {
  private history: Past[] = [];

  constructor(private readonly opts = FEATURE_WINDOW) {}

  /** The feature vector of this frame (FEATURE_NAMES order). */
  update(hand: HandFrame, pose: HandPoseState, aspect: number, t: number): Float64Array {
    const o = this.opts;
    const out = new Float64Array(FEATURE_NAMES.length);
    const w = hand.worldLandmarks;
    const l = hand.landmarks;
    const H = pose.size;
    const S = pose.scale * H;
    const fr = handFrame(hand, pose.labelSign);
    const thumbW = w[LM.THUMB_TIP]!;
    const thumbI = l[LM.THUMB_TIP]!;
    const thumbLocal = toLocal(thumbW, fr, H);
    out[0] = pose.facing;

    const now: Past = { t, g: [] };
    const padI: number[] = [];
    FINGERS.forEach((f, k) => {
      const tip = TIP[f];
      const dip = tip - 1;
      const pip = tip - 2;
      const mcp = MCP[f];
      const tipW = d3(thumbW, w[tip]!) / H;
      const pw = segDist3(thumbW, w[dip]!, w[tip]!) / H;
      const pipW = d3(thumbW, w[pip]!) / H;
      const tipI = d2(thumbI, l[tip]!, aspect) / S;
      const pi = segDist2(thumbI, l[dip]!, l[tip]!, aspect) / S;
      const local = toLocal(w[tip]!, fr, H);
      now.g.push(Math.min(tipW, tipI));
      padI.push(pi);
      const base = GLOBAL_COUNT + k * PER_FINGER.length;
      const set = (name: (typeof PER_FINGER)[number], v: number) => (out[base + IDX[name]] = v);
      set('tipW', clip(tipW));
      set('padW', clip(pw));
      set('pipW', clip(pipW));
      set('tipI', clip(tipI));
      set('padI', clip(pi));
      set('logPadW', lg(clip(pw)));
      set('logTipI', lg(clip(tipI)));
      set('logPadI', lg(clip(pi)));
      set('bendMcp', bend(w[LM.WRIST]!, w[mcp]!, w[pip]!) / 90);
      set('bendPip', bend(w[mcp]!, w[pip]!, w[dip]!) / 90);
      set('bendDip', bend(w[pip]!, w[dip]!, w[tip]!) / 90);
      set('relX', clip(local[0] - thumbLocal[0]));
      set('relY', clip(local[1] - thumbLocal[1]));
      set('relZ', clip(local[2] - thumbLocal[2]));
      // Side-on: where along the finger the thumb sits (0 at the middle joint, 1 at the tip); and how far behind the
      // finger it is in depth (world z grows away from the camera), counted only where it is over the finger in the image.
      const midI = segDist2(thumbI, l[pip]!, l[dip]!, aspect) / S;
      set('alongI', clip(along(thumbI, l[pip]!, l[tip]!, aspect), 2));
      const behind = clip((thumbW.z - Math.min(w[tip]!.z, w[dip]!.z)) / H, 1);
      set('hidden', behind * Math.exp(-Math.min(pi, midI) / o.overlapWidth));
    });

    // Over the window, and against the other fingers.
    this.history.push(now);
    while (this.history[0]!.t < t - o.windowMs) this.history.shift();
    const softI = softmin(padI, o.softWidth);
    FINGERS.forEach((_f, k) => {
      const base = GLOBAL_COUNT + k * PER_FINGER.length;
      out[base + IDX.closing] = clip(Math.max(...this.history.map((h) => h.g[k]!)) - now.g[k]!, 2);
      out[base + IDX.softI] = softI[k]!;
    });
    return out;
  }

  reset(): void {
    this.history = [];
  }
}

const IDX = Object.fromEntries(PER_FINGER.map((n, i) => [n, i])) as Record<(typeof PER_FINGER)[number], number>;

/** Where p falls along the line a→b in the image: 0 at a, 1 at b (not clamped). */
function along(p: Point3, a: Point3, b: Point3, aspect: number): number {
  const abx = (b.x - a.x) * aspect;
  const aby = b.y - a.y;
  const l2 = abx * abx + aby * aby;
  return l2 > 0 ? (((p.x - a.x) * aspect) * abx + (p.y - a.y) * aby) / l2 : 0;
}

/** Shares of a softmin over distances: near 1 for the one clearly closest, 0.25 each when all are alike. */
function softmin(d: readonly number[], width: number): number[] {
  const lo = Math.min(...d);
  const e = d.map((v) => Math.exp(-(v - lo) / width));
  const sum = e.reduce((a, b) => a + b, 0);
  return e.map((v) => v / sum);
}
