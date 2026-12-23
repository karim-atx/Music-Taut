/** Strings that feel a finger (render/feel.ts) and the note dial (render/noteDial.ts). */
import { describe, expect, it } from 'vitest';
import { FEEL, feel, leanAt } from '../../src/render/feel';
import { dialMarks } from '../../src/render/noteDial';

const a = { x: 0, y: 0 };
const b = { x: 400, y: 0 };
const at = (y: number, x = 200) => feel(a, b, [{ tips: [{ x, y }], palm: 100 }])[0];

describe('feel', () => {
  it('warmer the nearer, nothing out of reach or beyond the ends', () => {
    expect(at(80)).toBeUndefined();
    expect(at(10, -30)).toBeUndefined();
    expect(at(10)!.near).toBeGreaterThan(at(40)!.near);
    expect(at(10, 100)!.x).toBeCloseTo(0.25, 5);
  });
  it('leans towards the finger, never far, and smoothly as it passes through', () => {
    expect(at(20)!.lean.y).toBeGreaterThan(0);
    expect(at(-20)!.lean.y).toBeLessThan(0);
    let before = at(-69)!.lean.y;
    let most = 0;
    for (let y = -68; y < 69; y++) {
      const now = at(y)!.lean.y;
      expect(Math.abs(now - before)).toBeLessThan(0.8);
      most = Math.max(most, Math.abs(now));
      before = now;
    }
    expect(most).toBeCloseTo(FEEL.lean, 0);
  });
  it('the ends stay where they are', () => {
    const t = at(20)!;
    expect([leanAt(t, 0), leanAt(t, t.x), leanAt(t, 1)]).toEqual([0, 1, 0]);
  });
  it('one place for each hand: its nearest fingertip', () => {
    const f = feel(a, b, [{ tips: [{ x: 100, y: 50 }, { x: 130, y: 10 }], palm: 100 }, { tips: [{ x: 300, y: 20 }], palm: 100 }]);
    expect(f.map((t) => +t.x.toFixed(3))).toEqual([0.325, 0.75]);
  });
});

describe('note dial', () => {
  const names = ['C5', 'A4', 'G4', 'E4', 'D4'];
  it('shows the note in the middle and its neighbours, lower ones to the right', () => {
    const marks = dialMarks({ names, at: 2, current: 2 });
    expect(marks.map((m) => m.name)).toEqual(['A4', 'G4', 'E4']);
    expect(marks.find((m) => m.current)).toMatchObject({ name: 'G4', x: 0, alpha: 1 });
    expect(marks[2]!.x).toBeGreaterThan(0);
  });
  it('turns towards the next note before the note changes, and stops at the ends', () => {
    expect(dialMarks({ names, at: 2.4, current: 2 }).find((m) => m.current)!.x).toBeLessThan(0);
    expect(dialMarks({ names, at: 0, current: 0 }).map((m) => m.name)).toEqual(['C5', 'A4']);
  });
});
