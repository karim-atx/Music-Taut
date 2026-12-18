/**
 * Trains the pinch classifier (src/gestures/pinchModel.json) on the pinch-test
 * recordings, with the app's tracking configuration (tracking/profiles.ts,
 * tuned): `npm run train:pinch`. Round 2.
 *
 * Training data: every Pinch test (tests/fixtures/pinch-test/: per device the
 * PR #7 one and Pinch test 2). Never the Angles test (held out) or play logs.
 *
 * It prints, in order:
 * 1. Cross-device validation: trained (and its levels and temperature fitted)
 *    on one device's recordings only, tested on the other device's. First-pinch
 *    confusion matrices per orientation and device, recall / wrong tables.
 *    The shipped model (before retraining) on the same test files, for
 *    comparison (in-sample on the PR #7 files: it was trained on them).
 * 2. The held-out Angles test, shipped vs retrained model: per angle, how
 *    long the index pinch was held right, held as another finger, or not
 *    held; and false pinches in the open-hand angles.
 * 3. A per-stage breakdown of every failed pinch step (cross-device runs and
 *    the Angles test): hand lost / phantom / landmarks wrong / classifier
 *    wrong / temporal logic (see `stageOf`).
 * Then it fits on all recordings. It saves the model only with
 * PINCH_TRAIN_SAVE=1: in Round 2 the retrained model did no better cross-device
 * and worse on the held-out Angles test, so the PR #7-era model stays (PLAN.md).
 * Output also goes to scripts/train-pinch.last.txt.
 */
import { writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { GESTURES } from '../src/gestures/config';
import { PinchTracker } from '../src/gestures/pinch';
import { CLASSES, PINCH_MODEL, type PinchModel } from '../src/gestures/pinchModel';
import { type LandmarkRecording } from '../src/dev/recordingFormat';
import type { Finger } from '../src/model/instruments';
import { LM } from '../src/tracking/types';
import { DEFAULT_PROFILE, PROFILES, applyProfile } from '../src/tracking/profiles';
import { samples, type Sample } from '../tests/helpers/pinchData';
import { activeHand, mergeEval, replay, type EvalResult } from '../tests/helpers/pinchEval';
import { loadPinchTest, table } from '../tests/helpers/pinchReport';
import { addMatrix, emptyMatrix, matrixText, type Matrix } from '../tests/helpers/confusion';
import { judge } from '../tests/helpers/phantomJudge';
import { TRAIN_SHARED, fit, runFold, withLevels, type Levels, type Recipe } from './pinchTrain';
import { loadFixture } from '../tests/helpers/fixtures';

const GROUPS = { laptop: ['laptop', 'laptop-2'], phone: ['phone', 'phone-2'] } as const;
type Device = keyof typeof GROUPS;
const DEVICES: Device[] = ['laptop', 'phone'];
const ORIENTS = ['palm', 'side', 'back', 'far'] as const;
const RECIPE: Recipe = { name: 'Round 2 (tuned tracking)', opts: TRAIN_SHARED, calibrate: true, tune: true };

const out: string[] = [];
const log = (s = '') => (out.push(s), console.log(s));
const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : '–');

const addAll = (into: Record<string, Matrix>, m: Record<string, Matrix>) => {
  for (const [o, x] of Object.entries(m)) addMatrix((into[o] ??= emptyMatrix()), x);
  return into;
};
const matrices = (title: string, ms: Record<string, Matrix>) => {
  for (const o of ORIENTS) if (ms[o]) log(matrixText(`${title} · ${o}`, ms[o]));
};
const shippedLevels = (): Levels => ({ on: GESTURES.pinch.model.on, off: GESTURES.pinch.model.off, margin: GESTURES.pinch.model.margin, stableFrames: GESTURES.pinch.stableFrames, stableMs: GESTURES.pinch.stableMs });

/** Why a failed pinch step failed: the first stage of the chain that went wrong. */
type Stage = 'hand lost' | 'phantom' | 'landmarks wrong' | 'classifier wrong' | 'temporal logic';

/** Thumb-tip to fingertip distance over palm length (wrist to middle knuckle), in the image (aspect-corrected). */
function gapRatio(h: { landmarks: readonly { x: number; y: number }[] }, f: Finger, aspect: number): number {
  const tip = { index: LM.INDEX_TIP, middle: LM.MIDDLE_TIP, ring: LM.RING_TIP, pinky: LM.PINKY_TIP }[f];
  const d = (a: number, b: number) => Math.hypot((h.landmarks[a]!.x - h.landmarks[b]!.x) * aspect, h.landmarks[a]!.y - h.landmarks[b]!.y);
  return d(LM.THUMB_TIP, tip) / Math.max(1e-6, d(LM.WRIST, LM.MIDDLE_MCP));
}
const FINGERS: Finger[] = ['index', 'middle', 'ring', 'pinky'];
/** The landmarks show the asked finger touching the thumb: its gap under 0.35 palm lengths and the smallest of the four. */
const CONTACT = 0.35;

/**
 * The stage a failed step failed at, from its frames (the active hand):
 * - hand lost: no tracked hand for over half the step;
 * - phantom: the hand used was mostly a detection the phantom judge rejects;
 * - landmarks wrong: in no frame do the landmarks show the asked finger touching the thumb (gap < 0.35 palm, and the
 *   smallest of the four): MediaPipe's hand does not show the pinch, so no classifier could read it;
 * - classifier wrong: the landmarks show it, but the model's top finger was the asked one in under 2 frames;
 * - temporal logic: the model's top finger was the asked one for 2+ frames, yet the tracker did not start it
 *   (levels, margin, stable time) or started another first.
 */
function stageOf(rec: LandmarkRecording, frames: EvalResult['frames'], asked: Finger): Stage {
  const aspect = rec.source.width / rec.source.height;
  const verdicts = judge(rec);
  let tracked = 0;
  let phantom = 0;
  let shows = 0;
  let top = 0;
  for (const f of frames) {
    const act = activeHand(f.hands.filter((h) => h.status === 'tracked'));
    if (!act) continue;
    tracked++;
    if (verdicts.get(act.raw)?.phantom) phantom++;
    const gaps = FINGERS.map((x) => gapRatio(act.hand, x, aspect));
    const g = gaps[FINGERS.indexOf(asked)]!;
    if (g < CONTACT && g <= Math.min(...gaps)) shows++;
    const s = f.states.get(act.id) as unknown as { scores?: Record<Finger, number> } | undefined;
    const sc = s?.scores;
    if (sc) {
      const best = FINGERS.reduce((a, b) => (sc[b] > sc[a] ? b : a));
      if (best === asked && sc[best] > 0) top++;
    }
  }
  if (tracked < frames.length / 2) return 'hand lost';
  if (phantom > tracked / 2) return 'phantom';
  if (shows === 0) return 'landmarks wrong';
  if (top < 2) return 'classifier wrong';
  return 'temporal logic';
}

/** Pinch steps of a pinch test: first pinch read as the asked finger, else the stage that failed. */
function pinchStepStages(rec: LandmarkRecording, res: EvalResult['frames'], into: Record<string, number>, device: string): void {
  const steps = rec.pinchTest?.steps.filter((s) => s.kind === 'pinch' && s.finger) ?? [];
  for (const s of steps) {
    const fr = res.filter((f) => f.t >= s.startMs && f.t < s.endMs);
    let first: string | null = null;
    const serial = new Map<number, number>();
    const pre = res.filter((f) => f.t < s.startMs).at(-1);
    if (pre) for (const [id, st] of pre.states) serial.set(id, st.serial);
    for (const f of fr) {
      const act = activeHand(f.hands);
      for (const [id, st] of f.states) {
        const before = serial.get(id) ?? -1;
        serial.set(id, st.serial);
        if (first === null && id === act?.id && st.serial > before && st.finger) first = st.finger;
      }
    }
    if (first === s.finger) continue;
    const stage = first !== null ? `wrong finger → ${stageOf(rec, fr, s.finger as Finger)}` : `missed → ${stageOf(rec, fr, s.finger as Finger)}`;
    const key = `${device} · ${stage}`;
    into[key] = (into[key] ?? 0) + 1;
  }
}

function loadAngles(device: Device): LandmarkRecording {
  return loadFixture(`angles/${device}`);
}

/** The Angles test with one model: per angle, index pinch held right / as another finger / not; false pinch time in open steps. */
function anglesReport(rec: LandmarkRecording, model: PinchModel, levels: Levels, stages: Record<string, number>, device: string): string[] {
  const res = replay(rec, new PinchTracker({ model, cfg: withLevels(levels) }));
  const rows = new Map<string, { ms: number; right: number; wrong: number; falseMs: number; open: number }>();
  const steps = rec.pinchTest?.steps ?? [];
  for (const s of steps) {
    if (s.kind !== 'angle') continue;
    const angle = (s as { angle?: string }).angle ?? '?';
    const r = rows.get(angle) ?? { ms: 0, right: 0, wrong: 0, falseMs: 0, open: 0 };
    // The first 600 ms of a step is the turn into it: not counted.
    const fr = res.filter((f) => f.t >= s.startMs + 600 && f.t < s.endMs);
    let right = 0;
    let wrong = 0;
    for (let i = 1; i < fr.length; i++) {
      const dt = fr[i]!.t - fr[i - 1]!.t;
      const act = activeHand(fr[i]!.hands);
      const finger = act ? fr[i]!.states.get(act.id)?.finger ?? null : null;
      if (s.finger) {
        r.ms += dt;
        if (finger === s.finger) (r.right += dt), (right += dt);
        else if (finger) (r.wrong += dt), (wrong += dt);
      } else {
        r.open += dt;
        if (finger) r.falseMs += dt;
      }
    }
    if (s.finger && fr.length > 1 && right < 0.5 * (fr.at(-1)!.t - fr[0]!.t)) {
      const key = `${device} angles · ${wrong > right ? 'wrong finger' : 'not held'} → ${stageOf(rec, fr, s.finger as Finger)}`;
      stages[key] = (stages[key] ?? 0) + 1;
    }
    rows.set(angle, r);
  }
  return [...rows].map(([a, r]) => `  ${a.padEnd(18)} pinch held right ${pct(r.right, r.ms).padStart(4)}, wrong finger ${pct(r.wrong, r.ms).padStart(4)} · open hand: false pinch ${pct(r.falseMs, r.open).padStart(4)} of the time`);
}

it('train the pinch classifier', () => {
  applyProfile(PROFILES[DEFAULT_PROFILE]);
  const recs = Object.fromEntries(DEVICES.flatMap((d) => GROUPS[d].map((n) => [n, loadPinchTest(n)]))) as Record<string, LandmarkRecording>;
  const data = Object.fromEntries(Object.entries(recs).map(([n, r]) => [n, samples(r)])) as Record<string, Sample[]>;
  log(`Tracking: the default profile, ${DEFAULT_PROFILE} (tracking/profiles.ts). Training recordings: ${Object.keys(recs).join(', ')}. Held out: angles/laptop, angles/phone.`);
  for (const [n, d] of Object.entries(data)) log(`${n}: ${d.length} labelled frames (${CLASSES.map((c, k) => `${c} ${d.filter((s) => s.y === k).length}`).join(', ')})`);
  const stages: Record<string, number> = {};
  const stagesShipped: Record<string, number> = {};

  // 1. Cross-device.
  const parts = (d: Device) => GROUPS[d].map((n) => ({ rec: recs[n]!, frames: recs[n]!.frames, data: data[n]! }));
  const cross: Record<string, Matrix> = {};
  const crossShipped: Record<string, Matrix> = {};
  for (const [from, to] of [['laptop', 'phone'], ['phone', 'laptop']] as const) {
    const f = fit(RECIPE, parts(from));
    const l = f.levels;
    log(`\n### cross-device: trained on ${from} (${GROUPS[from].join(' + ')}), tested on ${to}. Levels (from ${from} only): on ${l.on}, off ${l.off}, margin ${l.margin}, stable ${l.stableFrames} frames / ${l.stableMs} ms; temperature ${f.temperature}`);
    const evals: EvalResult[] = [];
    const evalsShipped: EvalResult[] = [];
    const first: Record<string, Matrix> = {};
    const firstShipped: Record<string, Matrix> = {};
    for (const n of GROUPS[to]) {
      const run = runFold({ rec: recs[n]!, frames: recs[n]!.frames, model: f.model }, withLevels(f.levels));
      addAll(first, run.first);
      evals.push(run.result);
      pinchStepStages(recs[n]!, run.result.frames, stages, n);
      const ship = runFold({ rec: recs[n]!, frames: recs[n]!.frames, model: PINCH_MODEL }, withLevels(shippedLevels()));
      addAll(firstShipped, ship.first);
      evalsShipped.push(ship.result);
      pinchStepStages(recs[n]!, ship.result.frames, stagesShipped, n);
    }
    matrices(`${to} first pinch (retrained, model from ${from})`, first);
    log(table(`${to} (retrained, model from ${from})`, evals.reduce((a, b) => mergeEval(a, b))));
    matrices(`${to} first pinch (shipped model)`, firstShipped);
    log(table(`${to} (shipped model)`, evalsShipped.reduce((a, b) => mergeEval(a, b))));
    addAll(cross, first);
    addAll(crossShipped, firstShipped);
  }
  log('\n## Both devices, first pinch, cross-device (retrained)');
  matrices('retrained · both devices', cross);
  log('\n## Both devices, first pinch (shipped model; in-sample on the PR #7 files)');
  matrices('shipped · both devices', crossShipped);

  // Final model: all training recordings.
  const all = DEVICES.flatMap(parts);
  const final = fit(RECIPE, all, `Trained on ${Object.keys(recs).join(', ')} (${all.reduce((n, p) => n + p.data.length, 0)} frames) with the tuned tracking, by scripts/train-pinch.script.ts (Round 2).`);
  const l = final.levels;

  // 2. Held-out Angles test.
  for (const d of DEVICES) {
    const rec = loadAngles(d);
    log(`\n## Held out: Angles test, ${d} (index pinch held through each angle; open hand: no pinch)`);
    log(' shipped model:');
    for (const line of anglesReport(rec, PINCH_MODEL, shippedLevels(), stagesShipped, d)) log(line);
    log(' retrained model:');
    for (const line of anglesReport(rec, final.model, l, stages, d)) log(line);
  }

  // 3. Per-stage breakdown.
  for (const [name, st] of [['retrained (cross-device + angles)', stages], ['shipped', stagesShipped]] as const) {
    log(`\n## Failed pinch steps by stage, ${name}`);
    for (const [k, n] of Object.entries(st).sort()) log(`  ${k}: ${n}`);
  }

  log(`\n## Final model: temperature ${final.temperature}; levels for GESTURES.pinch: model { on: ${l.on}, off: ${l.off}, margin: ${l.margin} }, stableFrames ${l.stableFrames}, stableMs ${l.stableMs}`);
  const cur = GESTURES.pinch;
  if (cur.model.on !== l.on || cur.model.off !== l.off || cur.model.margin !== l.margin || cur.stableFrames !== l.stableFrames || cur.stableMs !== l.stableMs)
    log('   NOTE: src/gestures/config.ts has other levels: update GESTURES.pinch to these.');
  if (process.env.PINCH_TRAIN_SAVE === '1') {
    writeFileSync('src/gestures/pinchModel.json', JSON.stringify(final.model, null, 1) + '\n');
    log('Saved src/gestures/pinchModel.json.');
  }
  writeFileSync('scripts/train-pinch.last.txt', out.join('\n') + '\n');
});
