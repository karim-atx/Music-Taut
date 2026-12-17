/**
 * Trains the pinch classifier (src/gestures/pinchModel.ts), either kind:
 * full-batch gradient descent (Adam) with L2 regularisation and class
 * weights (so the few pinch frames count as much as the many open-hand
 * frames). Deterministic: same data, same model.
 */
import { FINGERS } from '../src/model/instruments';
import { CLASSES, logits, type PinchModel, type SharedModel, type SoftmaxModel } from '../src/gestures/pinchModel';
import { FEATURE_NAMES, FINGER_FEATURES, GLOBAL_COUNT } from '../src/gestures/pinchFeatures';
import type { Sample } from '../tests/helpers/pinchData';
import { GESTURES } from '../src/gestures/config';
import { PinchTracker } from '../src/gestures/pinch';
import type { LandmarkRecording } from '../src/dev/recordingFormat';
import type { LandmarkFrame } from '../src/tracking/types';
import { evaluate, summarise, type EvalResult } from '../tests/helpers/pinchEval';
import { LABELS, firstPinchMatrices, type Matrix } from '../tests/helpers/confusion';

export interface TrainOptions {
  l2: number;
  steps: number;
  rate: number;
  /** Shared model only: the per-finger features to use (default: all of FINGER_FEATURES). */
  features?: readonly string[];
  /**
   * Weights so each group counts the same in training: 'class' (no pinch and
   * each finger alike), or 'class+orientation' (also palm, side-on and back
   * alike within each class, so the rarer side-on pinches are not drowned out).
   */
  balance?: 'class' | 'class+orientation';
}
export const TRAIN: TrainOptions = { l2: 0.003, steps: 1500, rate: 0.05 };
/** The PR #7 recipe (15 per-finger features), kept for comparison. */
export const PR7_FEATURES: readonly string[] = FINGER_FEATURES.slice(0, 15);
export const TRAIN_PR7: TrainOptions = { l2: 0.01, steps: 800, rate: 0.05, features: PR7_FEATURES, balance: 'class' };
/**
 * The shipped recipe (Round 3): the PR #7 features plus three side-on and
 * neighbour features (alongI, hidden, softI), lighter L2. Chosen among a few
 * candidates; the other new features (time windows, approach, ratios) made no
 * measurable difference on the two recordings and are computed but unused.
 */
export const TRAIN_SHARED: TrainOptions = { l2: 0.003, steps: 800, rate: 0.05, features: [...PR7_FEATURES, 'alongI', 'hidden', 'softI'], balance: 'class' };

export type Kind = PinchModel['kind'];

export function train(kind: Kind, data: readonly Sample[], about = '', opts?: TrainOptions): PinchModel {
  return kind === 'shared' ? trainShared(data, opts ?? TRAIN_SHARED, about) : trainSoftmax(data, TRAIN, about);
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

/** One weight per sample (summing to 1), so every class (and orientation, if asked) counts alike. */
export function sampleWeights(data: readonly Sample[], balance: TrainOptions['balance'] = 'class'): Float64Array {
  const key = (s: Sample) => (balance === 'class+orientation' ? `${s.y}|${s.where}` : `${s.y}`);
  const counts = new Map<string, number>();
  for (const s of data) counts.set(key(s), (counts.get(key(s)) ?? 0) + 1);
  // Each class gets the same total; within a class, each orientation gets the same share.
  const groupsOf = new Map<number, number>();
  for (const k of counts.keys()) groupsOf.set(Number(k.split('|')[0]), (groupsOf.get(Number(k.split('|')[0])) ?? 0) + 1);
  const w = Float64Array.from(data, (s) => 1 / (counts.get(key(s))! * groupsOf.get(s.y)!));
  const total = w.reduce((a, b) => a + b, 0);
  return w.map((v) => v / total);
}

/** The shared-weight model (see pinchModel.ts). */
export function trainShared(data: readonly Sample[], opts: TrainOptions = TRAIN_SHARED, about = ''): SharedModel {
  const names = opts.features ?? FINGER_FEATURES;
  const cols = names.map((n) => FINGER_FEATURES.indexOf(n)).sort((a, b) => a - b);
  if (cols.some((c) => c < 0)) throw new Error(`Unknown pinch feature in ${names.join()}`);
  const B = FINGER_FEATURES.length;
  const P = cols.length;
  const F = FINGERS.length;
  const at = (s: Sample, k: number, j: number) => s.x[GLOBAL_COUNT + k * B + cols[j]!]!;
  const mean = new Array<number>(P).fill(0);
  const std = new Array<number>(P).fill(0);
  const cnt = data.length * F;
  for (const s of data) for (let k = 0; k < F; k++) for (let j = 0; j < P; j++) mean[j]! += at(s, k, j) / cnt;
  for (const s of data) for (let k = 0; k < F; k++) for (let j = 0; j < P; j++) std[j]! += (at(s, k, j) - mean[j]!) ** 2 / cnt;
  for (let j = 0; j < P; j++) std[j] = Math.sqrt(std[j]!) || 1;
  const X = data.map((s) => Float64Array.from({ length: F * P }, (_, i) => (at(s, Math.floor(i / P), i % P) - mean[i % P]!) / std[i % P]!));
  const facing = data.map((s) => s.x[0]!);
  const sw = sampleWeights(data, opts.balance);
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
      const wt = sw[i]!;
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
    features: cols.map((c) => FINGER_FEATURES[c]!),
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

/**
 * Temperature scaling: the T (logits divided by T) that makes the model's
 * probabilities honest on held-out samples (smallest weighted log loss).
 * Fit on samples the model was not trained on.
 */
export function fitTemperature(m: PinchModel, data: readonly Sample[], balance: TrainOptions['balance'] = 'class'): number {
  if (m.kind !== 'shared' || !data.length) return 1;
  const sw = sampleWeights(data, balance);
  const base = { ...m, temperature: 1 };
  const z = data.map((s) => logits(base, s.x));
  const loss = (T: number) => {
    let sum = 0;
    z.forEach((zi, i) => {
      const top = Math.max(...zi) / T;
      let e = 0;
      for (const v of zi) e += Math.exp(v / T - top);
      sum += sw[i]! * (top + Math.log(e) - zi[data[i]!.y]! / T);
    });
    return sum;
  };
  // Golden-section search on log T.
  let a = Math.log(0.25);
  let b = Math.log(8);
  const g = (Math.sqrt(5) - 1) / 2;
  for (let it = 0; it < 40; it++) {
    const c = b - g * (b - a);
    const d = a + g * (b - a);
    if (loss(Math.exp(c)) < loss(Math.exp(d))) b = d;
    else a = c;
  }
  return Math.round(Math.exp((a + b) / 2) * 1000) / 1000;
}

// ---------------------------------------------------------------------------
// Validation and tuning on folds (used by scripts/train-pinch.script.ts).

/** The classifier's start level, release level and margin (GESTURES.pinch.model), and how long a pinch must be stable to start. */
export interface Levels {
  on: number;
  off: number;
  margin: number;
  stableFrames: number;
  stableMs: number;
}

// Stable time (frames:ms). Fixed at 2 frames / 100 ms by default: the objective does not count delay, and with
// 3:150 and 3:200 in the grid it picked 3 frames / 200 ms, which adds about 100 ms to every pinch for no clear gain
// on held-out data. PINCH_STABLE=2:100,3:150,3:200 tries them.
const STABLE = (process.env.PINCH_STABLE ?? '2:100').split(',').map((p) => p.split(':').map(Number) as [number, number]);
/** Levels tried when tuning (release below start). */
export const LEVEL_GRID: readonly Levels[] = [0.4, 0.5, 0.6, 0.7, 0.8].flatMap((on) =>
  [0.2, 0.3, 0.4]
    .filter((off) => off < on)
    .flatMap((off) => [0.1, 0.2, 0.3].flatMap((margin) => STABLE.map(([stableFrames, stableMs]) => ({ on, off, margin, stableFrames, stableMs })))),
);

/** The levels in a configuration. */
export const levelsOf = (cfg = GESTURES.pinch): Levels => ({ ...cfg.model, stableFrames: cfg.stableFrames, stableMs: cfg.stableMs });

/** The pinch settings with these levels. */
export function withLevels(l: Levels, base = GESTURES.pinch): typeof GESTURES.pinch {
  return { ...base, model: { ...base.model, on: l.on, off: l.off, margin: l.margin }, stableFrames: l.stableFrames, stableMs: l.stableMs };
}

/** A model and the frames it is tested on (frames it was not trained on). */
export interface Fold {
  rec: LandmarkRecording;
  frames: readonly LandmarkFrame[];
  model: PinchModel;
}

/** What a detector does on a fold: first-pinch matrices per orientation and the usual evaluation. */
export function runFold(f: Fold, cfg = GESTURES.pinch): { first: Record<string, Matrix>; result: EvalResult } {
  const result = evaluate(f.rec, new PinchTracker({ model: f.model, cfg }), f.frames);
  return { first: firstPinchMatrices(f.rec, result.frames), result };
}

/**
 * The tuning goal, higher is better: per pinch step, +1 for the right first
 * pinch and −1.5 for a wrong finger (a wrong instrument is worse than none);
 * −2 per false pinch; plus a little for the share of hold time held right.
 */
export function objective(runs: readonly ReturnType<typeof runFold>[]): number {
  let score = 0;
  for (const r of runs) {
    for (const [where, m] of Object.entries(r.first)) {
      if (where === 'far') continue;
      for (const a of LABELS)
        for (const b of LABELS) {
          if (a === 'none') continue;
          if (a === b) score += m[a][b];
          else if (b !== 'none') score -= 1.5 * m[a][b];
        }
    }
    const s = summarise(r.result);
    for (const v of Object.values(s.falses)) score -= 2 * v.onsets;
    for (const [k, c] of Object.entries(s.cells)) if (!k.endsWith('far') && Number.isFinite(c.recall)) score += c.recall / 400;
  }
  return score;
}

/** The levels from LEVEL_GRID that do best on the folds (ties: the first, so the grid order matters little). */
export function tuneLevels(folds: readonly Fold[], base = GESTURES.pinch): { levels: Levels; score: number } {
  let best = { levels: LEVEL_GRID[0]!, score: -Infinity };
  for (const l of LEVEL_GRID) {
    const cfg = withLevels(l, base);
    const score = objective(folds.map((f) => runFold(f, cfg)));
    if (score > best.score + 1e-9) best = { levels: l, score };
  }
  return best;
}

/** A training recipe: model options, whether to calibrate, whether to tune the levels (else `fixed`). */
export interface Recipe {
  name: string;
  opts: TrainOptions;
  calibrate: boolean;
  tune: boolean;
  fixed?: Levels;
}

/**
 * Fits a recipe on training data only: inner folds (each part tested by a
 * model from the other parts) give the temperature and the levels; then the
 * model is trained on all of it.
 */
export function fit(recipe: Recipe, parts: readonly { rec: LandmarkRecording; frames: readonly LandmarkFrame[]; data: readonly Sample[] }[], about = ''): { model: PinchModel; levels: Levels; temperature: number; score: number } {
  const all = parts.flatMap((p) => p.data);
  const folds: Fold[] = [];
  const temps: number[] = [];
  if (recipe.calibrate || recipe.tune)
    for (const [i, p] of parts.entries()) {
      const rest = parts.filter((_q, j) => j !== i).flatMap((q) => q.data);
      const m = train('shared', rest, '', recipe.opts) as SharedModel;
      const T = recipe.calibrate ? fitTemperature(m, p.data, recipe.opts.balance) : 1;
      temps.push(T);
      folds.push({ rec: p.rec, frames: p.frames, model: { ...m, temperature: T } });
    }
  const temperature = recipe.calibrate ? Math.round(Math.exp(temps.reduce((a, t) => a + Math.log(t), 0) / temps.length) * 1000) / 1000 : 1;
  const tuned = recipe.tune ? tuneLevels(folds) : null;
  const levels = tuned ? tuned.levels : (recipe.fixed ?? levelsOf());
  const score = tuned ? tuned.score : folds.length ? objective(folds.map((f) => runFold(f, withLevels(levels)))) : NaN;
  const model = train('shared', all, about, recipe.opts) as SharedModel;
  return { model: recipe.calibrate ? { ...model, temperature } : model, levels, temperature, score };
}
