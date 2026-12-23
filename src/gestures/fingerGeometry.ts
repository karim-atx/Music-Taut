/** Distances and bends between a hand's landmarks, for the pinch and point detectors. Pure. */
import type { Finger } from '../model/instruments';
import { LM, type HandFrame, type Point3 } from '../tracking/types';
import { d2, type HandPoseState } from './handPose';

export const TIP: Record<Finger, number> = { index: LM.INDEX_TIP, middle: LM.MIDDLE_TIP, ring: LM.RING_TIP, pinky: LM.PINKY_TIP };

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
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

/** The thumb–finger gap in hand sizes (smaller of world and image). */
export function gap(hand: HandFrame, f: Finger, pose: HandPoseState, aspect: number): number {
  const t = TIP[f];
  const world = d3(hand.worldLandmarks[LM.THUMB_TIP]!, hand.worldLandmarks[t]!) / pose.size;
  const image = d2(hand.landmarks[LM.THUMB_TIP]!, hand.landmarks[t]!, aspect) / pose.scale / pose.size;
  return Math.min(world, image);
}
