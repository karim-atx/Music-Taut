/**
 * The learned pinch classifier (PLAN.md, Gesture system: Pinch detection).
 * Pure inference, no dependencies.
 *
 * Five classes: no pinch, or the thumb touching the index, middle, ring or
 * pinky. Its input is the feature vector of pinchFeatures.ts, each feature
 * standardised with the mean and spread of the training data. The weights
 * are trained offline by scripts/train-pinch.script.ts
 * (`npm run train:pinch`) on the pinch-test recordings and stored in
 * pinchModel.json, which the app bundles.
 *
 * One set of weights for every finger ("conditional logit"). Finger f gets
 * the logit
 *   z_f = bias_f + Σ w·x_f + Σ v·x_f·facing + Σ u·x_f·|facing|
 * where x_f are that finger's own features (distances, bends, closing…), and
 * "no pinch" has z = 0; the probabilities are the softmax. Sharing the weights
 * means every finger's pinches teach the same few weights, so it generalises
 * from little data (a separate weight for every feature and finger memorised
 * the recordings); the facing terms let the weights change between palm-on,
 * side-on and back-facing.
 * A model may read a subset of the per-finger features (named in its
 * JSON), and carries a temperature (calibration: logits divided by it, so
 * the probabilities match how often it is right on held-out data).
 * Cost: a few hundred multiply-adds per hand per frame, plus the features.
 */
import { FINGERS, type Finger } from '../model/instruments';
import { FINGER_FEATURES, GLOBAL_COUNT } from './pinchFeatures';
import trained from './pinchModel.json' with { type: 'json' };

export const CLASSES = ['none', ...FINGERS] as const;
export type PinchClass = (typeof CLASSES)[number];

/**
 * A small network, the same for every finger: that finger's features, how far each is above the smallest of the other
 * fingers', the facing and which finger it is, then `hidden` tanh units, then one score. Several nets, trained from
 * different starts, are averaged.
 */
export interface PinchNet {
  kind: 'net';
  features: readonly string[];
  classes: readonly string[];
  mean: readonly number[];
  std: readonly number[];
  hidden: number;
  /** Per net: input weights (hidden x inputs), hidden biases, output weights, output bias. */
  nets: readonly { a: readonly number[]; b: readonly number[]; c: readonly number[]; d: number }[];
  temperature?: number;
  about?: string;
}

/** The first one: one weight per feature, plus two that grow with the facing. */
export interface PinchLinear {
  kind: 'shared';
  /** The per-finger features it reads (all of FINGER_FEATURES, or some of them, in that order). */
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
  /**
   * Calibration (temperature scaling): every logit is divided by this, so a
   * probability of 0.6 means right about 60% of the time on held-out data.
   * 1 (or missing) leaves the probabilities as trained.
   */
  temperature?: number;
  about?: string;
}

export type PinchModel = PinchLinear | PinchNet;

/** Inputs of the net besides twice the features: facing, |facing| and which of the four fingers. */
const NET_EXTRA = 2 + FINGERS.length;

/** Throws if the model does not fit the current features (a stale JSON file). */
export function checkModel(m: PinchModel): PinchModel {
  if (m.classes.join() !== CLASSES.join()) throw new Error('Pinch model classes do not match.');
  // Some or all of the per-finger features, in their order.
  const at = m.features.map((f) => FINGER_FEATURES.indexOf(f));
  if (!m.features.length || at.some((j, i) => j < 0 || (i > 0 && j <= at[i - 1]!))) throw new Error('Pinch model features do not match pinchFeatures.ts: run `npm run train:pinch`.');
  const P = m.features.length;
  if (m.temperature !== undefined && !(m.temperature > 0)) throw new Error('Pinch model temperature must be positive.');
  if (m.kind === 'net') {
    const n = 2 * P + NET_EXTRA;
    if (m.mean.length !== n || m.std.length !== n || !m.nets.length || m.nets.some((x) => x.a.length !== n * m.hidden || x.b.length !== m.hidden || x.c.length !== m.hidden)) throw new Error('Pinch model has the wrong shape.');
    return m;
  }
  if (m.mean.length !== P || m.std.length !== P || m.w.length !== P || m.v.length !== P || m.u.length !== P || m.bias.length !== FINGERS.length) throw new Error('Pinch model has the wrong shape.');
  return m;
}

export const PINCH_MODEL: PinchModel = checkModel(trained as PinchModel);

const columns = new WeakMap<PinchModel, Int32Array>();
/** Where each of a model's features sits within a finger's block of the vector. */
function columnsOf(m: PinchModel): Int32Array {
  let c = columns.get(m);
  if (!c) columns.set(m, (c = Int32Array.from(m.features, (f) => FINGER_FEATURES.indexOf(f))));
  return c;
}

/** The logits (none first) of one feature vector. */
export function logits(m: PinchModel, x: ArrayLike<number>): number[] {
  const z = new Array<number>(CLASSES.length).fill(0);
  const cols = columnsOf(m);
  const P = cols.length;
  const B = FINGER_FEATURES.length;
  const facing = x[0]!;
  const abs = Math.abs(facing);
  const T = m.temperature ?? 1;
  if (m.kind === 'net') return netLogits(m, x, z, cols, T);
  for (let k = 0; k < FINGERS.length; k++) {
    let s = m.bias[k]!;
    const o = GLOBAL_COUNT + k * B;
    for (let j = 0; j < P; j++) {
      const v = (x[o + cols[j]!]! - m.mean[j]!) / m.std[j]!;
      s += v * (m.w[j]! + m.v[j]! * facing + m.u[j]! * abs);
    }
    z[k + 1] = s / T;
  }
  return z;
}

function netLogits(m: PinchNet, x: ArrayLike<number>, z: number[], cols: Int32Array, T: number): number[] {
  const P = cols.length;
  const B = FINGER_FEATURES.length;
  const F = FINGERS.length;
  const n = 2 * P + NET_EXTRA;
  const v = new Float64Array(n);
  for (let k = 0; k < F; k++) {
    for (let j = 0; j < P; j++) {
      const own = x[GLOBAL_COUNT + k * B + cols[j]!]!;
      let least = Infinity;
      for (let o = 0; o < F; o++) if (o !== k) least = Math.min(least, x[GLOBAL_COUNT + o * B + cols[j]!]!);
      v[j] = own;
      v[P + j] = own - least;
    }
    v[2 * P] = x[0]!;
    v[2 * P + 1] = Math.abs(x[0]!);
    for (let o = 0; o < F; o++) v[2 * P + 2 + o] = o === k ? 1 : 0;
    for (let j = 0; j < n; j++) v[j] = (v[j]! - m.mean[j]!) / m.std[j]!;
    let sum = 0;
    for (const net of m.nets) {
      let s = net.d;
      for (let h = 0; h < m.hidden; h++) {
        let u = net.b[h]!;
        for (let j = 0; j < n; j++) u += net.a[h * n + j]! * v[j]!;
        s += net.c[h]! * Math.tanh(u);
      }
      sum += s;
    }
    z[k + 1] = sum / m.nets.length / T;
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
