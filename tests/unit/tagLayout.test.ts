import { describe, expect, it } from 'vitest';
import { INSTRUMENTS } from '../../src/model/instruments';
import { noteLabelBox, placeTags, type Box, type Pt } from '../../src/render/tagLayout';
import { hexToRgb, textOn } from '../../src/render/theme';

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
    const boxes = at.map((c) => boxOf(c!));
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

describe('many strings', () => {
  const crossed = (s: { a: Pt; b: Pt }, r: Box) => {
    for (let k = 0; k <= 1; k += 0.005) {
      const x = s.a.x + (s.b.x - s.a.x) * k;
      const y = s.a.y + (s.b.y - s.a.y) * k;
      if (x > r.x0 && x < r.x1 && y > r.y0 && y < r.y1) return true;
    }
    return false;
  };
  const check = (strings: { a: Pt; b: Pt }[], area = screen) => {
    const notes = strings.map((s) => noteLabelBox(s.a, s.b, 'D4', 1));
    const at = placeTags(strings.map((s) => ({ ...s, ...tagSize })), notes, area, 1);
    const boxes = at.flatMap((c) => (c ? [boxOf(c)] : []));
    boxes.forEach((b, i) => {
      for (const s of strings) expect(crossed(s, b)).toBe(false);
      for (const n of notes) expect(overlaps(b, n)).toBe(false);
      boxes.forEach((c, j) => expect(i !== j && overlaps(b, c)).toBe(false));
      expect(b.x0 >= area.x0 && b.x1 <= area.x1 && b.y0 >= area.y0 && b.y1 <= area.y1).toBe(true);
    });
    return at;
  };
  const row = (n: number, gap: number, x0: number, x1: number) => Array.from({ length: n }, (_, i) => ({ a: { x: x0, y: 100 + i * gap }, b: { x: x1, y: 100 + i * gap } }));

  it('six close strings: tags go beside the ends, never on a string, a note name or each other', () => {
    expect(check(row(6, 37, 110, 280)).filter((c) => c)).toHaveLength(6);
  });

  it('no room at all: the tag is left out', () => {
    const at = check(row(6, 20, 10, 380));
    expect(at.some((c) => c === null)).toBe(true);
    expect(at.some((c) => c !== null)).toBe(true);
  });

  it('steep and crossing strings: beside them', () => {
    const at = check([{ a: { x: 200, y: 100 }, b: { x: 200, y: 600 } }, { a: { x: 60, y: 300 }, b: { x: 340, y: 420 } }]);
    expect(at.every((c) => c !== null)).toBe(true);
  });
});

describe('tag text', () => {
  it('is at least 4.5:1 on every instrument colour, light and dark', () => {
    const lum = (hex: string) => {
      const [r, g, b] = hexToRgb(hex).map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    for (const mode of ['light', 'dark'] as const)
      for (const i of INSTRUMENTS) {
        const [hi, lo] = [lum(i.colour[mode]), lum(textOn(i.id, { mode, memphisInk: '#1D1B3A' }))].sort((x, y) => y - x);
        expect((hi! + 0.05) / (lo! + 0.05), `${i.id} ${mode}`).toBeGreaterThanOrEqual(4.5);
      }
  });
});
