/**
 * Trains the pinch classifier (src/gestures/pinchModel.ts): a small network (trainNet) with class weights, so the few
 * pinch frames count as much as the many open-hand frames. Deterministic:
 * same data, same model.
 */
import { FINGERS } from '../src/model/instruments';
import { CLASSES, logits, type PinchLinear, type PinchModel, type PinchNet } from '../src/gestures/pinchModel';
import { FINGER_FEATURES, GLOBAL_COUNT } from '../src/gestures/pinchFeatures';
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
  /** The per-finger features to use (default: all of FINGER_FEATURES). */
  features?: readonly string[];
}
/** The recipe: every per-finger feature, light L2. */
export const TRAIN: TrainOptions = { l2: 0.003, steps: 800, rate: 0.05 };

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

/** One weight per sample (summing to 1), so every class (no pinch and each finger) counts alike. */
export function sampleWeights(data: readonly Sample[]): Float64Array {
  const counts = new Array<number>(CLASSES.length).fill(0);
  for (const s of data) counts[s.y]!++;
  const w = Float64Array.from(data, (s) => 1 / counts[s.y]!);
  const total = w.reduce((a, b) => a + b, 0);
  return w.map((v) => v / total);
}

/** The first, linear model (see pinchModel.ts), kept to compare with. */
export function train(data: readonly Sample[], opts: TrainOptions = TRAIN, about = ''): PinchLinear {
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
  const sw = sampleWeights(data);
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

export interface NetOptions {
  hidden: number;
  /** Nets trained from different starts, averaged. */
  nets: number;
  epochs: number;
  batch: number;
  rate: number;
  /** Weight decay, input noise (in spreads) and hidden units left out while training: against learning the recordings by heart. */
  decay: number;
  noise: number;
  drop: number;
  /** Share of each label spread over all classes: labels at the edges of a pinch are not sure. */
  smooth: number;
}
export const NET: NetOptions = { hidden: 16, nets: 3, epochs: 50, batch: 128, rate: 0.003, decay: 0.03, noise: 0.3, drop: 0.2, smooth: 0.05 };

/** Repeatable random numbers (mulberry32). */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The small network of pinchModel.ts, trained with Adam on small batches. */
export function trainNet(data: readonly Sample[], opts: NetOptions = NET, about = ''): PinchNet {
  const F = FINGERS.length;
  const P = FINGER_FEATURES.length;
  const n = 2 * P + 2 + F;
  const H = opts.hidden;
  // One row of inputs per finger of every sample (the same as netLogits).
  const X = new Float32Array(data.length * F * n);
  data.forEach((s, i) => {
    for (let k = 0; k < F; k++) {
      const at = (i * F + k) * n;
      for (let j = 0; j < P; j++) {
        const own = s.x[GLOBAL_COUNT + k * P + j]!;
        let least = Infinity;
        for (let o = 0; o < F; o++) if (o !== k) least = Math.min(least, s.x[GLOBAL_COUNT + o * P + j]!);
        X[at + j] = own;
        X[at + P + j] = own - least;
      }
      X[at + 2 * P] = s.x[0]!;
      X[at + 2 * P + 1] = Math.abs(s.x[0]!);
      X[at + 2 * P + 2 + k] = 1;
    }
  });
  const rows = data.length * F;
  const mean = new Array<number>(n).fill(0);
  const std = new Array<number>(n).fill(0);
  for (let r = 0; r < rows; r++) for (let j = 0; j < n; j++) mean[j]! += X[r * n + j]! / rows;
  for (let r = 0; r < rows; r++) for (let j = 0; j < n; j++) std[j]! += (X[r * n + j]! - mean[j]!) ** 2 / rows;
  for (let j = 0; j < n; j++) {
    const which = j >= 2 * P + 2;
    std[j] = which ? 1 : Math.sqrt(std[j]!) + 1e-3;
    if (which) mean[j] = 0;
  }
  for (let r = 0; r < rows; r++) for (let j = 0; j < n; j++) X[r * n + j] = (X[r * n + j]! - mean[j]!) / std[j]!;
  const sw = sampleWeights(data).map((v) => v * data.length);

  const round = (v: number) => Math.round(v * 1e4) / 1e4;
  const nets: PinchNet['nets'][number][] = [];
  for (let seed = 0; seed < opts.nets; seed++) {
    const rnd = random(seed + 1);
    const normal = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
    // a (H×n), b (H), c (H), d.
    const A = H * n;
    const th = new Float64Array(A + 2 * H + 1);
    for (let j = 0; j < A; j++) th[j] = normal() / Math.sqrt(n);
    for (let h = 0; h < H; h++) th[A + H + h] = normal() / Math.sqrt(H);
    const g = new Float64Array(th.length);
    const m = new Float64Array(th.length);
    const v = new Float64Array(th.length);
    const order = data.map((_, i) => i);
    const x = new Float64Array(F * n);
    const u = new Float64Array(F * H);
    const keep = new Float64Array(F * H);
    const z = new Float64Array(F + 1);
    let step = 0;
    for (let e = 0; e < opts.epochs; e++) {
      const rate = opts.rate * (1 - (0.9 * e) / opts.epochs);
      for (let i = order.length - 1; i > 0; i--) {
        const j = Math.floor(rnd() * (i + 1));
        [order[i], order[j]] = [order[j]!, order[i]!];
      }
      for (let from = 0; from < order.length; from += opts.batch) {
        const batch = order.slice(from, from + opts.batch);
        g.fill(0);
        for (const i of batch) {
          z[0] = 0;
          for (let k = 0; k < F; k++) {
            let score = th[A + 2 * H]!;
            for (let j = 0; j < n; j++) x[k * n + j] = X[(i * F + k) * n + j]! + opts.noise * normal();
            for (let h = 0; h < H; h++) {
              let s = th[A + h]!;
              for (let j = 0; j < n; j++) s += th[h * n + j]! * x[k * n + j]!;
              u[k * H + h] = Math.tanh(s);
              keep[k * H + h] = rnd() > opts.drop ? 1 / (1 - opts.drop) : 0;
              score += th[A + H + h]! * u[k * H + h]! * keep[k * H + h]!;
            }
            z[k + 1] = score;
          }
          const top = Math.max(...z);
          let sum = 0;
          for (let c = 0; c <= F; c++) sum += z[c] = Math.exp(z[c]! - top);
          for (let k = 0; k < F; k++) {
            const want = (data[i]!.y === k + 1 ? 1 - opts.smooth : 0) + opts.smooth / (F + 1);
            const d = ((z[k + 1]! / sum - want) * sw[i]!) / batch.length;
            g[A + 2 * H]! += d;
            for (let h = 0; h < H; h++) {
              const on = keep[k * H + h]!;
              if (!on) continue;
              const t = u[k * H + h]!;
              g[A + H + h]! += d * t * on;
              const back = d * th[A + H + h]! * on * (1 - t * t);
              g[A + h]! += back;
              for (let j = 0; j < n; j++) g[h * n + j]! += back * x[k * n + j]!;
            }
          }
        }
        step++;
        for (let j = 0; j < th.length; j++) {
          m[j] = 0.9 * m[j]! + 0.1 * g[j]!;
          v[j] = 0.999 * v[j]! + 0.001 * g[j]! * g[j]!;
          const weight = j < A || (j >= A + H && j < A + 2 * H);
          th[j]! -= (rate * (m[j]! / (1 - 0.9 ** step))) / (Math.sqrt(v[j]! / (1 - 0.999 ** step)) + 1e-8) + (weight ? rate * opts.decay * th[j]! : 0);
        }
      }
    }
    nets.push({ a: [...th.slice(0, A)].map(round), b: [...th.slice(A, A + H)].map(round), c: [...th.slice(A + H, A + 2 * H)].map(round), d: round(th[A + 2 * H]!) });
  }
  return { kind: 'net', features: [...FINGER_FEATURES], classes: [...CLASSES], mean: mean.map(round), std: std.map(round), hidden: H, nets, about };
}

/**
 * Temperature scaling: the T (logits divided by T) that makes the model's
 * probabilities honest on held-out samples (smallest weighted log loss).
 * Fit on samples the model was not trained on.
 */
export function fitTemperature(m: PinchModel, data: readonly Sample[]): number {
  if (!data.length) return 1;
  const sw = sampleWeights(data);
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

/**
 * Fits a model on training data only: inner folds (each part tested by a model from the other parts) give the
 * temperature and the levels; then the model is trained on all of it.
 */
export function fit(parts: readonly { rec: LandmarkRecording; frames: readonly LandmarkFrame[]; data: readonly Sample[] }[], about = ''): { model: PinchModel; levels: Levels; temperature: number } {
  const folds: Fold[] = [];
  const temps: number[] = [];
  for (const [i, p] of parts.entries()) {
    const m = trainNet(parts.filter((_q, j) => j !== i).flatMap((q) => q.data));
    const T = fitTemperature(m, p.data);
    temps.push(T);
    folds.push({ rec: p.rec, frames: p.frames, model: { ...m, temperature: T } });
  }
  const temperature = Math.round(Math.exp(temps.reduce((a, t) => a + Math.log(t), 0) / temps.length) * 1000) / 1000;
  return { model: { ...trainNet(parts.flatMap((p) => p.data), NET, about), temperature }, levels: tuneLevels(folds).levels, temperature };
}
