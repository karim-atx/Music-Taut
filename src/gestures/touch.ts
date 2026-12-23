/**
 * Fingers and the mouse on the camera view, as gestures (PLAN.md, Touch and mouse). Pure: screen points in (CSS
 * pixels), intents out; the app turns them into play actions.
 *
 * Where a press starts decides what it is:
 * - on a string: a tap selects it; dragging its middle moves it; dragging an end re-tunes it. Moving it off the
 *   edge of the picture and letting go deletes it;
 * - on empty space: a tap there is reported with no string.
 */
import type { StringPart } from '../model/strings';
import { dist, type Pt } from '../tracking/space';

export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** A pinned string on screen, with its name tag's box. */
export interface TouchString {
  id: number;
  a: Pt;
  b: Pt;
  tag?: Rect;
}

export interface TouchPoint extends Pt {
  /** Pointer id. */
  id: number;
  mouse: boolean;
  t: number;
}

export type TouchIntent =
  | { type: 'tap'; stringId: number | null; at: Pt }
  | { type: 'grab'; stringId: number; part: StringPart; at: Pt }
  /** `off`: past the edge of the picture; letting go there deletes the string. */
  | { type: 'drag'; at: Pt; off: boolean; part: StringPart }
  | { type: 'drop'; remove: boolean };

export const TOUCH = {
  /** How near a string counts as on it, CSS pixels. */
  reach: 24,
  mouseReach: 12,
  /** The end zones: this long, but never more than this share of the string (its middle always stays free). */
  endZone: 32,
  endShare: 0.3,
  /** Movement below this is still a tap. */
  slop: 8,
  mouseSlop: 4,
  /** A finger can't go past the glass: this close to the picture's edge already counts as off it. */
  edge: 8,
};

/** Distance from p to the segment a–b, and where along it (0..1) the nearest point is. */
export function nearest(p: Pt, a: Pt, b: Pt): { d: number; at: number } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const at = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return { d: Math.hypot(p.x - a.x - dx * at, p.y - a.y - dy * at), at };
}

const inside = (p: Pt, r: Rect, pad = 0) => p.x >= r.x0 - pad && p.x <= r.x1 + pad && p.y >= r.y0 - pad && p.y <= r.y1 + pad;

/** The string under a point, and which part of it: the nearest line within reach, else a tag. */
export function hitString(p: Pt, strings: readonly TouchString[], reach: number): { string: TouchString; part: StringPart } | null {
  let best: { string: TouchString; part: StringPart; d: number } | null = null;
  for (const s of strings) {
    const n = nearest(p, s.a, s.b);
    if (n.d > reach || (best && n.d >= best.d)) continue;
    const len = dist(s.a, s.b);
    const zone = Math.min(TOUCH.endZone, len * TOUCH.endShare);
    const part = n.at * len <= zone ? 'a' : (1 - n.at) * len <= zone ? 'b' : 'whole';
    best = { string: s, part, d: n.d };
  }
  // A tag right under the finger wins over a string that is merely near.
  if (!best || best.d > 6) {
    const tag = strings.find((s) => s.tag && inside(p, s.tag, 4));
    if (tag) return { string: tag, part: 'whole' };
  }
  return best && { string: best.string, part: best.part };
}

interface Press {
  start: TouchPoint;
  on: { string: TouchString; part: StringPart } | null;
  /** Dragging a string now. */
  dragging: boolean;
  moved: boolean;
}

export class TouchGestures {
  private readonly presses = new Map<number, Press>();

  /** `area`: the part of the picture on screen now. */
  constructor(private readonly area: () => Rect) {}

  get dragging(): boolean {
    return [...this.presses.values()].some((p) => p.dragging);
  }

  down(p: TouchPoint, strings: readonly TouchString[]): TouchIntent[] {
    const on = this.dragging ? null : hitString(p, strings, p.mouse ? TOUCH.mouseReach : TOUCH.reach);
    this.presses.set(p.id, { start: p, on, dragging: false, moved: false });
    return [];
  }

  move(p: TouchPoint): TouchIntent[] {
    const press = this.presses.get(p.id);
    if (!press) return [];
    const out: TouchIntent[] = [];
    if (!press.moved && dist(p, press.start) > (p.mouse ? TOUCH.mouseSlop : TOUCH.slop)) {
      press.moved = true;
      if (press.on && !this.dragging) {
        press.dragging = true;
        out.push({ type: 'grab', stringId: press.on.string.id, part: press.on.part, at: { x: press.start.x, y: press.start.y } });
      }
    }
    if (press.dragging) out.push(this.dragTo(press, p));
    return out;
  }

  up(p: TouchPoint): TouchIntent[] {
    const press = this.presses.get(p.id);
    if (!press) return [];
    this.presses.delete(p.id);
    if (press.dragging) return [{ type: 'drop', remove: press.on!.part === 'whole' && this.isOff(p) }];
    if (press.moved) return [];
    return [{ type: 'tap', stringId: press.on?.string.id ?? null, at: { x: p.x, y: p.y } }];
  }

  /** The browser took the pointer away: a string being moved stays where it is. */
  cancel(id: number): TouchIntent[] {
    const press = this.presses.get(id);
    this.presses.delete(id);
    return press?.dragging ? [{ type: 'drop', remove: false }] : [];
  }

  reset(): void {
    this.presses.clear();
  }

  private isOff(p: Pt): boolean {
    return !inside(p, this.area(), -TOUCH.edge);
  }

  private dragTo(press: Press, p: Pt): TouchIntent {
    const { string: s, part } = press.on!;
    const r = this.area();
    const clamp = (v: number, lo: number, hi: number) => (lo > hi ? v : Math.min(hi, Math.max(lo, v)));
    if (part !== 'whole') return { type: 'drag', part, off: false, at: { x: clamp(p.x, r.x0 + TOUCH.edge, r.x1 - TOUCH.edge), y: clamp(p.y, r.y0 + TOUCH.edge, r.y1 - TOUCH.edge) } };
    const off = this.isOff(p);
    if (off) return { type: 'drag', part, off, at: { x: p.x, y: p.y } };
    // Until it is let go off the edge, both its ends stay in the picture.
    const dx = clamp(p.x - press.start.x, r.x0 + TOUCH.edge - Math.min(s.a.x, s.b.x), r.x1 - TOUCH.edge - Math.max(s.a.x, s.b.x));
    const dy = clamp(p.y - press.start.y, r.y0 + TOUCH.edge - Math.min(s.a.y, s.b.y), r.y1 - TOUCH.edge - Math.max(s.a.y, s.b.y));
    return { type: 'drag', part, off, at: { x: press.start.x + dx, y: press.start.y + dy } };
  }
}
