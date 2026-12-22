import { describe, expect, it } from 'vitest';
import { DWELL, DwellSelector } from '../../src/gestures/dwell';

const box = (key: string, x: number) => ({ key, x0: x, y0: 0, x1: x + 10, y1: 10 });
const targets = [box('a', 0), box('b', 20)];

describe('choosing by pointing (dwell)', () => {
  it('selects after the dwell time on one target, once (no repeat)', () => {
    const d = new DwellSelector<string>({ dwellMs: DWELL.pickMs, repeatMs: 0 });
    let picked: string[] = [];
    for (let t = 0; t <= 1500; t += 33) {
      const s = d.update(t, { x: 5, y: 5 }, targets);
      if (s.selected) picked.push(s.selected);
      if (t === 198) expect(s.progress).toBeGreaterThan(0.4);
    }
    expect(picked).toEqual(['a']);
    // Moving to another target starts over.
    picked = [];
    for (let t = 1500; t <= 2100; t += 33) {
      const s = d.update(t, { x: 25, y: 5 }, targets);
      if (s.selected) picked.push(s.selected);
    }
    expect(picked).toEqual(['b']);
  });

  it('repeats every repeatMs while it stays (cycling a string), and a short dropout does not restart it', () => {
    const d = new DwellSelector<string>({ dwellMs: DWELL.fixMs, repeatMs: DWELL.fixRepeatMs });
    const at: number[] = [];
    for (let t = 0; t <= 2200; t += 33) {
      const lost = t > 300 && t < 400; // a dropped frame or two
      const s = d.update(t, lost ? null : { x: 5, y: 5 }, targets);
      if (s.selected) at.push(t);
    }
    expect(at.map((t) => Math.round(t / 100))).toEqual([5, 13, 21]);
  });

  it('nothing is selected by passing through, or with no point', () => {
    const d = new DwellSelector<string>({ dwellMs: 400, repeatMs: 0 });
    for (let t = 0; t <= 1000; t += 33) expect(d.update(t, { x: (t / 1000) * 40, y: 5 }, targets).selected).toBeNull();
    for (let t = 1000; t <= 2000; t += 33) expect(d.update(t, null, targets)).toEqual({ hover: null, progress: 0, selected: null });
  });
});
