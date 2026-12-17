/**
 * Trains the pinch classifier on the pinch-test recordings and writes
 * src/gestures/pinchModel.json: `npm run train:pinch`.
 *
 * To retrain with more data: record the Pinch test (dev panel) on more
 * devices or people, save each file in tests/fixtures/pinch-test/, add its
 * name to DEVICES below, and run this. It prints fair validation first, for
 * the PR #7 recipe and the current one:
 * - cross-device: trained on one recording, tested on the other. The
 *   temperature (calibration) and the levels (on, off, margin, stable time)
 *   are fitted on the training recording only (its two halves, each tested
 *   by a model from the other half), never on the test recording;
 * - within a device: each half tested by a model from the other half
 *   (levels and temperature from the other device).
 * Each as first-pinch confusion matrices per orientation (what the first
 * pinch of each pinch step was read as: what makes an instrument), the
 * recall / wrong / false-pinch tables, and a calibration check.
 * Then it fits the recipe on all recordings (levels and temperature from
 * cross-device folds), saves the model and prints the levels to put in
 * GESTURES.pinch. Set PINCH_TRAIN_SAVE=0 to only validate.
 * Output is also saved to scripts/train-pinch.last.txt.
 */
import { writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { GESTURES } from '../src/gestures/config';
import { PinchTracker, baseThresholds } from '../src/gestures/pinch';
import { CLASSES, predict, type PinchModel } from '../src/gestures/pinchModel';
import { samples, type Sample } from '../tests/helpers/pinchData';
import { activeHand, evaluate, mergeEval, replay, stepBounds, summarise, type EvalResult } from '../tests/helpers/pinchEval';
import { halves, loadPinchTest, table } from '../tests/helpers/pinchReport';
import { LABELS, addMatrix, emptyMatrix, matrixText, type Matrix } from '../tests/helpers/confusion';
import { TRAIN_PR7, TRAIN_SHARED, fit, runFold, train, withLevels, type Levels, type Recipe } from './pinchTrain';
import { CalibrationSession, type PinchCalibration } from '../src/gestures/calibration';
import type { LandmarkRecording } from '../src/dev/recordingFormat';
import type { Finger } from '../src/model/instruments';
import pr7 from './pinchModel.pr7.json' with { type: 'json' };

const DEVICES = ['laptop', 'phone'] as const;
const ORIENTS = ['palm', 'side', 'back'] as const;
const PR7_LEVELS: Levels = { on: 0.6, off: 0.3, margin: 0.2, stableFrames: 2, stableMs: 100 };

/** The recipes compared: the PR #7 one (its input, fixed levels, no calibration) and the current one. */
const RECIPES: { recipe: Recipe; input: 'contact' | 'display' }[] = [
  { recipe: { name: 'PR #7 recipe', opts: TRAIN_PR7, calibrate: false, tune: false, fixed: PR7_LEVELS }, input: 'display' },
  { recipe: { name: 'new', opts: TRAIN_SHARED, calibrate: true, tune: true }, input: 'contact' },
];

const out: string[] = [];
const log = (s = '') => (out.push(s), console.log(s));

/** Runs `fn` with GESTURES.pinch.input set to `input` (samples and detectors read it). */
function withInput<T>(input: 'contact' | 'display', fn: () => T): T {
  const before = GESTURES.pinch.input;
  GESTURES.pinch.input = input;
  try {
    return fn();
  } finally {
    GESTURES.pinch.input = before;
  }
}

const addAll = (into: Record<string, Matrix>, m: Record<string, Matrix>) => {
  for (const [o, x] of Object.entries(m)) addMatrix((into[o] ??= emptyMatrix()), x);
  return into;
};
const matrices = (title: string, ms: Record<string, Matrix>) => {
  for (const o of ORIENTS) if (ms[o]) log(matrixText(`${title} · ${o}`, ms[o]));
};
const falses = (r: EvalResult) => {
  const s = summarise(r);
  return `false pinches ${s.falsePerMin.toFixed(2)}/min`;
};

/** Reliability: predicted finger probability (binned) against how often that finger is really pinched. */
function reliability(models: { m: PinchModel; data: readonly Sample[] }[]): string {
  const bins = Array.from({ length: 5 }, () => ({ p: 0, hit: 0, n: 0 }));
  for (const { m, data } of models)
    for (const s of data) {
      const p = predict(m, s.x);
      CLASSES.forEach((c, k) => {
        if (c === 'none') return;
        const b = bins[Math.min(4, Math.floor(p[c] * 5))]!;
        b.p += p[c];
        b.hit += s.y === k ? 1 : 0;
        b.n++;
      });
    }
  return bins.map((b, i) => `${(i * 0.2).toFixed(1)}–${((i + 1) * 0.2).toFixed(1)}: mean p ${b.n ? (b.p / b.n).toFixed(2) : '–'} → pinched ${b.n ? (b.hit / b.n).toFixed(2) : '–'} (${b.n})`).join('\n  ');
}

it('train the pinch classifier', () => {
  const recs = Object.fromEntries(DEVICES.map((d) => [d, loadPinchTest(d)])) as Record<string, LandmarkRecording>;
  const totals: Record<string, { cross: Record<string, Matrix>; halves: Record<string, Matrix>; falseCross: number; msCross: number }> = {};

  for (const { recipe, input } of RECIPES) {
    withInput(input, () => {
      const data = Object.fromEntries(DEVICES.map((d) => [d, samples(recs[d]!)])) as Record<string, Sample[]>;
      const parts = (d: string) => {
        const rec = recs[d]!;
        const [fa, fb] = halves(rec);
        const cut = fa.at(-1)!.t;
        return [
          { rec, frames: fa, data: data[d]!.filter((s) => s.t <= cut) },
          { rec, frames: fb, data: data[d]!.filter((s) => s.t > cut) },
        ];
      };
      log(`\n################ ${recipe.name} (input '${input}', ${recipe.opts.features?.length} features per finger, l2 ${recipe.opts.l2}) ################`);
      for (const d of DEVICES) log(`${d}: ${data[d]!.length} labelled frames (${CLASSES.map((c, k) => `${c} ${data[d]!.filter((s) => s.y === k).length}`).join(', ')})`);
      const t: (typeof totals)[string] = { cross: {}, halves: {}, falseCross: 0, msCross: 0 };
      const fits = Object.fromEntries(DEVICES.map((d) => [d, fit(recipe, parts(d))]));
      const fitted: { m: PinchModel; data: readonly Sample[] }[] = [];
      for (const [from, to] of [['laptop', 'phone'], ['phone', 'laptop']] as const) {
        const f = fits[from]!;
        fitted.push({ m: f.model, data: data[to]! });
        const run = runFold({ rec: recs[to]!, frames: recs[to]!.frames, model: f.model }, withLevels(f.levels));
        const l = f.levels;
        log(`\n### cross-device: trained on ${from}, tested on ${to}. Levels (from ${from} only): on ${l.on}, off ${l.off}, margin ${l.margin}, stable ${l.stableFrames} frames / ${l.stableMs} ms; temperature ${f.temperature}`);
        matrices(`${to} first pinch`, run.first);
        log(table(`${to} (model from ${from})`, run.result));
        addAll(t.cross, run.first);
        const all = Object.values(run.result.falses).reduce((a, v) => ({ ms: a.ms + v.ms, on: a.on + v.onsets }), { ms: 0, on: 0 });
        t.falseCross += all.on;
        t.msCross += all.ms;
      }
      log(`\n### calibration check, cross-device frames (finger probabilities): \n  ${reliability(fitted)}`);
      for (const d of DEVICES) {
        const other = DEVICES.find((x) => x !== d)!;
        const f = fits[other]!;
        const [pa, pb] = parts(d);
        const half: Record<string, Matrix> = {};
        const evals: EvalResult[] = [];
        for (const [tr, te] of [[pa!, pb!], [pb!, pa!]] as const) {
          const m = recipe.calibrate ? { ...(train('shared', tr.data, '', recipe.opts) as object), temperature: f.temperature } as PinchModel : train('shared', tr.data, '', recipe.opts);
          const run = runFold({ rec: te.rec, frames: te.frames, model: m }, withLevels(f.levels));
          addAll(half, run.first);
          evals.push(run.result);
        }
        log(`\n### within ${d}: each half by a model from the other half (levels and temperature from ${other})`);
        matrices(`${d} first pinch`, half);
        log(`  ${falses(mergeEval(evals[0]!, evals[1]!))}`);
        addAll(t.halves, half);
      }
      totals[recipe.name] = t;
    });
  }

  log('\n################ Summary: first pinch, both devices ################');
  for (const [name, t] of Object.entries(totals)) {
    log(`\n## ${name}: cross-device (false pinches ${((t.falseCross * 60000) / t.msCross).toFixed(2)}/min)`);
    matrices(`${name} cross`, t.cross);
    log(`## ${name}: within-device halves`);
    matrices(`${name} halves`, t.halves);
  }

  // The shipped PR #7 model (trained on both recordings: in-sample, optimistic), with the input it was trained on and with 'contact'.
  for (const input of ['display', 'contact'] as const) {
    const cfg = { ...withLevels(PR7_LEVELS), input };
    const first: Record<string, Matrix> = {};
    for (const d of DEVICES) addAll(first, runFold({ rec: recs[d]!, frames: recs[d]!.frames, model: pr7 as PinchModel }, cfg).first);
    log(`\n## PR #7 model as shipped (in-sample), input '${input}'`);
    matrices('PR #7 shipped', first);
  }

  // Calibration gain (personal calibration): a model from the other device, calibrated on the first palm-on steps.
  for (const [from, to] of [['laptop', 'phone'], ['phone', 'laptop']] as const) {
    const m = train('shared', samples(recs[from]!));
    const rec = recs[to]!;
    const { calibration, rest } = calibrateOn(rec, m);
    log(`\n### personal calibration on ${to} (model from ${from}): shift ${JSON.stringify(calibration?.shift)}`);
    log(table(`${to} rest · not calibrated`, evaluate(rec, new PinchTracker({ model: m }), rest)));
    log(table(`${to} rest · calibrated`, evaluate(rec, new PinchTracker({ model: m, calibration }), rest)));
  }

  // Final: the current recipe on all recordings; levels and temperature from the two cross-device folds.
  const recipe = RECIPES.at(-1)!.recipe;
  const parts = DEVICES.map((d) => ({ rec: recs[d]!, frames: recs[d]!.frames, data: samples(recs[d]!) }));
  const all = parts.flatMap((p) => p.data);
  const f = fit(recipe, parts, `Trained on ${DEVICES.join(', ')} (${all.length} frames) by scripts/train-pinch.script.ts.`);
  const l = f.levels;
  log(`\n## Final model: temperature ${f.temperature}; levels for GESTURES.pinch: model { on: ${l.on}, off: ${l.off}, margin: ${l.margin} }, stableFrames ${l.stableFrames}, stableMs ${l.stableMs}`);
  const cur = GESTURES.pinch;
  if (cur.model.on !== l.on || cur.model.off !== l.off || cur.model.margin !== l.margin || cur.stableFrames !== l.stableFrames || cur.stableMs !== l.stableMs)
    log('   NOTE: src/gestures/config.ts has other levels: update GESTURES.pinch to these.');
  if (process.env.PINCH_TRAIN_SAVE !== '0') {
    writeFileSync('src/gestures/pinchModel.json', JSON.stringify(f.model, null, 1) + '\n');
    log(`Saved src/gestures/pinchModel.json (${all.length} frames).`);
  }
  void LABELS;
  writeFileSync('scripts/train-pinch.last.txt', out.join('\n') + '\n');
});

/** Replays the first palm-on steps (open, then one pinch per finger) into a calibration; returns it and the frames after. */
function calibrateOn(rec: LandmarkRecording, model: PinchModel): { calibration: PinchCalibration | null; rest: LandmarkRecording['frames'] } {
  const steps = rec.pinchTest!.steps;
  const fingers = new Set<string>();
  let end = 0;
  for (const s of steps) {
    if (s.kind === 'pinch' && s.orientation === 'palm' && s.finger) fingers.add(s.finger);
    if (fingers.size === 4 && s.kind === 'release') {
      end = s.endMs;
      break;
    }
  }
  const head = rec.frames.filter((f) => f.t <= end);
  const res = replay(rec, new PinchTracker({ model }), head);
  const session = new CalibrationSession(0);
  const bounds = stepBounds(rec);
  for (const f of res) {
    const l = f.label;
    const act = activeHand(f.hands);
    if (!l || !act || act.status !== 'tracked' || (l.kind !== 'open' && l.kind !== 'pinch')) continue;
    const st = f.states.get(act.id) as unknown as { scores: Record<Finger, number> } | undefined;
    if (!st) continue;
    session.addFor(l.kind === 'open' ? 'open' : (l.finger as Finger), f.t - bounds.get(l.step)!.startMs, st.scores);
  }
  return { calibration: session.result(Date.now(), (f) => baseThresholds(f)), rest: rec.frames.filter((f) => f.t > end) };
}
