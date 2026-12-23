import { describe, expect, it } from 'vitest';
import { CALIBRATION, CalibrationSession, applyCalibration, parseCalibration } from '../../src/gestures/calibration';
import { baseThresholds } from '../../src/gestures/pinch';
import { FINGERS, type Finger } from '../../src/model/instruments';

const base = (_f: Finger) => baseThresholds();
const scores = (hi: Finger | null, v: number, rest = 0.02) => Object.fromEntries(FINGERS.map((f) => [f, f === hi ? v : rest])) as Record<Finger, number>;

/** Feeds a session: each prompt for its full time, 30 fps, with the given scores. */
function run(pinchLevel: number, restLevel = 0.02) {
  const s = new CalibrationSession(0);
  let t = 0;
  for (const step of CALIBRATION.steps) {
    for (let k = 0; k < step.ms; k += 33) s.add(t + k, step.what === 'open' ? scores(null, 0, restLevel) : scores(step.what, pinchLevel, restLevel));
    t += step.ms;
  }
  expect(s.stepAt(t)).toBeNull();
  return s.result(123, base);
}

describe('pinch calibration', () => {
  it('walks through open hand and one pinch per finger, about 10 s', () => {
    const s = new CalibrationSession(1000);
    expect(s.stepAt(1000)?.what).toBe('open');
    expect(s.stepAt(3100)?.what).toBe('index');
    const total = CALIBRATION.steps.reduce((a, x) => a + x.ms, 0);
    expect(total).toBeGreaterThanOrEqual(8000);
    expect(total).toBeLessThanOrEqual(12000);
  });

  it('changes nothing for someone whose pinches already score high and whose open hand scores low', () => {
    const c = run(0.95)!;
    for (const f of FINGERS) expect(c.shift[f]).toBe(0);
  });

  it('makes a finger easier when this person pinches it weakly, within the limit', () => {
    // Pinches scoring a little under the start level.
    const weakLevel = base('index').on - 0.1;
    const c = run(weakLevel)!;
    for (const f of FINGERS) {
      expect(c.shift[f]).toBeLessThan(0);
      const th = applyCalibration(base(f), f, c);
      expect(th.on).toBeLessThanOrEqual(weakLevel);
      expect(th.on).toBeGreaterThanOrEqual(base(f).on - CALIBRATION.maxEasier);
      expect(th.off).toBeLessThanOrEqual(th.on - CALIBRATION.minGap);
    }
    // Very weak: capped.
    const weak = run(0.02)!;
    for (const f of FINGERS) expect(weak.shift[f]).toBe(-CALIBRATION.maxEasier);
  });

  it('makes a finger harder when it scores high while not pinched (safety wins)', () => {
    const c = run(0.95, 0.6)!;
    for (const f of FINGERS) expect(c.shift[f]).toBeGreaterThan(0);
    for (const f of FINGERS) expect(c.shift[f]).toBeLessThanOrEqual(CALIBRATION.maxHarder);
  });

  it('no calibration (hand not seen) gives null, and the trained levels are used', () => {
    expect(new CalibrationSession(0).result(1, base)).toBeNull();
    expect(applyCalibration(base('index'), 'index', null)).toEqual(base('index'));
  });

  it('reads back only valid stored calibrations, clamped to the limits', () => {
    expect(parseCalibration(null)).toBeNull();
    expect(parseCalibration('x')).toBeNull();
    expect(parseCalibration({ version: 2, shift: {}, at: 1 })).toBeNull();
    const c = parseCalibration({ version: 1, shift: { index: -5, middle: 'x', ring: 0.05 }, at: 9 })!;
    expect(c.shift).toEqual({ index: -CALIBRATION.maxEasier, middle: 0, ring: 0.05, pinky: 0 });
  });
});
