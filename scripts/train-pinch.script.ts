/**
 * Trains the pinch classifier on the pinch-test recordings and writes
 * src/gestures/pinchModel.json: `npm run train:pinch`.
 *
 * To retrain with more data: record the Pinch test (dev panel) on more
 * devices or people, save each file in tests/fixtures/pinch-test/, add its
 * name to DEVICES below, and run this. It prints fair validation first:
 * - cross-device: trained on one recording, tested on the other;
 * - within a device: trained on one half (by time), tested on the other;
 * - held-out: each half tested with a model trained on everything else.
 * Then it trains on everything and saves the model. Set PINCH_TRAIN_SAVE=0 to
 * only validate.
 */
import { writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { GESTURES } from '../src/gestures/config';
import { PinchTracker } from '../src/gestures/pinch';
import { CLASSES, predict, type PinchModel } from '../src/gestures/pinchModel';
import { samples, type Sample } from '../tests/helpers/pinchData';
import { evaluate, mergeEval, type Detector, type EvalResult } from '../tests/helpers/pinchEval';
import { halves, loadPinchTest, table } from '../tests/helpers/pinchReport';
import { train, type Kind } from './pinchTrain';
import { CalibrationSession, type PinchCalibration } from '../src/gestures/calibration';
import { baseThresholds } from '../src/gestures/pinch';
import type { LandmarkRecording } from '../src/dev/recordingFormat';
import type { Finger } from '../src/model/instruments';
import { activeHand, replay, stepBounds } from '../tests/helpers/pinchEval';

const DEVICES = ['laptop', 'phone'] as const;

/** The classifier with a given model, or (no model) the hand-tuned score. */
const detector =
  (model?: PinchModel): (() => Detector) =>
  () =>
    new PinchTracker(model ? { model } : { cfg: { ...GESTURES.pinch, detector: 'score' } });

/** Balanced per-frame accuracy of a model on samples. */
function frameAccuracy(m: PinchModel, data: readonly Sample[]): string {
  const right = new Array(CLASSES.length).fill(0);
  const all = new Array(CLASSES.length).fill(0);
  for (const s of data) {
    const p = predict(m, s.x);
    const best = CLASSES.reduce((a, c) => (p[c] > p[a] ? c : a), CLASSES[0]);
    all[s.y]++;
    if (CLASSES.indexOf(best) === s.y) right[s.y]++;
  }
  return CLASSES.map((c, k) => `${c} ${all[k] ? ((100 * right[k]) / all[k]).toFixed(0) : '–'}%`).join(', ');
}

it('train the pinch classifier', () => {
  const recs = Object.fromEntries(DEVICES.map((d) => [d, loadPinchTest(d)]));
  const data: Record<string, Sample[]> = {};
  const halfData: Record<string, [Sample[], Sample[]]> = {};
  for (const d of DEVICES) {
    const rec = recs[d]!;
    data[d] = samples(rec);
    const [a] = halves(rec);
    const cut = a.at(-1)!.t;
    halfData[d] = [data[d]!.filter((s) => s.t <= cut), data[d]!.filter((s) => s.t > cut)];
    const counts = CLASSES.map((c, k) => `${c} ${data[d]!.filter((s) => s.y === k).length}`).join(', ');
    console.log(`${d}: ${data[d]!.length} labelled frames (${counts})`);
  }
  const out: string[] = [];
  const log = (s: string) => (out.push(s), console.log(s));
  const kinds = (process.env.PINCH_KINDS ?? 'shared,softmax').split(',') as Kind[];
  for (const kind of kinds) {
  log(`\n################ ${kind} ################`);

  // Cross-device.
  for (const [from, to] of [['laptop', 'phone'], ['phone', 'laptop']] as const) {
    const m = train(kind, data[from]!);
    log(`\n### cross-device: trained on ${from}, tested on ${to}. Frames: ${frameAccuracy(m, data[to]!)}`);
    log(table(`${to} (model from ${from})`, evaluate(recs[to]!, detector(m)())));
  }
  // Within a device, by halves.
  for (const d of DEVICES) {
    const rec = recs[d]!;
    const [fa, fb] = halves(rec);
    const [sa, sb] = halfData[d]!;
    const ma = train(kind, sa);
    const mb = train(kind, sb);
    log(`\n### within ${d}: halves. Frames: ${frameAccuracy(ma, sb)} | ${frameAccuracy(mb, sa)}`);
    log(table(`${d} (each half by a model from the other half)`, mergeEval(evaluate(rec, detector(mb)(), fa), evaluate(rec, detector(ma)(), fb))));
  }
  // Held-out: each half by a model trained on everything else; also the score on the same halves.
  const held: Record<string, EvalResult> = {};
  void held;
  for (const d of DEVICES) {
    const rec = recs[d]!;
    const [fa, fb] = halves(rec);
    const [sa, sb] = halfData[d]!;
    const others = DEVICES.filter((x) => x !== d).flatMap((x) => data[x]!);
    const forA = train(kind, [...others, ...sb]);
    const forB = train(kind, [...others, ...sa]);
    held[d] = mergeEval(evaluate(rec, detector(forA)(), fa), evaluate(rec, detector(forB)(), fb));
    log(`\n### held-out ${d}: each half by a model trained on the other device and the other half`);
    log(table(`${d} · model (held-out)`, held[d]!));
    if (kind === kinds[0]) log(table(`${d} · score`, mergeEval(evaluate(rec, detector()(), fa), evaluate(rec, detector()(), fb))));
  }
  }

  // Calibration gain: a model from the other device (a new device or person), calibrated on the first palm-on
  // steps of this recording (open hand and one pinch of each finger), tested on the rest.
  for (const [from, to] of [['laptop', 'phone'], ['phone', 'laptop']] as const) {
    const m = train('shared', data[from]!);
    const rec = recs[to]!;
    const { calibration, rest } = calibrateOn(rec, m);
    log(`\n### calibration on ${to} (model from ${from}): shift ${JSON.stringify(calibration?.shift)}`);
    log(table(`${to} rest · not calibrated`, evaluate(rec, new PinchTracker({ model: m }), rest)));
    log(table(`${to} rest · calibrated`, evaluate(rec, new PinchTracker({ model: m, calibration }), rest)));
  }

  if (process.env.PINCH_TRAIN_SAVE !== '0') {
    const all = DEVICES.flatMap((d) => data[d]!);
    const m = train(kinds[0]!, all, `Trained on ${DEVICES.join(', ')} (${all.length} frames) by scripts/train-pinch.script.ts.`);
    writeFileSync('src/gestures/pinchModel.json', JSON.stringify(m, null, 1) + '\n');
    log(`\nSaved src/gestures/pinchModel.json (${all.length} frames).`);
  }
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
  const out = replay(rec, new PinchTracker({ model }), head);
  const session = new CalibrationSession(0);
  const bounds = stepBounds(rec);
  for (const f of out) {
    const l = f.label;
    const act = activeHand(f.hands);
    if (!l || !act || act.status !== 'tracked' || (l.kind !== 'open' && l.kind !== 'pinch')) continue;
    const st = f.states.get(act.id) as unknown as { scores: Record<Finger, number> } | undefined;
    if (!st) continue;
    session.addFor(l.kind === 'open' ? 'open' : (l.finger as Finger), f.t - bounds.get(l.step)!.startMs, st.scores);
  }
  return { calibration: session.result(Date.now(), (f) => baseThresholds(f)), rest: rec.frames.filter((f) => f.t > end) };
}
