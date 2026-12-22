import { describe, expect, it } from 'vitest';
import { noteLabelBox, placeTags, type Box } from '../../src/render/tagLayout';

const screen: Box = { x0: 6, y0: 6, x1: 384, y1: 838 };
const tagSize = { w: 60, h: 25 };
const boxOf = (c: { x: number; y: number }) => ({ x0: c.x - tagSize.w / 2, y0: c.y - tagSize.h / 2, x1: c.x + tagSize.w / 2, y1: c.y + tagSize.h / 2 });
const overlaps = (p: Box, q: Box) => p.x0 < q.x1 && q.x0 < p.x1 && p.y0 < q.y1 && q.y0 < p.y1;

describe('string tags', () => {
  it('a lone string: the tag stays 24 px below its middle, as before', () => {
    const [c] = placeTags([{ a: { x: 100, y: 400 }, b: { x: 300, y: 400 }, ...tagSize }], [noteLabelBox({ x: 100, y: 400 }, { x: 300, y: 400 }, 'A3', 1)], screen, 1);
    expect(c).toEqual({ x: 200, y: 424 });
  });

  it('two strings 30 px apart: the upper tag does not cover the lower string\'s note name, nor the other tag', () => {
    const strings = [
      { a: { x: 80, y: 400 }, b: { x: 320, y: 400 } },
      { a: { x: 80, y: 430 }, b: { x: 320, y: 430 } },
    ];
    const notes = strings.map((s, i) => noteLabelBox(s.a, s.b, i ? 'C4' : 'G3', 1));
    // Where the old rule put it (24 px straight down) does cover the lower note name:
    expect(overlaps(boxOf({ x: 200, y: 424 }), notes[1]!)).toBe(true);
    const at = placeTags(strings.map((s) => ({ ...s, ...tagSize })), notes, screen, 1);
    const boxes = at.map(boxOf);
    for (const b of boxes) for (const n of notes) expect(overlaps(b, n)).toBe(false);
    expect(overlaps(boxes[0]!, boxes[1]!)).toBe(false);
  });

  it('a string at the screen edge: its tag is moved inside the screen, never cut off', () => {
    const s = { a: { x: -50, y: 830 }, b: { x: 30, y: 830 } };
    const [c] = placeTags([{ ...s, ...tagSize }], [], screen, 1);
    const b = boxOf(c!);
    expect(b.x0).toBeGreaterThanOrEqual(screen.x0);
    expect(b.y1).toBeLessThanOrEqual(screen.y1);
    expect(b.x1).toBeLessThanOrEqual(screen.x1);
  });

  it('the note name box sits where the strings renderer draws it: 16 px off the middle, upper side', () => {
    const n = noteLabelBox({ x: 0, y: 100 }, { x: 200, y: 100 }, 'A3', 1);
    expect((n.y0 + n.y1) / 2).toBeCloseTo(84);
    expect((n.x0 + n.x1) / 2).toBeCloseTo(100);
  });
});
