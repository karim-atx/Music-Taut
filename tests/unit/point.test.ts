import { describe, expect, it } from 'vitest';
import { HandPinch } from '../../src/gestures/pinch';
import { HandPoseTracker } from '../../src/gestures/handPose';
import { isPointShape, pointShape } from '../../src/gestures/point';
import { GESTURES } from '../../src/gestures/config';
import { OPEN_HAND, folded, loadRecording, pinching, pointingHand, rotated } from '../helpers/synthetic';
import type { HandFrame } from '../../src/tracking/types';

const ASPECT = 4 / 3;
function shapeOf(h: HandFrame) {
  const pose = new HandPoseTracker();
  let s = pose.update(h, ASPECT);
  for (let i = 0; i < 5; i++) s = pose.update(h, ASPECT);
  return pointShape(h, s, ASPECT);
}
/** Synthetic hands: the temporal rules with the hand-tuned score (see pinch.test.ts). */
const SCORE = { cfg: { ...GESTURES.pinch, detector: 'score' as const } };
function hold(h: HandFrame, ms = 400, dt = 33) {
  const p = new HandPinch(SCORE);
  let s = p.update(h, 'tracked', 0, ASPECT);
  for (let t = dt; t <= ms; t += dt) s = p.update(h, 'tracked', t, ASPECT);
  return s;
}

describe('point pose', () => {
  it('a pointing hand reads as pointing at palm-on, 45° and side-on; an open hand, a fist and pinches do not', () => {
    for (const yaw of [0, 45, 90]) {
      const s = shapeOf(rotated(pointingHand(), yaw, ASPECT));
      expect(isPointShape(s, GESTURES.point.enter), `yaw ${yaw}: ${JSON.stringify(s)}`).toBe(true);
    }
    expect(isPointShape(shapeOf(OPEN_HAND), GESTURES.point.enter)).toBe(false);
    expect(isPointShape(shapeOf(folded(OPEN_HAND, ['index', 'middle', 'ring', 'pinky'])), GESTURES.point.enter)).toBe(false);
    expect(isPointShape(shapeOf(pinching(folded(OPEN_HAND, ['middle', 'ring', 'pinky'], [30, 40, 25]), 'index')), GESTURES.point.enter)).toBe(false);
  });

  it('with only half-bent other fingers it is not a point (that shape is a middle-finger pinch with the index straight)', () => {
    const s = shapeOf(pointingHand(OPEN_HAND, true));
    expect(isPointShape(s, GESTURES.point.enter), JSON.stringify(s)).toBe(false);
  });

  it('the thumb clearly on a fingertip wins over pointing: a middle pinch with the index straight is a pinch (Violin)', () => {
    // Index straight, ring and pinky curled, the middle fingertip right on the thumb (3 mm).
    const violin = pinching(folded(OPEN_HAND, ['ring', 'pinky'], [70, 90, 60]), 'middle', 0.003, 0.03);
    expect(isPointShape(shapeOf(violin), GESTURES.point.enter)).toBe(false);
    const s = hold(violin);
    expect(s.pointing).toBe(false);
    expect(s.finger).toBe('middle');
    // A real point: the thumb rests on the curled fingers, away from every fingertip.
    const point = pointingHand();
    expect(shapeOf(point).tipGap).toBeGreaterThanOrEqual(GESTURES.point.enter.tipGap);
    expect(hold(point).pointing).toBe(true);
    // Move the thumb onto the curled middle fingertip: no longer a point.
    const onTip = structuredClone(point);
    onTip.worldLandmarks[4] = { ...point.worldLandmarks[12]! };
    onTip.landmarks[4] = { ...point.landmarks[12]! };
    expect(isPointShape(shapeOf(onTip), GESTURES.point.enter)).toBe(false);
  });

  it('while pointing, the index score is zero and no pinch starts, even with the thumb on the curled middle finger', () => {
    for (const yaw of [0, 45, 90]) {
      const s = hold(rotated(pointingHand(), yaw, ASPECT));
      expect(s.pointing, `yaw ${yaw}`).toBe(true);
      expect(s.scores.index).toBe(0);
      expect(s.finger).toBeNull();
      expect(s.pending).toBeNull();
      expect(s.touching).toEqual([]);
    }
  });

  it('pointing then pinching the index: pointing ends and the pinch is found', () => {
    const p = new HandPinch(SCORE);
    let t = 0;
    for (; t <= 300; t += 33) p.update(pointingHand(), 'tracked', t, ASPECT);
    expect(p.state.pointing).toBe(true);
    const pinch = pinching(folded(OPEN_HAND, ['middle', 'ring', 'pinky'], [30, 40, 25]), 'index');
    for (; t <= 900; t += 33) p.update(pinch, 'tracked', t, ASPECT);
    expect(p.state.pointing).toBe(false);
    expect(p.state.finger).toBe('index');
  });

  it('a held pinch never turns into pointing', () => {
    const p = new HandPinch(SCORE);
    let t = 0;
    for (; t <= 400; t += 33) p.update(pinching(OPEN_HAND, 'middle'), 'tracked', t, ASPECT);
    expect(p.state.finger).toBe('middle');
    expect(p.state.pointing).toBe(false);
  });

  it('recorded open hands and pinches are not pointing (no false points in the fixtures)', () => {
    for (const name of ['still', 'pinch-index', 'pinch-middle', 'pinch-ring', 'pinch-pinky', 'stretch']) {
      const rec = loadRecording(name);
      const aspect = rec.source.width / rec.source.height;
      const p = new HandPinch();
      let frames = 0;
      let pointing = 0;
      for (const f of rec.frames) {
        const h = f.hands[0];
        if (!h) continue;
        frames++;
        if (p.update(h, 'tracked', f.t, aspect).pointing) pointing++;
      }
      expect(pointing / Math.max(1, frames), name).toBeLessThan(0.05);
    }
  });
});
