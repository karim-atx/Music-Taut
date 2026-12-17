import { describe, expect, it } from 'vitest';
import { FEATURE_NAMES, FINGER_FEATURES, PinchFeatureTracker, handFrame, toLocal } from '../../src/gestures/pinchFeatures';
import { CLASSES, PINCH_MODEL, checkModel, predict } from '../../src/gestures/pinchModel';
import { HandPoseTracker } from '../../src/gestures/handPose';
import { OPEN_HAND, pinching, rotated } from '../helpers/synthetic';
import type { HandFrame } from '../../src/tracking/types';

const ASPECT = 4 / 3;

/** Rotates the world landmarks about the wrist (any 3D turn), leaving the image alone. */
function turnWorld(h: HandFrame, ax: number, ay: number): HandFrame {
  const c = structuredClone(h);
  const o = c.worldLandmarks[0]!;
  c.worldLandmarks = c.worldLandmarks.map((p) => {
    let x = p.x - o.x, y = p.y - o.y, z = p.z - o.z;
    [y, z] = [y * Math.cos(ax) - z * Math.sin(ax), y * Math.sin(ax) + z * Math.cos(ax)];
    [x, z] = [x * Math.cos(ay) + z * Math.sin(ay), -x * Math.sin(ay) + z * Math.cos(ay)];
    return { x: x + o.x, y: y + o.y, z: z + o.z };
  });
  return c;
}

function features(h: HandFrame) {
  const pose = new HandPoseTracker();
  let s = pose.update(h, ASPECT);
  for (let i = 0; i < 5; i++) s = pose.update(h, ASPECT);
  return new PinchFeatureTracker().update(h, s, ASPECT, 0);
}

describe('hand-local pinch features', () => {
  it('the hand frame is orthonormal, with the wrist at the origin and the middle knuckle on +y', () => {
    const fr = handFrame(OPEN_HAND, 1);
    const dot = (a: number[], b: number[]) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
    expect(dot(fr.x, fr.y)).toBeCloseTo(0, 9);
    expect(dot(fr.x, fr.z)).toBeCloseTo(0, 9);
    expect(dot(fr.y, fr.y)).toBeCloseTo(1, 9);
    const m = toLocal(OPEN_HAND.worldLandmarks[9]!, fr, 1);
    expect(m[0]).toBeCloseTo(0, 9);
    expect(m[1]).toBeGreaterThan(0);
    expect(m[2]).toBeCloseTo(0, 9);
  });

  it('turning the hand in 3D does not change its hand-local (world) features', () => {
    const a = features(OPEN_HAND);
    const b = features(turnWorld(OPEN_HAND, 0.7, -0.9));
    const world = FINGER_FEATURES.filter((n) => /W$|^bend|^rel/.test(n));
    for (let k = 0; k < 4; k++)
      for (const n of world) {
        const j = FEATURE_NAMES.indexOf(`${['index', 'middle', 'ring', 'pinky'][k]}.${n}`);
        expect(b[j]!, n).toBeCloseTo(a[j]!, 6);
      }
  });

  it('has one value per name, all finite, for upright, side-on and back-facing hands', () => {
    for (const deg of [0, 90, 180]) {
      const x = features(rotated(OPEN_HAND, deg, ASPECT));
      expect(x.length).toBe(FEATURE_NAMES.length);
      for (const v of x) expect(Number.isFinite(v)).toBe(true);
    }
  });
});

describe('pinch classifier', () => {
  it('the bundled model fits the features (shape and names)', () => {
    expect(() => checkModel(PINCH_MODEL)).not.toThrow();
    expect(PINCH_MODEL.kind).toBe('shared');
    expect(() => checkModel({ ...PINCH_MODEL, features: ['x'] } as never)).toThrow();
  });

  it('gives probabilities that sum to 1, and a pinched fingertip raises its own finger most', () => {
    const open = predict(PINCH_MODEL, features(OPEN_HAND));
    expect(CLASSES.reduce((a, c) => a + open[c], 0)).toBeCloseTo(1, 9);
    expect(open.none).toBeGreaterThan(0.8);
    for (const f of ['index', 'middle', 'ring', 'pinky'] as const) {
      const p = predict(PINCH_MODEL, features(pinching(OPEN_HAND, f, 0.004, 0.05)));
      const others = (['index', 'middle', 'ring', 'pinky'] as const).filter((g) => g !== f);
      for (const g of others) expect(p[f], `${f} vs ${g}`).toBeGreaterThan(p[g]);
    }
  });

  it('runs well under 1 ms per hand (features and model)', () => {
    const h = rotated(OPEN_HAND, 30, ASPECT);
    const pose = new HandPoseTracker().update(h, ASPECT);
    const ft = new PinchFeatureTracker();
    const n = 2000;
    const t0 = performance.now();
    for (let i = 0; i < n; i++) predict(PINCH_MODEL, ft.update(h, pose, ASPECT, i * 33));
    const per = (performance.now() - t0) / n;
    expect(per).toBeLessThan(0.2);
  });
});
