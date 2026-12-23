import { describe, expect, it } from 'vitest';
import { SLOW_HINT, SlowHint } from '../../src/tracking/slowHint';

const run = (h: SlowHint, from: number, to: number, fps: number, hands: number) => {
  let shown = false;
  for (let t = from; t <= to; t += 250) shown = h.update(fps, hands, t);
  return shown;
};

describe('slow two-hand tracking: one kind message, once', () => {
  it(`shows after ${SLOW_HINT.sustainMs / 1000} s with two hands under ${SLOW_HINT.minFps} updates a second, for ${SLOW_HINT.showMs / 1000} s`, () => {
    const h = new SlowHint();
    expect(run(h, 0, SLOW_HINT.sustainMs - 500, 9, 2)).toBe(false);
    expect(run(h, SLOW_HINT.sustainMs - 250, SLOW_HINT.sustainMs + 250, 9, 2)).toBe(true);
    expect(h.done).toBe(true);
    // Hides by itself after a while, and never shows again (even if still slow, even after a new session).
    expect(run(h, SLOW_HINT.sustainMs + 500, SLOW_HINT.sustainMs + SLOW_HINT.showMs + 500, 9, 2)).toBe(false);
    h.reset();
    expect(run(h, 60_000, 120_000, 5, 2)).toBe(false);
  });

  it('fast devices never see it; one hand or none does not count', () => {
    const fast = new SlowHint();
    expect(run(fast, 0, 60_000, 25, 2)).toBe(false);
    const oneHand = new SlowHint();
    expect(run(oneHand, 0, 60_000, 8, 1)).toBe(false);
    expect(run(oneHand, 60_250, 60_250 + SLOW_HINT.sustainMs - 1000, 8, 0)).toBe(false);
  });

  it('only slow time with two hands adds up; a fast stretch starts it again', () => {
    const h = new SlowHint();
    run(h, 0, 10_000, 9, 2);
    run(h, 10_250, 30_000, 9, 1); // one hand: paused, not reset
    expect(run(h, 30_250, 35_500, 9, 2)).toBe(true);
    const k = new SlowHint();
    run(k, 0, 10_000, 9, 2);
    run(k, 10_250, 11_000, 20, 2); // fast with two hands: starts again
    expect(run(k, 11_250, 20_000, 9, 2)).toBe(false);
  });
});
