/** Smooth drawing between measurements (src/render/glide.ts). */
import { describe, expect, it } from 'vitest';
import { GLIDE, HandGlide, StringGlide } from '../../src/render/glide';
import type { TrackedHand } from '../../src/tracking/coasting';
import { ringScale } from '../../src/render/pinchRings';
import { OPEN_HAND, placed } from '../helpers/synthetic';

const SIZE = { width: 1280, height: 720 };
/** Measured every `every` ms, drawn every 1/60 s: where the wrist is drawn. */
function draw(path: (t: number) => number, every: number, ms: number, status: (t: number) => 'tracked' | 'coasting' = () => 'tracked'): { t: number; x: number; measured: number }[] {
  const g = new HandGlide();
  const out: { t: number; x: number; measured: number }[] = [];
  let hand: TrackedHand | null = null;
  let next = 0;
  for (let t = 0; t < ms; t += 1000 / 60) {
    while (next <= t) {
      const h = placed(OPEN_HAND, path(next), 0.6);
      hand = { id: 1, status: status(next), hand: h, contact: h, raw: { ...h }, opacity: 1, sinceSeenMs: 0, seenAt: next, speed: 0, age: 9 };
      next += every;
    }
    out.push({ t, x: g.frame([hand!], t, SIZE)[0]!.hand.landmarks[0]!.x, measured: hand!.hand.landmarks[0]!.x });
  }
  return out;
}
const steps = (xs: readonly number[]) => xs.slice(1).map((x, i) => x - xs[i]!);
const spread = (d: readonly number[]) => Math.max(...d) - Math.min(...d);

describe('hands between measurements', () => {
  it('a hand moving evenly is drawn moving evenly, and no further behind than its measurements', () => {
    for (const every of [33, 66, 100]) {
      const r = draw((t) => 0.2 + t / 4000, every, 1500).filter((p) => p.t > 600);
      const drawn = steps(r.map((p) => p.x));
      expect(spread(drawn), `every ${every} ms`).toBeLessThan(0.2 * spread(steps(r.map((p) => p.measured))));
      expect(Math.min(...drawn)).toBeGreaterThan(0);
      const behind = (k: 'x' | 'measured') => r.reduce((s, p) => s + Math.abs(draw0(p.t) - p[k]), 0) / r.length;
      expect(behind('x')).toBeLessThan(behind('measured'));
    }
  });

  it('a still hand that trembles is not pushed on: it is drawn at most as far off as measured', () => {
    const tremble = (t: number) => 0.5 + 0.0006 * Math.sin(t * 12.9898);
    const r = draw(tremble, 66, 3000);
    expect(spread(r.map((p) => p.x))).toBeLessThanOrEqual(spread(r.map((p) => p.measured)) * 1.05);
  });

  it('a hand that stops comes to rest on its measurement, hardly passing it', () => {
    const r = draw((t) => 0.2 + Math.min(t, 700) / 2500, 66, 1600);
    const end = r.at(-1)!;
    expect(end.x).toBeCloseTo(end.measured, 4);
    const over = Math.max(...r.map((p) => p.x)) - end.measured;
    expect(over).toBeLessThan((GLIDE.aheadMs / 2500) * 1.1);
  });

  it('a lost hand is drawn on without a jump', () => {
    const r = draw((t) => 0.2 + t / 4000, 66, 900, (t) => (t > 500 ? 'coasting' : 'tracked'));
    expect(Math.max(...steps(r.map((p) => p.x)).map(Math.abs))).toBeLessThan(0.02);
  });
});

describe('strings between measurements', () => {
  const s = { id: 1, a: { x: 0, y: 0 }, b: { x: 1, y: 0 } };
  it('a held end is drawn at the drawn fingers; let go, it goes smoothly to its pin', () => {
    const g = new StringGlide();
    const held = { measured: { x: 1, y: 0 }, drawn: { x: 1.1, y: 0.05 } };
    expect(g.frame(s, [held], 0, false)).toEqual({ a: s.a, b: held.drawn });
    const xs: number[] = [];
    for (let t = 16; t < 400; t += 16) xs.push(g.frame(s, [], t, false).b.x);
    expect(xs[0]).toBeLessThan(1.1);
    expect(steps(xs).every((d) => d <= 0)).toBe(true);
    expect(xs.at(-1)).toBe(1);
  });

  it('a string moved by touch is drawn where it is', () => {
    const g = new StringGlide();
    g.frame(s, [], 0, true);
    const moved = { id: 1, a: { x: 0.4, y: 0.2 }, b: { x: 0.9, y: 0.2 } };
    expect(g.frame(moved, [], 16, true)).toEqual({ a: moved.a, b: moved.b });
  });
});

it('rings fit the hand: full size close up, half at most for a far one', () => {
  expect(ringScale(200)).toBe(1);
  expect(ringScale(77)).toBeCloseTo(0.7, 5);
  expect(ringScale(20)).toBe(0.5);
});

/** The even path of the first test. */
function draw0(t: number): number {
  const p = (x: number) => placed(OPEN_HAND, x, 0.6).landmarks[0]!.x;
  return p(0.2 + t / 4000);
}
