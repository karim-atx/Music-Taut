/**
 * The learned pinch classifier (PLAN.md, Gesture system: Pinch detection).
 * Pure inference, no dependencies.
 *
 * Five classes: no pinch, or the thumb touching the index, middle, ring or
 * pinky. Its input is the feature vector of pinchFeatures.ts, each feature
 * standardised with the mean and spread of the training data. The weights
 * are trained offline by scripts/train-pinch.script.ts
 * (`npm run train:pinch`) on the pinch-test recordings and stored in
 * pinchModel.json, which the app bundles. Two kinds:
 *
 * - 'shared' (shipped): one set of weights for every finger ("conditional
 *   logit"). Finger f gets the logit
 *     z_f = bias_f + Σ w·x_f + Σ v·x_f·facing + Σ u·x_f·|facing|
 *   where x_f are that finger's own features (distances, bends, closing…),
 *   and "no pinch" has z = 0; the probabilities are the softmax. Sharing the
 *   weights means every finger's pinches teach the same few weights, so it
 *   generalises from little data; the facing terms let the weights change
 *   between palm-on, side-on and back-facing.
 * - 'softmax': a separate weight for every feature and class (all features
 *   of all fingers). More flexible; it memorised the two recordings (kept
 *   for comparison in the training script).
 * Cost: under 300 multiply-adds per hand per frame.
 */
import { FINGERS, type Finger } from '../model/instruments';
import { FEATURE_NAMES, FINGER_FEATURES, GLOBAL_COUNT } from './pinchFeatures';
import trained from './pinchModel.json' with { type: 'json' };

export const CLASSES = ['none', ...FINGERS] as const;
export type PinchClass = (typeof CLASSES)[number];

export interface SoftmaxModel {
  kind: 'softmax';
  features: readonly string[];
  classes: readonly string[];
  mean: readonly number[];
  std: readonly number[];
  /** One row per class: a weight per feature, then the bias. */
  weights: readonly (readonly number[])[];
  about?: string;
}

export interface SharedModel {
  kind: 'shared';
  /** Per-finger feature names (FINGER_FEATURES). */
  features: readonly string[];
  classes: readonly string[];
  /** Mean and spread of each per-finger feature (over all fingers). */
  mean: readonly number[];
  std: readonly number[];
  /** Weights: plain, × facing, × |facing| (each one per feature). */
  w: readonly number[];
  v: readonly number[];
  u: readonly number[];
  /** One bias per finger. */
  bias: readonly number[];
  about?: string;
}

export type PinchModel = SoftmaxModel | SharedModel;

/** Throws if the model does not fit the current features (a stale JSON file). */
export function checkModel(m: PinchModel): PinchModel {
  if (m.classes.join() !== CLASSES.join()) throw new Error('Pinch model classes do not match.');
  const names = m.kind === 'shared' ? FINGER_FEATURES : FEATURE_NAMES;
  if (m.features.length !== names.length || m.features.some((f, i) => f !== names[i]))
    throw new Error('Pinch model features do not match pinchFeatures.ts: run `npm run train:pinch`.');
  if (m.kind === 'shared') {
    const P = names.length;
    if (m.w.length !== P || m.v.length !== P || m.u.length !== P || m.bias.length !== FINGERS.length) throw new Error('Pinch model has the wrong shape.');
  } else if (m.weights.length !== CLASSES.length || m.weights.some((r) => r.length !== names.length + 1))
    throw new Error('Pinch model weights have the wrong shape.');
  return m;
}

export const PINCH_MODEL: PinchModel = checkModel(trained as PinchModel);

/** The logits (none first) of one feature vector. */
export function logits(m: PinchModel, x: ArrayLike<number>): number[] {
  const z = new Array<number>(CLASSES.length).fill(0);
  if (m.kind === 'shared') {
    const P = m.features.length;
    const facing = x[0]!;
    const abs = Math.abs(facing);
    for (let k = 0; k < FINGERS.length; k++) {
      let s = m.bias[k]!;
      const o = GLOBAL_COUNT + k * P;
      for (let j = 0; j < P; j++) {
        const v = (x[o + j]! - m.mean[j]!) / m.std[j]!;
        s += v * (m.w[j]! + m.v[j]! * facing + m.u[j]! * abs);
      }
      z[k + 1] = s;
    }
    return z;
  }
  const n = m.features.length;
  for (let c = 0; c < CLASSES.length; c++) {
    const w = m.weights[c]!;
    let s = w[n]!;
    for (let j = 0; j < n; j++) s += w[j]! * ((x[j]! - m.mean[j]!) / m.std[j]!);
    z[c] = s;
  }
  return z;
}

/** Class probabilities (summing to 1) for one feature vector. */
export function predict(m: PinchModel, x: ArrayLike<number>): Record<PinchClass, number> {
  const z = logits(m, x);
  const top = Math.max(...z);
  let sum = 0;
  for (let c = 0; c < z.length; c++) sum += z[c] = Math.exp(z[c]! - top);
  const out = {} as Record<PinchClass, number>;
  CLASSES.forEach((c, k) => (out[c] = z[k]! / sum));
  return out;
}

/** Each finger's probability, as the pinch score of that finger. */
export function fingerScores(p: Record<PinchClass, number>): Record<Finger, number> {
  return { index: p.index, middle: p.middle, ring: p.ring, pinky: p.pinky };
}
