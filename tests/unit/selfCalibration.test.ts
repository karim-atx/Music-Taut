/**
 * Guarded self-calibration of the picker-mode distance start (Round 3,
 * src/gestures/selfCalibration.ts): learns while playing, moves `on` only
 * within safe limits, and a run of false pinches cannot pull it up.
 */
import { describe, expect, it } from 'vitest';
import { GESTURES } from '../../src/gestures/config';
import { DistanceSelfCalibration } from '../../src/gestures/selfCalibration';

const C = GESTURES.pinch.selfCal;
const BASE = GESTURES.pinch.distance.on;

/** `n` pinches held 400 ms at distance `d`, and `frames` still, open, palm-on frames at distance `open`. */
function teach(s: DistanceSelfCalibration, n: number, d: number, frames: number, open: number): void {
  for (let i = 0; i < frames; i++) s.openFrame(open, 0.1, 'palm');
  for (let i = 0; i < n; i++) s.pinchEnded([d, d, d], 400, false);
}

describe('distance self-calibration', () => {
  it('nothing changes before enough pinches and open frames', () => {
    const s = new DistanceSelfCalibration();
    teach(s, C.minTouches - 1, 0.05, C.minOpen + 40, 0.9);
    expect(s.on).toBe(BASE);
  });

  it('a player whose touches read far apart (0.2) gets a looser start, at most hi × the shipped level', () => {
    const s = new DistanceSelfCalibration();
    teach(s, 10, 0.2, 200, 0.9);
    expect(s.on).toBeGreaterThan(BASE);
    expect(s.on).toBeLessThanOrEqual(BASE * C.hi + 1e-9);
  });

  it('a player whose touches read very close (0.08) gets a tighter start, at least lo × the shipped level', () => {
    const s = new DistanceSelfCalibration();
    teach(s, 10, 0.08, 200, 0.9);
    expect(s.on).toBeLessThan(BASE);
    expect(s.on).toBeGreaterThanOrEqual(BASE * C.lo - 1e-9);
  });

  it('false pinches (touch samples near the open level) cannot raise the start above openK × the open level', () => {
    const s = new DistanceSelfCalibration();
    teach(s, 30, 0.4, 200, 0.5);
    expect(s.on).toBeLessThanOrEqual(Math.max(BASE * C.lo, C.openK * 0.5) + 1e-9);
  });

  it('ignores fists, short pinches, side-on and moving open frames', () => {
    const s = new DistanceSelfCalibration();
    for (let i = 0; i < 10; i++) {
      s.pinchEnded([0.2, 0.2, 0.2], 400, true);
      s.pinchEnded([0.2, 0.2, 0.2], C.minHoldMs - 50, false);
    }
    for (let i = 0; i < 200; i++) {
      s.openFrame(0.9, 0.1, 'side');
      s.openFrame(0.9, C.maxOpenSpeed + 1, 'palm');
    }
    expect(s.state).toMatchObject({ touches: 0, openFrames: 0, on: BASE });
  });

  it('tightenOnly never loosens; reset forgets; disabled always gives the shipped level', () => {
    const t = new DistanceSelfCalibration({ ...C, tightenOnly: true });
    teach(t, 10, 0.2, 200, 0.9);
    expect(t.on).toBeLessThanOrEqual(BASE);
    const s = new DistanceSelfCalibration();
    teach(s, 10, 0.2, 200, 0.9);
    s.reset();
    expect(s.on).toBe(BASE);
    const off = new DistanceSelfCalibration({ ...C, enabled: false });
    teach(off, 10, 0.2, 200, 0.9);
    expect(off.on).toBe(BASE);
  });
});
