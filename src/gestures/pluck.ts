/**
 * Pluck detection (PLAN.md, Gesture system: Playing). Pure.
 *
 * Every frame, each hand's swept path from the previous frame to this one is
 * tested against every string, for all five fingertips and the palm centre,
 * so a whole-hand swipe plucks as well as a fingertip. The test is on the
 * whole segment and the crossing time is interpolated within the frame, so
 * fast moves at a low frame rate never jump over a string.
 * - Strength is the speed across the string in palm lengths per second, so
 *   it does not depend on the distance to the camera. Crossings slower than
 *   `minSpeed` are silent; the pointing index fingertip (the pick, point.ts)
 *   only needs `pointerMinSpeed`.
 * - Strum, not burst: points of one hand crossing the same string one after
 *   another, each within `strumMs` of the one before, are one pluck. Its
 *   strength is that of the fastest point in the frame it sounded. Each string
 *   also ignores any pluck within `lockoutMs` of the last.
 * - A coasting hand (tracking lost during a fast move) keeps plucking along
 *   its predicted path. If tracking comes back and the path crosses straight
 *   back over that string, the prediction overshot: that crossing is silent.
 * - One swipe, one note: when the whole hand carries its fingers over a string, they are one pluck however far apart
 *   they come (`sweepMs`), until the hand turns back. A finger moving by itself is its own pluck.
 * - A hand that is pinching or making a fist never plucks.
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

/** Index of the palm centre in `PluckHand.points` (after the five fingertips). */
export const PALM_POINT = 5;
/** Index of the index fingertip in `PluckHand.points`. */
export const INDEX_POINT = 1;

export interface PluckHand {
  id: number;
  /** Thumb, index, middle, ring and pinky tips, then the palm centre, in camera space. */
  points: readonly Pt[];
  /** Palm length in camera space. */
  palm: number;
  /** Pinching or a fist: moves are tracked but never pluck. */
  blocked: boolean;
  /** Pointing the index finger: its tip is the most sensitive pick. */
  pointing?: boolean;
  /** These positions are predicted (the hand is coasting), not detected. */
  predicted?: boolean;
}

export interface Pluck {
  stringId: number;
  handId: number;
  /** Which point plucked hardest: 0 = thumb … 4 = pinky, 5 = palm centre. */
  point: number;
  /** Speed across the string, palm lengths per second (the fastest point of the strum). */
  speed: number;
  /** 0..1 from speed: sets volume and brightness. */
  strength: number;
  /** Where along the string it was hit, 0 (end a) to 1 (end b). */
  position: number;
  /** Which way the hand crossed: 1 or −1. */
  direction: 1 | -1;
  /** Frame time, ms. */
  t: number;
  /** When the path crossed the string, interpolated within the frame, ms. */
  at: number;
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

interface Seen {
  points: readonly Pt[];
  t: number;
  predicted: boolean;
}

interface Crossed {
  at: number;
  direction: 1 | -1;
  predicted: boolean;
  /** Strength of the note it made. */
  strength: number;
}

export class PluckDetector {
  private prev = new Map<number, Seen>();
  /** Last pluck time per string (any hand), for the lockout. */
  private last = new Map<number, number>();
  /** Last crossing per hand and string, for strums and prediction corrections. */
  private crossed = new Map<string, Crossed>();

  /** Strings touched on the last frame without a new note: the rest of a strum or swipe. */
  brushed: { stringId: number; handId: number }[] = [];

  constructor(private readonly cfg = GESTURES.pluck) {}

  reset(): void {
    this.prev.clear();
    this.last.clear();
    this.crossed.clear();
  }

  /** This crossing was not played after all (part of a bow stroke): the next one is not the rest of it. */
  forget(p: Pick<Pluck, 'handId' | 'stringId'>): void {
    this.crossed.delete(`${p.handId}:${p.stringId}`);
  }

  update(hands: readonly PluckHand[], strings: readonly PluckString[], t: number): Pluck[] {
    const out: Pluck[] = [];
    this.brushed = [];
    const seen = new Set<number>();
    for (const h of hands) {
      seen.add(h.id);
      const before = this.prev.get(h.id);
      this.prev.set(h.id, { points: h.points, t, predicted: h.predicted ?? false });
      // A pinch or a fist ends any swipe.
      if (h.blocked) for (const key of [...this.crossed.keys()]) if (key.startsWith(`${h.id}:`)) this.crossed.delete(key);
      if (!before || h.blocked || h.palm <= 0) continue;
      const dt = t - before.t;
      if (dt <= 0 || dt > this.cfg.maxGapMs) continue;
      const predicted = before.predicted || (h.predicted ?? false);
      // The hand's own way in this frame, for telling a swipe from a finger that moves by itself.
      const palm0 = before.points[PALM_POINT];
      const palm1 = h.points[PALM_POINT];

      // The fastest crossing of each string by any point of this hand in this frame.
      const best = new Map<number, Pluck & { predicted: boolean; carried: boolean }>();
      h.points.forEach((p1, i) => {
        const p0 = before.points[i];
        if (!p0) return;
        const minSpeed = h.pointing && i === INDEX_POINT ? this.cfg.pointerMinSpeed : this.cfg.minSpeed;
        for (const s of strings) {
          if (!s.pluckable) continue;
          const hit = crossing(p0, p1, s.a, s.b);
          if (!hit) continue;
          // Speed across the string: the move's component perpendicular to it.
          const cross = across(p0, p1, s);
          const speed = Math.abs(cross) / (dt / 1000) / h.palm;
          if (!(speed >= minSpeed)) continue;
          const at = before.t + hit[0] * dt;
          const prior = best.get(s.id);
          if (prior && prior.speed >= speed) {
            prior.at = Math.min(prior.at, at);
            continue;
          }
          best.set(s.id, {
            stringId: s.id,
            handId: h.id,
            point: i,
            speed,
            strength: strengthFromSpeed(speed, this.cfg),
            position: hit[1],
            direction: cross > 0 ? 1 : -1,
            t,
            at: prior ? Math.min(prior.at, at) : at,
            predicted,
            carried: !!palm0 && !!palm1 && across(palm0, palm1, s) / cross >= this.cfg.carried,
          });
        }
      });

      for (const c of [...best.values()].sort((a, b) => a.at - b.at)) {
        const key = `${h.id}:${c.stringId}`;
        const mine = this.crossed.get(key);
        // A swipe that began too softly to hear and then speeds up sounds as it was meant.
        const louder = !!mine && c.direction === mine.direction && mine.strength < this.cfg.soft && c.strength - mine.strength >= this.cfg.louder;
        if (mine) {
          // The rest of a strum that already sounded (each point within strumMs of the one before), or of a swipe.
          if (!louder && c.direction === mine.direction && c.at - mine.at < (c.carried ? Math.max(this.cfg.sweepMs, this.cfg.strumMs) : this.cfg.strumMs)) {
            mine.at = c.at;
            this.brushed.push({ stringId: c.stringId, handId: h.id });
            continue;
          }
          // Tracking came back after a predicted path overshot the string: the correction is silent.
          if (c.direction !== mine.direction && c.at - mine.at < this.cfg.correctionMs && (mine.predicted || c.predicted)) {
            this.crossed.delete(key);
            continue;
          }
        }
        const lastT = this.last.get(c.stringId);
        if (!louder && lastT !== undefined && c.at - lastT < this.cfg.lockoutMs) {
          // Silent, but the hand did turn back: its next stroke is a new one.
          if (mine && c.direction !== mine.direction) this.crossed.delete(key);
          continue;
        }
        this.last.set(c.stringId, c.at);
        this.crossed.set(key, { at: c.at, direction: c.direction, predicted: c.predicted, strength: c.strength });
        const { predicted: _p, carried: _c, ...pluck } = c;
        out.push(pluck);
      }
    }
    for (const id of [...this.prev.keys()]) if (!seen.has(id)) this.prev.delete(id);
    return out;
  }
}

/** How far a move from p0 to p1 goes across the string (positive: direction 1). */
function across(p0: Pt, p1: Pt, s: PluckString): number {
  const len = Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y);
  return len > 0 ? ((s.b.x - s.a.x) * (p1.y - p0.y) - (s.b.y - s.a.y) * (p1.x - p0.x)) / len : 0;
}
