/**
 * Pluck detection (PLAN.md, Gesture system: Playing). Pure.
 *
 * A pluck is a fingertip's path between two frames crossing a pinned string.
 * The whole path is tested, so fast flicks are not missed. Strength is the
 * speed across the string in palm lengths per second, so it does not depend
 * on the distance to the camera. Crossings slower than ~1 palm length per
 * second are silent, and each string ignores new plucks for 50 ms.
 * A hand that is pinching, making a fist or coasting never plucks.
 */
import { GESTURES } from './config';
import type { Pt } from '../tracking/space';

export interface PluckString {
  id: number;
  a: Pt;
  b: Pt;
  /** False while a string cannot be plucked (stretching, just pinned, fading out). */
  pluckable: boolean;
}

export interface PluckHand {
  id: number;
  /** The five fingertips (thumb, index, middle, ring, pinky) in camera space. */
  tips: readonly Pt[];
  /** Palm length in camera space. */
  palm: number;
  /** Pinching, fist or coasting: moves are tracked but never pluck. */
  blocked: boolean;
}

export interface Pluck {
  stringId: number;
  handId: number;
  /** 0 = thumb … 4 = pinky. */
  tip: number;
  /** Speed across the string, palm lengths per second. */
  speed: number;
  /** 0..1 from speed: sets volume and brightness. */
  strength: number;
  /** Where along the string it was hit, 0 (end a) to 1 (end b). */
  position: number;
  /** Which way the fingertip crossed: 1 or −1. */
  direction: 1 | -1;
  t: number;
}

/** Where segment p0–p1 crosses segment a–b: [t along p, s along a–b], or null. */
export function crossing(p0: Pt, p1: Pt, a: Pt, b: Pt): [number, number] | null {
  const rx = p1.x - p0.x;
  const ry = p1.y - p0.y;
  const sx = b.x - a.x;
  const sy = b.y - a.y;
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-12) return null;
  const qx = a.x - p0.x;
  const qy = a.y - p0.y;
  const t = (qx * sy - qy * sx) / den;
  const s = (qx * ry - qy * rx) / den;
  return t >= 0 && t <= 1 && s >= 0 && s <= 1 ? [t, s] : null;
}

export function strengthFromSpeed(speed: number, cfg = GESTURES.pluck): number {
  return Math.min(1, Math.max(0.05, (speed - cfg.minSpeed) / (cfg.fullSpeed - cfg.minSpeed)));
}

export class PluckDetector {
  private prev = new Map<number, { tips: readonly Pt[]; t: number }>();
  private last = new Map<number, number>();

  constructor(private readonly cfg = GESTURES.pluck) {}

  reset(): void {
    this.prev.clear();
    this.last.clear();
  }

  update(hands: readonly PluckHand[], strings: readonly PluckString[], t: number): Pluck[] {
    const out: Pluck[] = [];
    const seen = new Set<number>();
    for (const h of hands) {
      seen.add(h.id);
      const before = this.prev.get(h.id);
      this.prev.set(h.id, { tips: h.tips, t });
      if (!before || h.blocked || h.palm <= 0) continue;
      const dt = (t - before.t) / 1000;
      if (dt <= 0 || dt * 1000 > this.cfg.maxGapMs) continue;
      h.tips.forEach((p1, tip) => {
        const p0 = before.tips[tip];
        if (!p0) return;
        for (const s of strings) {
          if (!s.pluckable) continue;
          const hit = crossing(p0, p1, s.a, s.b);
          if (!hit) continue;
          const len = Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y);
          if (len === 0) continue;
          // Speed across the string: the move's component perpendicular to it.
          const cross = ((s.b.x - s.a.x) * (p1.y - p0.y) - (s.b.y - s.a.y) * (p1.x - p0.x)) / len;
          const speed = Math.abs(cross) / dt / h.palm;
          if (speed < this.cfg.minSpeed) continue;
          const lastT = this.last.get(s.id);
          if (lastT !== undefined && t - lastT < this.cfg.lockoutMs) continue;
          this.last.set(s.id, t);
          out.push({
            stringId: s.id,
            handId: h.id,
            tip,
            speed,
            strength: strengthFromSpeed(speed, this.cfg),
            position: hit[1],
            direction: cross > 0 ? 1 : -1,
            t,
          });
        }
      });
    }
    for (const id of [...this.prev.keys()]) if (!seen.has(id)) this.prev.delete(id);
    return out;
  }
}
