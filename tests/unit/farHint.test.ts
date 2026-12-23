import { describe, expect, it } from 'vitest';
import { FarHint } from '../../src/tracking/farHint';
import { handSize } from '../../src/tracking/handBox';
import { OPEN_HAND, placed } from '../helpers/synthetic';
import type { PoseFrame } from '../../src/tracking/types';

const ASPECT = 16 / 9;
/** A body at (cx, 0.5) with shoulders `s` wide (share of frame width), wrists at chest height. */
const body = (cx: number, s: number): PoseFrame => ({
  wrists: [{ x: cx - s * 0.6, y: 0.6 }, { x: cx + s * 0.6, y: 0.6 }],
  centre: { x: cx, y: 0.45 },
  box: { x0: cx - s, y0: 0.3, x1: cx + s, y1: 1 },
  shoulderWidth: s,
});

describe('"Come a bit closer" hint', () => {
  it('shows when a body is seen but no hands for 2 s, or all hands are tiny for 1.5 s; hides 0.8 s after', () => {
    const f = new FarHint();
    let t = 0;
    for (; t < 1900; t += 100) expect(f.update([], [body(0.5, 0.08)], t, ASPECT)).toBe(false);
    for (; t < 2300; t += 100) f.update([], null, t, ASPECT);
    expect(f.visible).toBe(true);
    // Hands found and big: it hides after 0.8 s.
    const big = placed(OPEN_HAND, 0.5, 0.6, 1.5);
    f.update([big], null, t, ASPECT);
    expect(f.visible).toBe(true);
    t += 900;
    expect(f.update([big], null, t, ASPECT)).toBe(false);

    const g = new FarHint();
    const tiny = placed(OPEN_HAND, 0.5, 0.6, 0.15);
    expect(handSize(tiny, ASPECT)).toBeLessThan(0.07);
    for (t = 0; t < 1400; t += 100) expect(g.update([tiny], null, t, ASPECT)).toBe(false);
    expect(g.update([tiny], null, 1600, ASPECT)).toBe(true);
    // Nobody at all (no body, no hands): no hint.
    const h = new FarHint();
    for (t = 0; t < 5000; t += 100) expect(h.update([], null, t, ASPECT)).toBe(false);
  });
});
