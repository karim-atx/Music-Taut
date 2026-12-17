import { describe, expect, it } from 'vitest';
import { PluckDetector, crossing, strengthFromSpeed, type PluckHand } from '../../src/gestures/pluck';
import { GESTURES } from '../../src/gestures/config';
import { HandPersistence } from '../../src/tracking/coasting';
import { toSpace } from '../../src/tracking/space';
import { FINGERTIPS } from '../../src/tracking/types';
import { palmLength } from '../../src/gestures/engine';
import { loadRecording } from '../helpers/synthetic';

const STRING = { id: 1, a: { x: -0.5, y: 0 }, b: { x: 0.5, y: 0 }, pluckable: true };

/** A hand whose index tip is at (x, y); the other tips are far away. Palm = 0.1. */
function tipAt(x: number, y: number, blocked = false): PluckHand {
  const far = { x: 5, y: 5 };
  return { id: 7, tips: [far, { x, y }, far, far, far], palm: 0.1, blocked };
}

/** Sweeps the index tip from y0 to y1 at x over `ms`, 33 ms frames. */
function sweep(d: PluckDetector, x: number, y0: number, y1: number, t0: number, ms: number, blocked = false) {
  const out = [];
  const n = Math.max(1, Math.round(ms / 33));
  for (let i = 0; i <= n; i++) out.push(...d.update([tipAt(x, y0 + ((y1 - y0) * i) / n, blocked)], [STRING], t0 + (ms * i) / n));
  return out;
}

describe('plucking', () => {
  it('finds where a fingertip path crosses a string', () => {
    const c = crossing({ x: 0.25, y: -0.1 }, { x: 0.25, y: 0.1 }, STRING.a, STRING.b);
    expect(c).not.toBeNull();
    expect(c![1]).toBeCloseTo(0.75, 9);
    expect(crossing({ x: 0.25, y: 0.05 }, { x: 0.25, y: 0.1 }, STRING.a, STRING.b)).toBeNull();
  });

  it('a fast flick across the string plucks it once, with position and direction', () => {
    const d = new PluckDetector();
    const p = sweep(d, 0.25, -0.1, 0.1, 0, 100); // 0.2 units in 0.1 s = 2 units/s = 20 palms/s
    expect(p).toHaveLength(1);
    expect(p[0]).toMatchObject({ stringId: 1, handId: 7, tip: 1, direction: 1 });
    expect(p[0]!.position).toBeCloseTo(0.75, 2);
    expect(p[0]!.strength).toBe(1);
  });

  it('crossings slower than about 1 palm per second are silent', () => {
    const d = new PluckDetector();
    expect(sweep(d, 0, -0.04, 0.04, 0, 1200)).toHaveLength(0); // 0.08 units in 1.2 s = 0.67 palms/s
  });

  it('flick speed sets the strength (volume and brightness)', () => {
    const soft = sweep(new PluckDetector(), 0, -0.05, 0.05, 0, 400)[0]!; // 2.5 palms/s
    const hard = sweep(new PluckDetector(), 0, -0.1, 0.1, 0, 132)[0]!; // ~15 palms/s
    expect(soft.strength).toBeGreaterThan(0);
    expect(soft.strength).toBeLessThan(0.5);
    expect(hard.strength).toBeGreaterThan(soft.strength);
    // Any pluck that counts is audible: a small floor.
    expect(strengthFromSpeed(GESTURES.pluck.minSpeed)).toBe(0.05);
    expect(strengthFromSpeed(GESTURES.pluck.fullSpeed)).toBe(1);
  });

  it('a 50 ms lockout stops one flick from plucking twice', () => {
    const d = new PluckDetector();
    // Down through the string and straight back up within 40 ms.
    const a = d.update([tipAt(0, -0.05)], [STRING], 0);
    const b = d.update([tipAt(0, 0.05)], [STRING], 20);
    const c = d.update([tipAt(0, -0.05)], [STRING], 40);
    const e = d.update([tipAt(0, 0.05)], [STRING], 100);
    expect([a, b, c, e].map((x) => x.length)).toEqual([0, 1, 0, 1]);
  });

  it('a pinching (blocked) hand never plucks; a string still settling cannot be plucked', () => {
    expect(sweep(new PluckDetector(), 0, -0.1, 0.1, 0, 100, true)).toHaveLength(0);
    const d = new PluckDetector();
    d.update([tipAt(0, -0.1)], [{ ...STRING, pluckable: false }], 0);
    expect(d.update([tipAt(0, 0.1)], [{ ...STRING, pluckable: false }], 33)).toHaveLength(0);
  });

  it('skips jumps across a gap in tracking (over 160 ms)', () => {
    const d = new PluckDetector();
    d.update([tipAt(0, -0.1)], [STRING], 0);
    expect(d.update([tipAt(0, 0.1)], [STRING], 300)).toHaveLength(0);
  });

  it('flick-fast.json: the recorded flicks pluck a string placed across their path', () => {
    const rec = loadRecording('flick-fast');
    const hp = new HandPersistence({ imageSize: () => rec.source });
    const d = new PluckDetector();
    // A horizontal string through the middle of where the fingertips travel.
    const ys: number[] = [];
    for (const f of rec.frames) for (const h of f.hands) ys.push(toSpace(h.landmarks[8]!, rec.source).y);
    ys.sort((a, b) => a - b);
    const y = ys[Math.floor(ys.length / 2)]!;
    const s = { id: 1, a: { x: -2, y }, b: { x: 2, y }, pluckable: true };
    let plucks = 0;
    for (const f of rec.frames) {
      const hands = hp.update(f.hands, f.t).map((h) => ({
        id: h.id,
        tips: FINGERTIPS.map((i) => toSpace(h.hand.landmarks[i]!, rec.source)),
        palm: palmLength(h.hand, rec.source),
        blocked: h.status !== 'tracked',
      }));
      plucks += d.update(hands, [s], f.t).length;
    }
    expect(plucks).toBeGreaterThan(5);
  });
});
