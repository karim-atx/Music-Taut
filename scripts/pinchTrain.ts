/**
 * Trains the pinch classifier (src/gestures/pinchModel.ts), either kind:
 * full-batch gradient descent (Adam) with L2 regularisation and class
 * weights (so the few pinch frames count as much as the many open-hand
 * frames). Deterministic: same data, same model.
 */
import { FINGERS } from '../src/model/instruments';
import { CLASSES, type PinchModel, type SharedModel, type SoftmaxModel } from '../src/gestures/pinchModel';
import { FEATURE_NAMES, FINGER_FEATURES, GLOBAL_COUNT } from '../src/gestures/pinchFeatures';
import type { Sample } from '../tests/helpers/pinchData';

export interface TrainOptions {
  l2: number;
  steps: number;
  rate: number;
}
export const TRAIN: TrainOptions = { l2: 0.003, steps: 1500, rate: 0.05 };
export const TRAIN_SHARED: TrainOptions = { l2: 0.01, steps: 800, rate: 0.05 };

export type Kind = PinchModel['kind'];

export function train(kind: Kind, data: readonly Sample[], about = ''): PinchModel {
  return kind === 'shared' ? trainShared(data, TRAIN_SHARED, about) : trainSoftmax(data, TRAIN, about);
}

/** Adam step on flat parameters. */
class Adam {
  private m: Float64Array;
  private v: Float64Array;
  private t = 0;
  constructor(n: number, private readonly rate: number) {
    this.m = new Float64Array(n);
    this.v = new Float64Array(n);
  }
  step(p: Float64Array, g: Float64Array): void {
    this.t++;
    const b1 = 0.9, b2 = 0.999;
    for (let j = 0; j < p.length; j++) {
      this.m[j] = b1 * this.m[j]! + (1 - b1) * g[j]!;
      this.v[j] = b2 * this.v[j]! + (1 - b2) * g[j]! * g[j]!;
      p[j]! -= (this.rate * (this.m[j]! / (1 - b1 ** this.t))) / (Math.sqrt(this.v[j]! / (1 - b2 ** this.t)) + 1e-8);
    }
  }
}

const classWeights = (data: readonly Sample[]) => {
  const K = CLASSES.length;
  const counts = new Array<number>(K).fill(0);
  for (const s of data) counts[s.y]!++;
  const cw = counts.map((c) => (c ? data.length / (K * c) : 0));
  const total = data.reduce((a, s) => a + cw[s.y]!, 0);
  return cw.map((c) => c / total);
};

/** The shared-weight model (see pinchModel.ts). */
export function trainShared(data: readonly Sample[], opts: TrainOptions = TRAIN_SHARED, about = ''): SharedModel {
  const P = FINGER_FEATURES.length;
  const F = FINGERS.length;
  const mean = new Array<number>(P).fill(0);
  const std = new Array<number>(P).fill(0);
  const cnt = data.length * F;
  for (const s of data) for (let k = 0; k < F; k++) for (let j = 0; j < P; j++) mean[j]! += s.x[GLOBAL_COUNT + k * P + j]! / cnt;
  for (const s of data) for (let k = 0; k < F; k++) for (let j = 0; j < P; j++) std[j]! += (s.x[GLOBAL_COUNT + k * P + j]! - mean[j]!) ** 2 / cnt;
  for (let j = 0; j < P; j++) std[j] = Math.sqrt(std[j]!) || 1;
  const X = data.map((s) => Float64Array.from({ length: F * P }, (_, i) => (s.x[GLOBAL_COUNT + i]! - mean[i % P]!) / std[i % P]!));
  const facing = data.map((s) => s.x[0]!);
  const cw = classWeights(data);
  // Parameters: w (P), v (P), u (P), bias (F).
  const th = new Float64Array(3 * P + F);
  const g = new Float64Array(th.length);
  const adam = new Adam(th.length, opts.rate);
  const z = new Float64Array(F + 1);
  for (let step = 0; step < opts.steps; step++) {
    g.fill(0);
    for (let i = 0; i < data.length; i++) {
      const x = X[i]!;
      const fa = facing[i]!;
      const ab = Math.abs(fa);
      z[0] = 0;
      let top = 0;
      for (let k = 0; k < F; k++) {
        let s = th[3 * P + k]!;
        for (let j = 0; j < P; j++) s += x[k * P + j]! * (th[j]! + th[P + j]! * fa + th[2 * P + j]! * ab);
        z[k + 1] = s;
        if (s > top) top = s;
      }
      let sum = 0;
      for (let c = 0; c <= F; c++) sum += z[c] = Math.exp(z[c]! - top);
      const wt = cw[data[i]!.y]!;
      for (let k = 0; k < F; k++) {
        const d = (z[k + 1]! / sum - (data[i]!.y === k + 1 ? 1 : 0)) * wt;
        g[3 * P + k]! += d;
        for (let j = 0; j < P; j++) {
          const xd = x[k * P + j]! * d;
          g[j]! += xd;
          g[P + j]! += xd * fa;
          g[2 * P + j]! += xd * ab;
        }
      }
    }
    for (let j = 0; j < 3 * P; j++) g[j]! += opts.l2 * th[j]!;
    adam.step(th, g);
  }
  const r = (v: number) => Math.round(v * 1e5) / 1e5;
  return {
    kind: 'shared',
    features: [...FINGER_FEATURES],
    classes: [...CLASSES],
    mean: mean.map(r),
    std: std.map(r),
    w: [...th.slice(0, P)].map(r),
    v: [...th.slice(P, 2 * P)].map(r),
    u: [...th.slice(2 * P, 3 * P)].map(r),
    bias: [...th.slice(3 * P)].map(r),
    about,
  };
}

/** The full softmax model (see pinchModel.ts). */
export function trainSoftmax(data: readonly Sample[], opts: TrainOptions = TRAIN, about = ''): SoftmaxModel {
  const n = FEATURE_NAMES.length;
  const K = CLASSES.length;
  const N = data.length;
  const mean = new Array<number>(n).fill(0);
  const std = new Array<number>(n).fill(0);
  for (const s of data) for (let j = 0; j < n; j++) mean[j]! += s.x[j]! / N;
  for (const s of data) for (let j = 0; j < n; j++) std[j]! += (s.x[j]! - mean[j]!) ** 2 / N;
  for (let j = 0; j < n; j++) std[j] = Math.sqrt(std[j]!) || 1;
  const X = data.map((s) => Float64Array.from({ length: n }, (_, j) => (s.x[j]! - mean[j]!) / std[j]!));
  const counts = new Array<number>(K).fill(0);
  for (const s of data) counts[s.y]!++;
  const cw = counts.map((c) => (c ? N / (K * c) : 0));
  const W = Array.from({ length: K }, () => new Float64Array(n + 1));
  const m1 = Array.from({ length: K }, () => new Float64Array(n + 1));
  const m2 = Array.from({ length: K }, () => new Float64Array(n + 1));
  const G = Array.from({ length: K }, () => new Float64Array(n + 1));
  const z = new Float64Array(K);
  const wsum = data.reduce((a, s) => a + cw[s.y]!, 0);
  for (let step = 1; step <= opts.steps; step++) {
    for (const g of G) g.fill(0);
    for (let i = 0; i < N; i++) {
      const x = X[i]!;
      let top = -Infinity;
      for (let c = 0; c < K; c++) {
        const w = W[c]!;
        let s = w[n]!;
        for (let j = 0; j < n; j++) s += w[j]! * x[j]!;
        z[c] = s;
        if (s > top) top = s;
      }
      let sum = 0;
      for (let c = 0; c < K; c++) sum += z[c] = Math.exp(z[c]! - top);
      const wt = cw[data[i]!.y]! / wsum;
      for (let c = 0; c < K; c++) {
        const d = (z[c]! / sum - (c === data[i]!.y ? 1 : 0)) * wt;
        const g = G[c]!;
        for (let j = 0; j < n; j++) g[j]! += d * x[j]!;
        g[n]! += d;
      }
    }
    const b1 = 0.9, b2 = 0.999;
    for (let c = 0; c < K; c++)
      for (let j = 0; j <= n; j++) {
        const g = G[c]![j]! + (j < n ? opts.l2 * W[c]![j]! : 0);
        m1[c]![j] = b1 * m1[c]![j]! + (1 - b1) * g;
        m2[c]![j] = b2 * m2[c]![j]! + (1 - b2) * g * g;
        const mh = m1[c]![j]! / (1 - b1 ** step);
        const vh = m2[c]![j]! / (1 - b2 ** step);
        W[c]![j]! -= (opts.rate * mh) / (Math.sqrt(vh) + 1e-8);
      }
  }
  const r = (v: number) => Math.round(v * 1e5) / 1e5;
  return {
    kind: 'softmax',
    features: [...FEATURE_NAMES],
    classes: [...CLASSES],
    mean: mean.map(r),
    std: std.map(r),
    weights: W.map((w) => [...w].map(r)),
    about,
  };
}
