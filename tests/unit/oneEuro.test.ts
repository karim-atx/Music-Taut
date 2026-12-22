import { describe, expect, it } from 'vitest';
import { TRACKING } from '../../src/tracking/config';
import { HandSmoother, OneEuroFilter } from '../../src/tracking/oneEuro';
import type { HandFrame } from '../../src/tracking/types';

/** Deterministic noise in [-1, 1]. */
function noise(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return (s / 4294967296) * 2 - 1;
  };
}

const rms = (xs: number[]) => Math.sqrt(xs.reduce((a, x) => a + x * x, 0) / xs.length);

describe('OneEuroFilter', () => {
  it('returns the first value unchanged', () => {
    const f = new OneEuroFilter(() => TRACKING.oneEuro.image);
    expect(f.filter(0.42, 0)).toBe(0.42);
  });

  // Round 2b: the display filter is lighter (1.5/5, less lag): under half at 30 fps, under 60% at 8 fps.
  it('cuts the wobble of a still point by about half, at 30 fps and at 8 fps', () => {
    for (const fps of [30, 8]) {
      const f = new OneEuroFilter(() => TRACKING.oneEuro.image);
      const rand = noise(7);
      const raw: number[] = [];
      const out: number[] = [];
      for (let i = 0; i < 300; i++) {
        const x = 0.5 + 0.002 * rand();
        const y = f.filter(x, (i * 1000) / fps);
        if (i > 30) {
          raw.push(x - 0.5);
          out.push(y - 0.5);
        }
      }
      expect(rms(out), `${fps} fps`).toBeLessThan(rms(raw) * (fps >= 30 ? 0.5 : 0.6));
    }
  });

  it('keeps up with a fast flick: under 40 ms behind while moving, and settles on the end point', () => {
    // 0.6 frame widths per second (about 6 palm lengths per second) for 300 ms.
    for (const fps of [30, 7.5]) {
      const f = new OneEuroFilter(() => TRACKING.oneEuro.image);
      let maxLag = 0;
      let y = 0;
      for (let t = 0; t <= 1500; t += 1000 / fps) {
        const x = t < 300 ? 0.6 * (t / 1000) : 0.18;
        y = f.filter(x, t);
        if (t < 300) maxLag = Math.max(maxLag, x - y);
      }
      expect((maxLag / 0.6) * 1000, `${fps} fps`).toBeLessThan(40);
      expect(y).toBeCloseTo(0.18, 3);
    }
  });

  it('uses timestamps, not frame counts: the same motion filters the same at different frame rates', () => {
    const run = (fps: number) => {
      const f = new OneEuroFilter(() => ({ minCutoff: 1, beta: 0, dCutoff: 1 }));
      let y = 0;
      for (let t = 0; t <= 500; t += 1000 / fps) y = f.filter(t < 1 ? 0 : 1, t);
      return y;
    };
    // A step from 0 to 1, read 500 ms later: close at 30 fps and 60 fps.
    expect(Math.abs(run(30) - run(60))).toBeLessThan(0.05);
  });

  it('ignores a repeated timestamp', () => {
    const f = new OneEuroFilter(() => TRACKING.oneEuro.image);
    f.filter(0, 0);
    const a = f.filter(1, 33);
    expect(f.filter(5, 33)).toBe(a);
  });

  it('reads the parameters on every call, so dev panel sliders apply at once', () => {
    let params = { minCutoff: 0.01, beta: 0, dCutoff: 1 };
    const f = new OneEuroFilter(() => params);
    f.filter(0, 0);
    const slow = f.filter(1, 33);
    params = { minCutoff: 1000, beta: 0, dCutoff: 1 };
    const fast = f.filter(1, 66);
    expect(slow).toBeLessThan(0.01);
    expect(fast).toBeGreaterThan(0.99);
  });
});

describe('HandSmoother', () => {
  it('filters every landmark in both image and world coordinates', () => {
    const pts = (v: number) => Array.from({ length: 21 }, () => ({ x: v, y: v, z: v }));
    const hand = (v: number): HandFrame => ({ handedness: { label: 'Left', score: 1 }, landmarks: pts(v), worldLandmarks: pts(v / 10) });
    const s = new HandSmoother(
      () => ({ minCutoff: 1, beta: 0, dCutoff: 1 }),
      () => ({ minCutoff: 1, beta: 0, dCutoff: 1 }),
    );
    s.smooth(hand(0), 0);
    const out = s.smooth(hand(1), 33);
    for (const p of out.landmarks) expect(p.x).toBeGreaterThan(0), expect(p.x).toBeLessThan(0.5);
    for (const p of out.worldLandmarks) expect(p.z).toBeGreaterThan(0), expect(p.z).toBeLessThan(0.05);
    expect(out.handedness.label).toBe('Left');
  });
});
