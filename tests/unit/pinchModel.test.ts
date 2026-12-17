import { describe, expect, it } from 'vitest';
import { FEATURE_NAMES, FINGER_FEATURES, PinchFeatureTracker, handFrame, toLocal } from '../../src/gestures/pinchFeatures';
import { CLASSES, PINCH_MODEL, checkModel, predict, type SharedModel } from '../../src/gestures/pinchModel';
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

const at = (x: Float64Array, f: string, n: string) => x[FEATURE_NAMES.indexOf(`${f}.${n}`)]!;
const FING = ['index', 'middle', 'ring', 'pinky'] as const;

describe('side-on, neighbour and time-window features', () => {
  it('a pinched finger: the thumb sits at its tip in the image (alongI near 1), and it has the biggest softmin share', () => {
    for (const f of FING) {
      const x = features(pinching(OPEN_HAND, f, 0.004, 0.05));
      expect(at(x, f, 'alongI'), f).toBeGreaterThan(0.8);
      expect(at(x, f, 'alongI'), f).toBeLessThan(1.3);
      for (const g of FING) if (g !== f) expect(at(x, f, 'softI'), `${f} vs ${g}`).toBeGreaterThan(at(x, g, 'softI'));
      // Closer than its neighbours: negative log ratio.
      expect(at(x, f, 'nbrI'), f).toBeLessThan(0);
    }
  });

  it('hidden: the thumb over the finger in the image and behind it in depth', () => {
    const h = pinching(OPEN_HAND, 'index', 0.004, 0.05);
    const behind = structuredClone(h);
    behind.worldLandmarks[4] = { ...behind.worldLandmarks[4]!, z: behind.worldLandmarks[8]!.z + 0.02 };
    const front = structuredClone(h);
    front.worldLandmarks[4] = { ...front.worldLandmarks[4]!, z: front.worldLandmarks[8]!.z - 0.02 };
    expect(at(features(behind), 'index', 'hidden')).toBeGreaterThan(0.1);
    expect(at(features(front), 'index', 'hidden')).toBeLessThan(-0.1);
    expect(at(features(behind), 'pinky', 'hidden')).toBeLessThan(0.05);
  });

  it('time window: closest and mean gap, closing speed, approach and approach-and-stop follow a closing finger', () => {
    const pose = new HandPoseTracker();
    let ps = pose.update(OPEN_HAND, ASPECT);
    for (let i = 0; i < 5; i++) ps = pose.update(OPEN_HAND, ASPECT);
    const ft = new PinchFeatureTracker();
    let x = ft.update(OPEN_HAND, ps, ASPECT, 0);
    const open = at(x, 'middle', 'gapMin');
    // The middle finger closes on the thumb over 200 ms, then stays.
    for (let t = 33; t <= 200; t += 33) x = ft.update(pinching(OPEN_HAND, 'middle', 0.09 - (0.085 * t) / 200, 0.05 + 0.95 * (1 - t / 200)), ps, ASPECT, t);
    expect(at(x, 'middle', 'speed')).toBeGreaterThan(1);
    expect(at(x, 'middle', 'approach')).toBeGreaterThan(0.1);
    expect(at(x, 'middle', 'approachRel')).toBeGreaterThan(0.1);
    expect(at(x, 'middle', 'closingRel')).toBeGreaterThan(0.1);
    const closed = pinching(OPEN_HAND, 'middle', 0.005, 0.05);
    for (let t = 233; t <= 330; t += 33) x = ft.update(closed, ps, ASPECT, t);
    expect(at(x, 'middle', 'gapMin')).toBeLessThan(open / 3);
    expect(at(x, 'middle', 'gapMean')).toBeGreaterThanOrEqual(at(x, 'middle', 'gapMin'));
    // Stopped after approaching: high; the other fingers did not approach.
    expect(at(x, 'middle', 'stopped')).toBeGreaterThan(0.1);
    for (const g of ['index', 'ring', 'pinky']) expect(at(x, g, 'stopped'), g).toBeLessThan(at(x, 'middle', 'stopped') / 2);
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
    // Calibrated (temperature), so not overconfident, but clearly "no pinch".
    expect(open.none).toBeGreaterThan(0.7);
    for (const f of ['index', 'middle', 'ring', 'pinky'] as const) {
      const p = predict(PINCH_MODEL, features(pinching(OPEN_HAND, f, 0.004, 0.05)));
      const others = (['index', 'middle', 'ring', 'pinky'] as const).filter((g) => g !== f);
      for (const g of others) expect(p[f], `${f} vs ${g}`).toBeGreaterThan(p[g]);
    }
  });

  it('a model may read a subset of the features (in order); the temperature softens the probabilities', () => {
    const m = PINCH_MODEL as SharedModel;
    const sub: SharedModel = { ...m, features: m.features.slice(0, 3), mean: m.mean.slice(0, 3), std: m.std.slice(0, 3), w: m.w.slice(0, 3), v: m.v.slice(0, 3), u: m.u.slice(0, 3) };
    expect(() => checkModel(sub)).not.toThrow();
    expect(() => checkModel({ ...sub, features: [...sub.features].reverse() })).toThrow();
    expect(() => checkModel({ ...sub, temperature: 0 })).toThrow();
    const x = features(pinching(OPEN_HAND, 'index', 0.004, 0.05));
    const sharp = predict({ ...m, temperature: 1 }, x);
    const soft = predict({ ...m, temperature: 3 }, x);
    const top = (p: Record<string, number>) => Math.max(...Object.values(p));
    expect(top(soft)).toBeLessThan(top(sharp));
  });

  it('runs well under 1 ms per hand (features and model)', () => {
    const h = rotated(OPEN_HAND, 30, ASPECT);
    const pose = new HandPoseTracker().update(h, ASPECT);
    const ft = new PinchFeatureTracker();
    const n = 2000;
    // The best of three runs, so a busy machine (CI, other jobs) does not fail it.
    let per = Infinity;
    for (let run = 0; run < 3; run++) {
      const t0 = performance.now();
      for (let i = 0; i < n; i++) predict(PINCH_MODEL, ft.update(h, pose, ASPECT, (run * n + i) * 33));
      per = Math.min(per, (performance.now() - t0) / n);
    }
    expect(per).toBeLessThan(0.2);
  });
});
