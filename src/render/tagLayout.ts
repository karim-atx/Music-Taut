/**
 * Where each pinned string's instrument tag goes (PLAN.md, Instrument preview and fixing): near its string, but
 * never over another string's note name, another tag, or past the screen edge. No canvas: plain geometry, tested
 * in tests/unit/tagLayout.test.ts.
 */
export interface Pt {
  x: number;
  y: number;
}
export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Where render/strings.ts draws a string's note name: 16 px off the middle, on the string's upper side. */
export function noteLabelBox(a: Pt, b: Pt, label: string, dpr: number): Box {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const side = ny < 0 ? 1 : -1;
  const cx = (a.x + b.x) / 2 + nx * side * 16 * dpr;
  const cy = (a.y + b.y) / 2 + ny * side * 16 * dpr;
  // JetBrains Mono at 11 px: about 0.62 em per character; a little room around it.
  const w = (label.length * 6.8 + 6) * dpr;
  const h = 16 * dpr;
  return { x0: cx - w / 2, y0: cy - h / 2, x1: cx + w / 2, y1: cy + h / 2 };
}

const overlaps = (p: Box, q: Box) => p.x0 < q.x1 && q.x0 < p.x1 && p.y0 < q.y1 && q.y0 < p.y1;

/**
 * Places the tags in order. Each tries, in turn: 24 px below its string's middle (where it always was), further
 * below, then along the string (40% / 60%, 25% / 75%), then on the far side of its note name; the first spot clear
 * of every note name and the tags placed before it wins (else the first). Every spot is moved inside `screen`.
 * Returns each tag's centre.
 */
export function placeTags(tags: readonly { a: Pt; b: Pt; w: number; h: number }[], notes: readonly Box[], screen: Box, dpr: number): Pt[] {
  const placed: Box[] = [];
  const out: Pt[] = [];
  for (const t of tags) {
    const along = [0.5, 0.4, 0.6, 0.25, 0.75];
    const candidates: Pt[] = [];
    for (const f of along) {
      const x = t.a.x + (t.b.x - t.a.x) * f;
      const y = t.a.y + (t.b.y - t.a.y) * f;
      candidates.push({ x, y: y + 24 * dpr }, { x, y: y + 40 * dpr }, { x, y: y - 24 * dpr }, { x, y: y - 40 * dpr });
    }
    const boxAt = (c: Pt): Box => {
      const x = Math.min(screen.x1 - t.w / 2, Math.max(screen.x0 + t.w / 2, c.x));
      const y = Math.min(screen.y1 - t.h / 2, Math.max(screen.y0 + t.h / 2, c.y));
      return { x0: x - t.w / 2, y0: y - t.h / 2, x1: x + t.w / 2, y1: y + t.h / 2 };
    };
    const boxes = candidates.map(boxAt);
    const free = boxes.find((b) => !notes.some((n) => overlaps(b, n)) && !placed.some((p) => overlaps(b, p))) ?? boxes[0]!;
    placed.push(free);
    out.push({ x: (free.x0 + free.x1) / 2, y: (free.y0 + free.y1) / 2 });
  }
  return out;
}
