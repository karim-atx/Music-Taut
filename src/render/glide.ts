/**
 * Hands are measured 10 to 30 times a second and drawn 60 times. Drawn as they come, they jump from place to place.
 * This moves what is drawn smoothly in between: on along the way the hand is going, and each new measurement is
 * blended in instead of jumped to. A still or slow hand gets no push, so it does not tremble.
 *
 * Only for the picture: gestures, plucks and notes use the measurements themselves. Pure.
 */
import type { TrackedHand } from '../tracking/coasting';
import type { Pt } from '../tracking/space';
import type { Point3 } from '../tracking/types';

export const GLIDE = {
  /**
   * What is drawn follows like a critically damped spring with this time constant, ms: position and speed both go on
   * without a break when a new measurement comes.
   */
  blendMs: 20,
  /** Speeds in hand sizes per second: under `slow` nothing is pushed on, from `fast` in full. */
  slow: 0.2,
  fast: 1,
  /** How far ahead a push goes at most, ms: the wait for the next measurement, and part of the time measuring takes. */
  aheadMs: 130,
  /** Added to the time since the measurement arrived, ms (it was already old then). */
  oldMs: 25,
  /** How much of a finger's own movement, on top of the hand's, is pushed on. */
  fingers: 0.5,
  /** A string's end that no hand holds any more goes to where it is pinned with this time constant, ms. */
  pinMs: 35,
};

interface Track {
  /** The measurement being drawn towards (identity: a new object is a new measurement). */
  raw: unknown;
  status: string;
  target: Point3[];
  seenAt: number;
  arrived: number;
  /** Per landmark, picture shares per ms. */
  speed: { x: number; y: number }[];
  /** Drawn minus aimed at when the measurement arrived: place, and speed per ms. */
  rest: { x: number; y: number; vx: number; vy: number }[];
  drawn: Point3[];
  /** Speed of what is drawn, per ms. */
  moving: { x: number; y: number }[];
}

const PALM = [0, 5, 9, 13, 17];
const centre = (p: readonly Point3[]) => ({ x: PALM.reduce((s, i) => s + p[i]!.x, 0) / 5, y: PALM.reduce((s, i) => s + p[i]!.y, 0) / 5 });

export class HandGlide {
  private readonly tracks = new Map<number, Track>();

  constructor(private readonly cfg = GLIDE) {}

  /** The hands as they are to be drawn at `now`. `size`: the camera picture. */
  frame(hands: readonly TrackedHand[], now: number, size: { width: number; height: number }): TrackedHand[] {
    const seen = new Set<number>();
    const out = hands.map((h) => {
      seen.add(h.id);
      const p = h.hand.landmarks;
      let t = this.tracks.get(h.id);
      if (!t || t.target.length !== p.length) {
        t = { raw: h.raw, status: h.status, target: p, seenAt: h.seenAt, arrived: now, speed: p.map(() => ({ x: 0, y: 0 })), rest: p.map(() => ({ x: 0, y: 0, vx: 0, vy: 0 })), drawn: p, moving: p.map(() => ({ x: 0, y: 0 })) };
        this.tracks.set(h.id, t);
        return h;
      }
      if (h.raw !== t.raw || h.status !== t.status) {
        // First on to this moment along the old way, then towards the new measurement from there.
        this.move(t, now, t.target);
        if (h.status === 'tracked') {
          t.speed = this.speeds(t, h, size);
          t.target = p;
          t.seenAt = h.seenAt;
        } else t.speed = p.map(() => ({ x: 0, y: 0 })); // lost: persistence itself moves it on
        t.raw = h.raw;
        t.status = h.status;
        t.arrived = now;
        const aim = this.aim(t, p, now);
        // A lost hand's own way on is not known here: only the place is carried over.
        const on = h.status === 'tracked' ? 1 : 0;
        t.rest = t.drawn.map((d, i) => ({ x: d.x - aim[i]!.x, y: d.y - aim[i]!.y, vx: on * (t.moving[i]!.x - t.speed[i]!.x), vy: on * (t.moving[i]!.y - t.speed[i]!.y) }));
      }
      if (h.status !== 'tracked') t.target = p;
      this.move(t, now, p);
      return { ...h, hand: { ...h.hand, landmarks: t.drawn } };
    });
    for (const id of [...this.tracks.keys()]) if (!seen.has(id)) this.tracks.delete(id);
    return out;
  }

  reset(): void {
    this.tracks.clear();
  }

  /** Moves what is drawn to where it is at `now`, on its way to `p`. */
  private move(t: Track, now: number, p: readonly Point3[]): void {
    const w = 1 / this.cfg.blendMs;
    const dt = now - t.arrived;
    const k = Math.exp(-w * dt);
    t.drawn = this.aim(t, p, now).map((a, i) => {
      const q = t.rest[i]!;
      const s = t.speed[i]!;
      t.moving[i] = { x: s.x + (q.vx - w * (q.vx + w * q.x) * dt) * k, y: s.y + (q.vy - w * (q.vy + w * q.y) * dt) * k };
      return { x: a.x + (q.x + (q.vx + w * q.x) * dt) * k, y: a.y + (q.y + (q.vy + w * q.y) * dt) * k, z: a.z };
    });
  }

  private aim(t: Track, p: readonly Point3[], now: number): Point3[] {
    const ahead = Math.min(this.cfg.aheadMs, now - t.arrived + this.cfg.oldMs);
    return p.map((q, i) => ({ x: q.x + t.speed[i]!.x * ahead, y: q.y + t.speed[i]!.y * ahead, z: q.z }));
  }

  /** The push of each landmark: the palm's speed and part of its own, nothing for a hand that is about still. */
  private speeds(t: Track, h: TrackedHand, size: { width: number; height: number }): { x: number; y: number }[] {
    const { slow, fast, fingers } = this.cfg;
    const p = h.hand.landmarks;
    const dt = h.seenAt - t.seenAt;
    if (!(dt > 0) || dt > 250) return p.map(() => ({ x: 0, y: 0 }));
    const a = centre(t.target);
    const b = centre(p);
    const v = { x: (b.x - a.x) / dt, y: (b.y - a.y) / dt };
    const xs = p.map((q) => q.x * size.width);
    const ys = p.map((q) => q.y * size.height);
    const hand = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
    const speed = hand > 0 ? (Math.hypot(v.x * size.width, v.y * size.height) * 1000) / hand : 0;
    const k = Math.min(1, Math.max(0, (speed - slow) / (fast - slow)));
    const push = k * k * (3 - 2 * k);
    return p.map((q, i) => {
      const own = { x: (q.x - t.target[i]!.x) / dt - v.x, y: (q.y - t.target[i]!.y) / dt - v.y };
      return { x: (v.x + own.x * fingers) * push, y: (v.y + own.y * fingers) * push };
    });
  }
}

/** A pinching hand's pinch point as measured and as drawn (camera space). */
export interface Holder {
  measured: Pt;
  drawn: Pt;
}

/** The ends of the strings as they are to be drawn: with the drawn fingers while held, then smoothly to their pins. */
export class StringGlide {
  private readonly ends = new Map<number, { a: Pt; b: Pt; at: number }>();

  constructor(private readonly cfg = GLIDE) {}

  /** `direct`: moved by touch or mouse, which is already smooth. Ids no longer drawn are dropped by `keep`. */
  frame(s: { id: number; a: Pt; b: Pt }, holders: readonly Holder[], now: number, direct: boolean): { a: Pt; b: Pt } {
    const last = this.ends.get(s.id);
    const k = last ? Math.exp(-(now - last.at) / this.cfg.pinMs) : 0;
    const end = (p: Pt, before: Pt | undefined): Pt => {
      if (direct || !before) return holders.find((h) => near(h.measured, p))?.drawn ?? p;
      const held = holders.find((h) => near(h.measured, p));
      if (held) return held.drawn;
      const d = { x: p.x + (before.x - p.x) * k, y: p.y + (before.y - p.y) * k };
      return Math.hypot(d.x - p.x, d.y - p.y) < 1e-4 ? p : d;
    };
    const out = { a: end(s.a, last?.a), b: end(s.b, last?.b) };
    this.ends.set(s.id, { ...out, at: now });
    return out;
  }

  keep(ids: ReadonlySet<number>): void {
    for (const id of [...this.ends.keys()]) if (!ids.has(id)) this.ends.delete(id);
  }

  reset(): void {
    this.ends.clear();
  }
}

const near = (p: Pt, q: Pt) => Math.hypot(p.x - q.x, p.y - q.y) < 1e-3;
