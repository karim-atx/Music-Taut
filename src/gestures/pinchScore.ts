/**
 * The pinch score of each finger, 0 (clearly apart) to 1 (clearly pinching),
 * from several signals (PLAN.md, Gesture system: Pinch detection). Pure.
 *
 * Signals, each 0..1:
 * - world:  thumb tip to fingertip in world space, relative to hand size.
 * - image:  thumb tip to the finger's pad (the last bone, from the end
 *           joint to the tip) in the 2D image, converted with the image
 *           scale and relative to hand size. Helps when depth is wrong.
 * - pad:    thumb tip to the finger's pad in world space: people often
 *           pinch on the pad, not the exact tip.
 * - curl:   the finger's two end joints bend, and the tip comes closer to
 *           the thumb than the middle joint is: a pinching finger bends
 *           towards the thumb; a relaxed one does not.
 * - motion: the thumb–finger gap closed quickly just before (held for a
 *           moment after it stops).
 * The weights depend on orientation: facing the camera, the distances are
 * trusted most; side-on or back-facing, where the thumb hides behind the
 * fingers and only learned depth separates them, the image, curl and motion
 * count more.
 */
import { FINGERS, type Finger } from '../model/instruments';
import { LM, type HandFrame, type Point3 } from '../tracking/types';
import { GESTURES } from './config';
import { d2, type HandPoseState } from './handPose';

export const TIP: Record<Finger, number> = { index: LM.INDEX_TIP, middle: LM.MIDDLE_TIP, ring: LM.RING_TIP, pinky: LM.PINKY_TIP };

export interface Signals {
  world: number;
  image: number;
  pad: number;
  curl: number;
  motion: number;
}

export type Weights = Signals;

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
/** 1 at or below `lo`, 0 at or above `hi`, linear between. */
const near = (d: number, lo: number, hi: number) => clamp01((hi - d) / (hi - lo));

const d3 = (a: Point3, b: Point3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** Distance from point p to segment ab, in 3D. */
export function segDist3(p: Point3, a: Point3, b: Point3): number {
  const ab = [b.x - a.x, b.y - a.y, b.z - a.z];
  const ap = [p.x - a.x, p.y - a.y, p.z - a.z];
  const l2 = ab[0]! ** 2 + ab[1]! ** 2 + ab[2]! ** 2;
  const k = l2 > 0 ? clamp01((ap[0]! * ab[0]! + ap[1]! * ab[1]! + ap[2]! * ab[2]!) / l2) : 0;
  return Math.hypot(ap[0]! - k * ab[0]!, ap[1]! - k * ab[1]!, ap[2]! - k * ab[2]!);
}

/** Distance from point p to segment ab in the image (x scaled by aspect). */
export function segDist2(p: Point3, a: Point3, b: Point3, aspect: number): number {
  const abx = (b.x - a.x) * aspect;
  const aby = b.y - a.y;
  const apx = (p.x - a.x) * aspect;
  const apy = p.y - a.y;
  const l2 = abx * abx + aby * aby;
  const k = l2 > 0 ? clamp01((apx * abx + apy * aby) / l2) : 0;
  return Math.hypot(apx - k * abx, apy - k * aby);
}

/** Bend at joint b (between bones a→b and b→c), degrees: 0 straight, 180 folded back. */
export function bend(a: Point3, b: Point3, c: Point3): number {
  const u = [b.x - a.x, b.y - a.y, b.z - a.z];
  const v = [c.x - b.x, c.y - b.y, c.z - b.z];
  const lu = Math.hypot(u[0]!, u[1]!, u[2]!);
  const lv = Math.hypot(v[0]!, v[1]!, v[2]!);
  if (lu === 0 || lv === 0) return 0;
  const cos = (u[0]! * v[0]! + u[1]! * v[1]! + u[2]! * v[2]!) / (lu * lv);
  return (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
}

/** The thumb–finger gap in hand sizes (smaller of world and image), used by the motion signal. */
export function gap(hand: HandFrame, f: Finger, pose: HandPoseState, aspect: number): number {
  const t = TIP[f];
  const world = d3(hand.worldLandmarks[LM.THUMB_TIP]!, hand.worldLandmarks[t]!) / pose.size;
  const image = d2(hand.landmarks[LM.THUMB_TIP]!, hand.landmarks[t]!, aspect) / pose.scale / pose.size;
  return Math.min(world, image);
}

/** Every signal except motion (which needs the history: see MotionSignal). */
export function staticSignals(hand: HandFrame, f: Finger, pose: HandPoseState, aspect: number, cfg = GESTURES.pinch): Omit<Signals, 'motion'> {
  const w = hand.worldLandmarks;
  const l = hand.landmarks;
  const tip = TIP[f];
  const dip = tip - 1;
  const pip = tip - 2;
  const mcp = tip - 3;
  const H = pose.size;
  const thumbW = w[LM.THUMB_TIP]!;
  const thumbI = l[LM.THUMB_TIP]!;

  const world = near(d3(thumbW, w[tip]!) / H, cfg.worldTouch, cfg.worldApart);
  const pad = near(segDist3(thumbW, w[dip]!, w[tip]!) / H, cfg.worldTouch, cfg.worldApart);
  const image = near(segDist2(thumbI, l[dip]!, l[tip]!, aspect) / pose.scale / H, cfg.imageTouch, cfg.imageApart);

  const bent = (bend(w[mcp]!, w[pip]!, w[dip]!) + bend(w[pip]!, w[dip]!, w[tip]!)) / 2;
  const bendAmount = clamp01((bent - cfg.curlStraightDeg) / (cfg.curlBentDeg - cfg.curlStraightDeg));
  // Towards the thumb: the tip is nearer the thumb tip than the middle joint is.
  const toward = clamp01(0.5 + (d3(thumbW, w[pip]!) - d3(thumbW, w[tip]!)) / (0.4 * H));
  const curl = bendAmount * toward;
  return { world, image, pad, curl };
}

/** Recent closing of the thumb–finger gap, held briefly after the movement stops. */
export class MotionSignal {
  private history: { t: number; g: number }[] = [];
  private held = 0;
  private heldAt = -Infinity;

  constructor(private readonly cfg = GESTURES.pinch) {}

  update(g: number, t: number): number {
    this.history.push({ t, g });
    while (this.history.length && this.history[0]!.t < t - this.cfg.motionWindowMs) this.history.shift();
    const widest = Math.max(...this.history.map((h) => h.g));
    // Only a closing that ends near the thumb counts.
    const closing = clamp01((widest - g) / this.cfg.motionClose) * near(g, this.cfg.imageTouch, this.cfg.imageApart);
    const decayed = this.held * clamp01(1 - (t - this.heldAt) / this.cfg.motionHoldMs);
    if (closing >= decayed) {
      this.held = closing;
      this.heldAt = t;
      return closing;
    }
    return decayed;
  }

  reset(): void {
    this.history = [];
    this.held = 0;
  }
}

/** Signal weights for an orientation: blends palm↔side or side↔back by how much the hand faces the camera. */
export function weightsFor(facing: number, cfg = GESTURES.pinch): Weights {
  const k = clamp01(Math.abs(facing));
  const end = facing >= 0 ? cfg.weights.palm : cfg.weights.back;
  const mid = cfg.weights.side;
  const out = {} as Weights;
  for (const key of Object.keys(mid) as (keyof Weights)[]) out[key] = mid[key] + (end[key] - mid[key]) * k;
  return out;
}

/** Weighted mean of the signals. */
export function combine(s: Signals, w: Weights): number {
  let sum = 0;
  let total = 0;
  for (const key of Object.keys(w) as (keyof Weights)[]) {
    sum += w[key] * s[key];
    total += w[key];
  }
  return total > 0 ? sum / total : 0;
}

/** Score thresholds for a finger: ring and pinky get some slack. */
export function thresholds(f: Finger, cfg = GESTURES.pinch): { on: number; off: number } {
  const slack = f === 'ring' || f === 'pinky' ? cfg.weakFingerSlack : 0;
  return { on: cfg.on - slack, off: cfg.off - slack };
}

export { FINGERS };
