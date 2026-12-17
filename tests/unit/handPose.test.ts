import { describe, expect, it } from 'vitest';
import { HandPoseTracker, RunningMedian, classifyFacing, facingValue, imageScale, worldHandSize } from '../../src/gestures/handPose';
import { OPEN_HAND, loadRecording, rotated } from '../helpers/synthetic';

const ASPECT = 4 / 3;
const sign = (h: typeof OPEN_HAND) => (h.handedness.label === 'Left' ? 1 : -1);

describe('hand orientation', () => {
  it('the recorded hand faces the camera (palm), and turns side-on and back as it rotates', () => {
    const at = (deg: number) => {
      const h = rotated(OPEN_HAND, deg, ASPECT);
      return facingValue(h, ASPECT, sign(OPEN_HAND));
    };
    expect(at(0)).toBeGreaterThan(0.7);
    expect(Math.abs(at(90))).toBeLessThan(0.25);
    expect(at(180)).toBeLessThan(-0.7);
    expect(classifyFacing(at(0), null)).toBe('palm');
    expect(classifyFacing(at(90), null)).toBe('side');
    expect(classifyFacing(at(180), null)).toBe('back');
  });

  it('every palm-facing recorded hand reads as palm, for both left and right hands', () => {
    for (const name of ['pinch-index', 'stretch', 'still']) {
      const rec = loadRecording(name);
      const aspect = rec.source.width / rec.source.height;
      const trackers = new Map<string, HandPoseTracker>();
      let palm = 0;
      let all = 0;
      for (const f of rec.frames)
        for (const h of f.hands) {
          // Keyed by the label: in these recordings each side is one tracked hand.
          const t = trackers.get(h.handedness.label) ?? new HandPoseTracker();
          trackers.set(h.handedness.label, t);
          all++;
          if (t.update(h, aspect).orientation === 'palm') palm++;
        }
      expect(palm / all, name).toBeGreaterThan(0.9);
    }
  });

  it('has hysteresis at the palm/side edge', () => {
    expect(classifyFacing(0.55, null)).toBe('side');
    expect(classifyFacing(0.6, null)).toBe('palm');
    expect(classifyFacing(0.45, 'palm')).toBe('palm');
    expect(classifyFacing(0.4, 'palm')).toBe('side');
    expect(classifyFacing(-0.6, 'side')).toBe('back');
  });

  it('one frame with a wrong left/right label does not flip palm to back', () => {
    const t = new HandPoseTracker();
    for (let i = 0; i < 10; i++) t.update(OPEN_HAND, ASPECT);
    const flipped = { ...OPEN_HAND, handedness: { label: OPEN_HAND.handedness.label === 'Left' ? 'Right' : 'Left', score: 0.9 } };
    expect(t.update(flipped, ASPECT).orientation).toBe('palm');
  });
});

describe('hand size', () => {
  it('the world size does not change as the hand turns', () => {
    const s0 = worldHandSize(OPEN_HAND);
    for (const deg of [30, 60, 90, 135, 180]) expect(worldHandSize(rotated(OPEN_HAND, deg, ASPECT))).toBeCloseTo(s0, 9);
    expect(s0).toBeGreaterThan(0.05);
    expect(s0).toBeLessThan(0.1);
  });

  it('the image scale stays within 5% as the hand turns (some rigid bone always faces the camera)', () => {
    const s0 = imageScale(OPEN_HAND, ASPECT);
    for (const deg of [30, 60, 90, 135, 180]) {
      const s = imageScale(rotated(OPEN_HAND, deg, ASPECT), ASPECT);
      expect(Math.abs(s / s0 - 1), `${deg}°`).toBeLessThan(0.05);
    }
  });

  it('running median ignores a single wild value', () => {
    const m = new RunningMedian(5);
    for (const v of [1, 1, 1, 1]) m.push(v);
    expect(m.push(9)).toBe(1);
    expect(m.push(NaN)).toBe(1);
  });
});
