import { describe, expect, it } from 'vitest';
import { PALM_POINT, PluckDetector, crossing, strengthFromSpeed, type PluckHand } from '../../src/gestures/pluck';
import { GESTURES } from '../../src/gestures/config';
import { HandPersistence } from '../../src/tracking/coasting';
import { toSpace } from '../../src/tracking/space';
import { FINGERTIPS } from '../../src/tracking/types';
import { palmCentre, palmLength } from '../../src/gestures/engine';
import { loadRecording } from '../helpers/synthetic';

const STRING = { id: 1, a: { x: -0.5, y: 0 }, b: { x: 0.5, y: 0 }, pluckable: true };

const FAR = { x: 5, y: 5 };
/** A hand whose index tip is at (x, y); the other points are far away. Palm = 0.1. */
function tipAt(x: number, y: number, blocked = false, extra: Partial<PluckHand> = {}): PluckHand {
  return { id: 7, points: [FAR, { x, y }, FAR, FAR, FAR, FAR], palm: 0.1, blocked, ...extra };
}
/** A whole hand at height y: four fingertips side by side (`lag`: how far each trails the one before), palm centre lower. */
function handAt(y: number, lag = 0, extra: Partial<PluckHand> = {}): PluckHand {
  const tips = [-0.15, -0.05, 0.05, 0.15].map((x, i) => ({ x, y: y - i * lag }));
  return { id: 3, points: [{ x: -0.25, y: y + 0.05 }, ...tips, { x: 0, y: y + 0.15 }], palm: 0.1, blocked: false, ...extra };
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
    expect(p[0]).toMatchObject({ stringId: 1, handId: 7, point: 1, direction: 1 });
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

  it('skips jumps across a gap in tracking (over 300 ms)', () => {
    const d = new PluckDetector();
    d.update([tipAt(0, -0.1)], [STRING], 0);
    expect(d.update([tipAt(0, 0.1)], [STRING], 400)).toHaveLength(0);
  });

  it('a fast move at a low frame rate never jumps over a string (the whole path is tested, crossing time interpolated)', () => {
    const d = new PluckDetector();
    // 7.5 fps: one frame well above the string, the next well below.
    d.update([tipAt(0, -0.3)], [STRING], 0);
    const p = d.update([tipAt(0, 0.1)], [STRING], 133);
    expect(p).toHaveLength(1);
    // It crossed 3/4 of the way through the frame.
    expect(p[0]!.at).toBeCloseTo(100, 0);
  });

  it('a whole-hand swipe is one pluck (a strum), with the strength of the fastest point', () => {
    const d = new PluckDetector();
    // Fingertips one after another (5 ms apart), then the palm centre: all within 50 ms.
    const plucks = [];
    for (let t = 0, y = -0.3; t <= 200; t += 33, y += 0.12) plucks.push(...d.update([handAt(y, 0.02)], [STRING], t));
    expect(plucks).toHaveLength(1);
    // Same move, one fingertip only: weaker or equal.
    const single = new PluckDetector();
    const one = [];
    for (let t = 0, y = -0.3; t <= 200; t += 33, y += 0.12) one.push(...single.update([tipAt(0, y)], [STRING], t));
    expect(plucks[0]!.speed).toBeGreaterThanOrEqual(one[0]!.speed);
  });

  it('after a pinch, or a stroke back too soon to sound, the next stroke is a new one', () => {
    const down = (d: PluckDetector, t: number, id = 3) => [...d.update([handAt(-0.4, 0, { id })], [STRING], t), ...d.update([handAt(0.4, 0, { id })], [STRING], t + 40)];
    const d = new PluckDetector();
    expect(down(d, 0)).toHaveLength(1);
    d.update([handAt(0.4, 0, { blocked: true })], [STRING], 80);
    d.update([handAt(-0.4, 0, { blocked: true })], [STRING], 120);
    expect(d.update([handAt(0.4)], [STRING], 160)).toHaveLength(1);
    // A crossing that turned out to belong to a bow stroke does not swallow the flick after it.
    const e = new PluckDetector();
    const [first] = down(e, 0);
    e.forget(first!);
    e.update([], [STRING], 60);
    expect(down(e, 100)).toHaveLength(1);
  });

  it('the palm centre plucks on its own (fingers curled away from the string)', () => {
    const d = new PluckDetector();
    const palmOnly = (y: number): PluckHand => ({ id: 4, points: [FAR, FAR, FAR, FAR, FAR, { x: 0, y }], palm: 0.1, blocked: false });
    d.update([palmOnly(-0.1)], [STRING], 0);
    const p = d.update([palmOnly(0.1)], [STRING], 33);
    expect(p).toHaveLength(1);
    expect(p[0]!.point).toBe(PALM_POINT);
  });

  it('two separate swipes over 50 ms apart are two plucks', () => {
    const d = new PluckDetector();
    const out = [];
    out.push(...d.update([tipAt(0, -0.1)], [STRING], 0), ...d.update([tipAt(0, 0.1)], [STRING], 33));
    out.push(...d.update([tipAt(0, -0.1)], [STRING], 150));
    expect(out).toHaveLength(2);
  });

  it('the pointing fingertip is the most sensitive pick', () => {
    // 0.7 palm lengths per second: below the normal limit, above the pointer's.
    const slow = (pointing: boolean) => {
      const d = new PluckDetector();
      d.update([tipAt(0, -0.0035, false, { pointing })], [STRING], 0);
      return d.update([tipAt(0, 0.0035, false, { pointing })], [STRING], 100).length;
    };
    expect(slow(false)).toBe(0);
    expect(slow(true)).toBe(1);
  });

  it('a coasting hand plucks along its predicted path; when tracking comes back the correction is silent', () => {
    const d = new PluckDetector();
    d.update([tipAt(0, -0.2)], [STRING], 0);
    d.update([tipAt(0, -0.1)], [STRING], 33);
    // Tracking lost: the predicted path crosses the string.
    const p = d.update([tipAt(0, 0.02, false, { predicted: true })], [STRING], 66);
    expect(p).toHaveLength(1);
    // Back: the real hand stopped just above the string. The path back over it is not a second pluck.
    expect(d.update([tipAt(0, -0.02)], [STRING], 99)).toHaveLength(0);
    // A real pluck later still works.
    expect(d.update([tipAt(0, 0.2)], [STRING], 250)).toHaveLength(1);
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
        points: [...FINGERTIPS.map((i) => toSpace(h.hand.landmarks[i]!, rec.source)), toSpace(palmCentre(h.hand), rec.source)],
        palm: palmLength(h.hand, rec.source),
        blocked: false,
        predicted: h.status !== 'tracked',
      }));
      plucks += d.update(hands, [s], f.t).length;
    }
    expect(plucks).toBeGreaterThan(5);
  });
});
