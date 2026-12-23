/**
 * A string feels a finger that comes near, before it is flicked: it warms up at that place and leans towards the
 * fingertip, so in the air, where nothing can be touched, the player sees what a flick would hit. Pure.
 */
import type { Pt } from '../tracking/space';

export interface Touching {
  /** Where along the string, 0..1. */
  x: number;
  /** How near, 0..1. */
  near: number;
  /** How far the string leans towards the fingertip there, CSS pixels. */
  lean: Pt;
}

export const FEEL = {
  /** Fingertips nearer than this are felt, palm lengths. */
  reach: 0.7,
  /** The furthest a string leans, CSS pixels. */
  lean: 7,
};

/** What a string from a to b feels of these fingertips (canvas pixels; `palm`: that hand's palm length): the nearest one of each hand. */
export function feel(a: Pt, b: Pt, hands: readonly { tips: readonly Pt[]; palm: number }[]): Touching[] {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1) return [];
  return hands.flatMap(({ tips, palm }) => {
    let best: Touching | null = null;
    for (const p of tips) {
      const x = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
      if (x < 0.03 || x > 0.97) continue;
      const off = { x: p.x - (a.x + dx * x), y: p.y - (a.y + dy * x) };
      const u = Math.hypot(off.x, off.y) / (FEEL.reach * palm);
      if (u >= 1 || (best && 1 - u <= best.near)) continue;
      // Nothing on the string itself, most at a third of the reach, nothing at its edge: smooth as a finger passes through.
      const pull = (6.75 * (1 - u) ** 2 * FEEL.lean) / (FEEL.reach * palm);
      best = { x, near: 1 - u, lean: { x: off.x * pull, y: off.y * pull } };
    }
    // Near an end it cannot lean as far.
    if (best) {
      const room = Math.min(1, 4 * Math.min(best.x, 1 - best.x));
      best.lean = { x: best.lean.x * room, y: best.lean.y * room };
    }
    return best ? [best] : [];
  });
}

/** The leaning string's shape at x: pointed where the finger is, zero at both ends. */
export function leanAt(t: Touching, x: number): number {
  const u = x < t.x ? x / t.x : (1 - x) / (1 - t.x);
  return u * u * (3 - 2 * u);
}
