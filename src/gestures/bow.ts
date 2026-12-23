/**
 * Bowing (PLAN.md, Gesture system: Bowing). Pure.
 *
 * Pointing, the index fingertip slides along a pinned violin string: the
 * string sounds as long as the finger keeps moving, louder when faster, and
 * the bow may turn round. Strict on purpose, so nothing else starts it: the
 * hand must point and be seen (not predicted), and the tip must stay within
 * `startPalms` of the string, moving one way along it, for `startMs` and
 * `startTravel`. A crossing fast enough to be a real flick is a pluck, never
 * part of a bow stroke.
 */
import { GESTURES } from './config';
import { INDEX_POINT, type Pluck, type PluckHand, type PluckString } from './pluck';

export type BowEvent =
  /** The bow is on the string and moving: `speed` along it in palm lengths per second, `strength` 0..1. */
  | { type: 'move'; stringId: number; handId: number; speed: number; strength: number; position: number }
  | { type: 'end'; stringId: number; handId: number };

interface Stroke {
  stringId: number;
  bowing: boolean;
  /** Start of the straight slide (time, place along the string in palms), and which way it goes. */
  since: number;
  from: number;
  direction: number;
  /** Last frame it was on the string. */
  t: number;
  along: number;
  speed: number;
  /** Since when it has rested. */
  restSince: number | null;
}

export class BowDetector {
  private strokes = new Map<number, Stroke>();

  constructor(private readonly cfg = GESTURES.bow) {}

  reset(): void {
    this.strokes.clear();
  }

  /** Whether this hand is bowing this string now. */
  bowing(handId: number, stringId: number): boolean {
    const s = this.strokes.get(handId);
    return !!s && s.bowing && s.stringId === stringId;
  }

  /**
   * A pluck of this frame: false if it belongs to the bow stroke (the fingertip wobbling across the string) and must
   * not sound. A real flick starts any slide over.
   */
  plucks(p: Pick<Pluck, 'handId' | 'stringId' | 'speed'>): boolean {
    const s = this.strokes.get(p.handId);
    if (!s || s.stringId !== p.stringId) return true;
    if (p.speed < this.cfg.flickSpeed) return !s.bowing;
    if (!s.bowing) this.strokes.delete(p.handId);
    else s.t = -Infinity; // lifts on the next frame
    return true;
  }

  /** `strings`: the ones that can be bowed. */
  update(hands: readonly PluckHand[], strings: readonly PluckString[], t: number): BowEvent[] {
    const out: BowEvent[] = [];
    const c = this.cfg;
    const end = (handId: number, s: Stroke) => {
      this.strokes.delete(handId);
      if (s.bowing) out.push({ type: 'end', stringId: s.stringId, handId });
    };
    for (const [id, s] of [...this.strokes]) if (!hands.some((h) => h.id === id)) end(id, s);

    for (const h of hands) {
      let s = this.strokes.get(h.id);
      const tip = h.points[INDEX_POINT];
      const usable = !!tip && !!h.pointing && !h.blocked && !h.predicted && h.palm > 0;
      if (!usable) {
        // A bow stays on through a frame or two of bad tracking; a slide that has not sounded yet starts over.
        if (s && (!s.bowing || t - s.t > c.lostMs)) end(h.id, s);
        continue;
      }
      // Where the tip is relative to a string: along it and away from it, in palm lengths.
      const place = (q: PluckString) => {
        const len = Math.hypot(q.b.x - q.a.x, q.b.y - q.a.y);
        if (len === 0) return null;
        const ux = (q.b.x - q.a.x) / len;
        const uy = (q.b.y - q.a.y) / len;
        const dx = tip.x - q.a.x;
        const dy = tip.y - q.a.y;
        const along = dx * ux + dy * uy;
        return { along: along / h.palm, off: Math.abs(dx * uy - dy * ux) / h.palm, position: along / len };
      };

      if (s) {
        const q = strings.find((x) => x.id === s!.stringId && x.pluckable);
        const at = q ? place(q) : null;
        const dt = t - s.t;
        const near = at !== null && at.position >= 0 && at.position <= 1 && at.off <= (s.bowing ? c.keepPalms : c.startPalms);
        if (!near || dt <= 0 || dt > c.lostMs) {
          end(h.id, s);
          s = undefined;
        } else {
          const step = at.along - s.along;
          const speed = Math.abs(step) / (dt / 1000);
          s.t = t;
          s.along = at.along;
          if (!s.bowing) {
            // Still one way and fast enough? Otherwise the slide starts here.
            const way = Math.sign(step);
            if (speed < c.startSpeed || (s.direction !== 0 && way !== s.direction)) {
              s.since = t;
              s.from = at.along;
              s.direction = 0;
            } else {
              s.direction = way;
              s.speed = speed;
              if (t - s.since >= c.startMs && Math.abs(at.along - s.from) >= c.startTravel) s.bowing = true;
            }
          } else {
            s.speed += (speed - s.speed) * (1 - Math.exp(-dt / c.smoothMs));
            if (s.speed >= c.restSpeed) s.restSince = null;
            else s.restSince ??= t;
            if (s.restSince !== null && t - s.restSince >= c.restMs) {
              end(h.id, s);
              continue;
            }
          }
          if (s.bowing) out.push({ type: 'move', stringId: s.stringId, handId: h.id, speed: s.speed, strength: Math.min(1, s.speed / c.fullSpeed), position: at.position });
          continue;
        }
      }
      // On a string? One bow per string.
      let best: { q: PluckString; along: number; off: number } | null = null;
      for (const q of strings) {
        if (!q.pluckable || [...this.strokes.values()].some((x) => x.stringId === q.id)) continue;
        const at = place(q);
        if (at && at.position >= 0 && at.position <= 1 && at.off <= c.startPalms && (!best || at.off < best.off)) best = { q, along: at.along, off: at.off };
      }
      if (best) this.strokes.set(h.id, { stringId: best.q.id, bowing: false, since: t, from: best.along, direction: 0, t, along: best.along, speed: 0, restSince: null });
    }
    return out;
  }
}
