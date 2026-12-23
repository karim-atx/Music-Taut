/** Where the selected string's menu goes: as near the string as it can without covering it. Plain geometry. */
import { clipSegment, type Pt } from '../tracking/space';
import { nearest, type Rect } from '../gestures/touch';

const overlaps = (p: Rect, q: Rect) => p.x0 < q.x1 && q.x0 < p.x1 && p.y0 < q.y1 && q.y0 < p.y1;
const grow = (r: Rect, by: number): Rect => ({ x0: r.x0 - by, y0: r.y0 - by, x1: r.x1 + by, y1: r.y1 + by });

/**
 * The menu's top left corner. Spots all over `screen` are tried; the nearest to the string's middle wins among those
 * `gap` clear of the string (its note name is there too) and off every box in `avoid` (other controls, the string's own tag). If no spot is free of
 * the boxes, one that only keeps clear of the string.
 */
export function placeMenu(a: Pt, b: Pt, size: { w: number; h: number }, screen: Rect, avoid: readonly Rect[], gap = 30): Pt {
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const steps = (lo: number, hi: number, want: number) => {
    const out = [Math.min(Math.max(want, lo), Math.max(lo, hi))];
    for (let v = lo; v <= hi; v += 12) out.push(v);
    out.push(Math.max(lo, hi));
    return out;
  };
  let best: { p: Pt; cost: number } | null = null;
  for (const x of steps(screen.x0, screen.x1 - size.w, mid.x - size.w / 2))
    for (const y of steps(screen.y0, screen.y1 - size.h, mid.y - size.h / 2)) {
      const box = { x0: x, y0: y, x1: x + size.w, y1: y + size.h };
      const centre = { x: x + size.w / 2, y: y + size.h / 2 };
      let cost = nearest(centre, a, b).d + Math.hypot(centre.x - mid.x, centre.y - mid.y) * 0.5;
      if (clipSegment(a, b, grow(box, gap))) cost += 1e6;
      cost += avoid.filter((r) => overlaps(box, r)).length * 1e4;
      if (!best || cost < best.cost) best = { p: { x, y }, cost };
    }
  return best!.p;
}
