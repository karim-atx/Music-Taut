import { describe, expect, it } from 'vitest';
import { SLOW_HINT, SlowHint } from '../../src/tracking/slowHint';

describe('"hand tracking is slow" hint (Round 3)', () => {
  it(`shows after ${SLOW_HINT.sustainMs / 1000} s under ${SLOW_HINT.minFps} results a second, not before`, () => {
    const h = new SlowHint();
    let shown = false;
    for (let t = 0; t < SLOW_HINT.sustainMs - 500; t += 250) shown = h.update(4, t);
    expect(shown).toBe(false);
    for (let t = SLOW_HINT.sustainMs - 500; t <= SLOW_HINT.sustainMs + 500; t += 250) shown = h.update(4, t);
    expect(shown).toBe(true);
  });

  it('a slow moment (a few seconds) does not show it; once shown, it hides after tracking is fast again', () => {
    const h = new SlowHint();
    for (let t = 0; t < 5000; t += 250) h.update(3, t);
    for (let t = 5000; t < 30_000; t += 250) expect(h.update(20, t)).toBe(false);
    for (let t = 30_000; t < 50_000; t += 250) h.update(4, t);
    expect(h.visible).toBe(true);
    for (let t = 50_000; t < 54_000; t += 250) expect(h.update(15, t)).toBe(true);
    expect(h.update(15, 56_000)).toBe(false);
  });
});
