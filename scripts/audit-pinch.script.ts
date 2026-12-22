/**
 * Recognition audit on the pinch-test recordings: `npm run audit:pinch`.
 * Prints, per device:
 * - first-pinch confusion matrices (what the first pinch of each pinch step
 *   was read as), for the shipped model (trained on these same recordings:
 *   optimistic), a model from the other device, and a model from the other
 *   half of the same recording;
 * - smoothing lag at contact: when the thumb–finger gap reaches contact in
 *   the raw landmarks versus the smoothed ones the classifier sees;
 * - landmark quality: per-finger jitter of still hands, and how often
 *   fingertips collapse together or swap order;
 * - fast moves: how often the hand is lost during swipes and flicks.
 */
import { writeFileSync } from 'node:fs';
import { it } from 'vitest';
import type { LandmarkRecording } from '../src/dev/recordingFormat';
import { HandPoseTracker } from '../src/gestures/handPose';
import { PinchTracker } from '../src/gestures/pinch';
import { handFrame, toLocal } from '../src/gestures/pinchFeatures';
import { gap } from '../src/gestures/pinchScore';
import { FINGERS, type Finger } from '../src/model/instruments';
import { HandPersistence } from '../src/tracking/coasting';
import type { HandFrame } from '../src/tracking/types';
import { addMatrix, emptyMatrix, firstPinchMatrices, matrixText, type Matrix } from '../tests/helpers/confusion';
import { samples, type Sample } from '../tests/helpers/pinchData';
import { activeHand, evaluate, median, stepBounds } from '../tests/helpers/pinchEval';
import { halves, loadPinchTest } from '../tests/helpers/pinchReport';
import { train } from './pinchTrain';

const DEVICES = ['laptop', 'phone'] as const;
const TIPS: Record<Finger, number> = { index: 8, middle: 12, ring: 16, pinky: 20 };
const out: string[] = [];
const log = (s = '') => (out.push(s), console.log(s));
const f0 = (v: number) => (Number.isFinite(v) ? v.toFixed(0) : '–');
const f2 = (v: number) => (Number.isFinite(v) ? v.toFixed(2) : '–');

function matrices(title: string, ms: Record<string, Matrix>): void {
  for (const o of ['palm', 'side', 'back']) if (ms[o]) log(matrixText(`${title} · ${o}`, ms[o]));
}

it('recognition audit', () => {
  const recs = Object.fromEntries(DEVICES.map((d) => [d, loadPinchTest(d)])) as Record<string, LandmarkRecording>;
  const data = Object.fromEntries(DEVICES.map((d) => [d, samples(recs[d]!)])) as Record<string, Sample[]>;

  log('# 1. First pinch of each pinch step (one per hand, orientation and finger: 2 per finger and orientation)');
  const total = { shipped: emptyMatrix(), cross: emptyMatrix(), half: emptyMatrix() };
  for (const d of DEVICES) {
    const rec = recs[d]!;
    log(`\n## ${d}`);
    const shipped = firstPinchMatrices(rec, evaluate(rec, new PinchTracker()).frames);
    matrices(`${d} shipped model`, shipped);
    const other = DEVICES.find((x) => x !== d)!;
    const cross = firstPinchMatrices(rec, evaluate(rec, new PinchTracker({ model: train('shared', data[other]!) })).frames);
    matrices(`${d} from ${other}`, cross);
    const [fa, fb] = halves(rec);
    const cut = fa.at(-1)!.t;
    const ma = train('shared', data[d]!.filter((s) => s.t <= cut));
    const mb = train('shared', data[d]!.filter((s) => s.t > cut));
    const ha = firstPinchMatrices(rec, evaluate(rec, new PinchTracker({ model: mb }), fa).frames);
    const hb = firstPinchMatrices(rec, evaluate(rec, new PinchTracker({ model: ma }), fb).frames);
    const half: Record<string, Matrix> = {};
    for (const o of ['palm', 'side', 'back']) half[o] = addMatrix(addMatrix(emptyMatrix(), ha[o] ?? emptyMatrix()), hb[o] ?? emptyMatrix());
    matrices(`${d} other half`, half);
    for (const [k, ms] of [['shipped', shipped], ['cross', cross], ['half', half]] as const)
      for (const o of ['palm', 'back']) addMatrix(total[k], ms[o] ?? emptyMatrix());
  }
  log('\n## Palm and back together, both devices');
  log(matrixText('shipped (in-sample)', total.shipped));
  log(matrixText('other device', total.cross));
  log(matrixText('other half', total.half));

  log('\n# 2. Smoothing lag at contact (pinch steps, the hand doing the step)');
  for (const d of DEVICES) {
    const rec = recs[d]!;
    const lagMs: number[] = [];
    const settleRaw: number[] = [];
    const settleSmooth: number[] = [];
    const raw = gapsPerStep(rec, false);
    const smooth = gapsPerStep(rec, true);
    for (const [step, r] of raw) {
      const s = smooth.get(step);
      if (!s) continue;
      const cr = contactOf(r);
      const cs = contactOf(s);
      if (cr && cs) lagMs.push(cs.t - cr.t);
      if (cr) settleRaw.push(settleOf(r, cr.t));
      if (cr && cs) settleSmooth.push(settleOf(s, cr.t));
    }
    log(`${d}: contact seen later in smoothed landmarks by median ${f0(median(lagMs))} ms (max ${f0(Math.max(...lagMs))}); ` +
      `gap settles (within 0.05 hand sizes of its hold value) ${f0(median(settleRaw))} ms after raw contact in raw landmarks, ${f0(median(settleSmooth))} ms in smoothed`);
  }

  log('\n# 3. Landmark quality (raw landmarks, the hand doing the step)');
  for (const d of DEVICES) quality(d, recs[d]!);

  log('\n# 4. Fast moves: hand lost (a tracked hand disappears or gets a new id) per step');
  for (const d of DEVICES) fastMoves(d, recs[d]!);

  writeFileSync('scripts/audit-pinch.last.txt', out.join('\n') + '\n');
});

/** Per pinch step: the active hand's gap to the step finger over time, raw or smoothed. */
function gapsPerStep(rec: LandmarkRecording, smooth: boolean): Map<number, { t: number; g: number }[]> {
  const hp = new HandPersistence({ imageSize: () => rec.source, smooth });
  const aspect = rec.source.width / rec.source.height;
  const poses = new Map<number, HandPoseTracker>();
  const res = new Map<number, { t: number; g: number }[]>();
  for (const f of rec.frames) {
    const hands = hp.update(f.hands, f.t);
    const act = activeHand(hands);
    for (const h of hands) {
      if (h.status !== 'tracked') continue;
      let p = poses.get(h.id);
      if (!p) poses.set(h.id, (p = new HandPoseTracker()));
      const pose = p.update(h.hand, aspect);
      const l = f.label;
      if (h !== act || !l || l.kind !== 'pinch' || !l.finger || !(pose.size > 0)) continue;
      const list = res.get(l.step) ?? [];
      list.push({ t: f.t, g: gap(h.hand, l.finger, pose, aspect) });
      res.set(l.step, list);
    }
  }
  return res;
}

function contactOf(list: { t: number; g: number }[]): { t: number; g: number } | undefined {
  if (list.length < 3) return undefined;
  const min = Math.min(...list.map((x) => x.g));
  return list.find((x) => x.g <= min + 0.25 * (list[0]!.g - min));
}

/** Time after `from` until the gap stays within 0.05 hand sizes of its median hold value. */
function settleOf(list: { t: number; g: number }[], from: number): number {
  const after = list.filter((x) => x.t >= from);
  const hold = median(after.slice(Math.floor(after.length / 2)).map((x) => x.g));
  const firstIn = after.findIndex((_x, i) => after.slice(i).every((y) => Math.abs(y.g - hold) <= 0.05));
  return firstIn >= 0 ? after[firstIn]!.t - from : NaN;
}

/** Jitter per finger, fingertip collapses and order swaps, per orientation. */
function quality(d: string, rec: LandmarkRecording): void {
  const aspect = rec.source.width / rec.source.height;
  const bounds = stepBounds(rec);
  const hp = new HandPersistence({ imageSize: () => rec.source, smooth: false, reject: false });
  const poses = new Map<number, HandPoseTracker>();
  // Series of raw fingertip positions (hand sizes) per still segment, per orientation.
  const series = new Map<string, { t: number; tips: { x: number; y: number }[]; S: number; hand: HandFrame; labelSign: number; facing: number }[]>();
  for (const f of rec.frames) {
    const hands = hp.update(f.hands, f.t);
    const act = activeHand(hands);
    const l = f.label;
    if (!act || act.status !== 'tracked' || !l || !l.orientation || l.far) continue;
    let p = poses.get(act.id);
    if (!p) poses.set(act.id, (p = new HandPoseTracker()));
    const pose = p.update(act.hand, aspect);
    const b = bounds.get(l.step);
    if (!b || !(pose.size > 0) || f.t < b.startMs + 500 || f.t > b.endMs - 200) continue;
    if (l.kind !== 'open' && l.kind !== 'pinch') continue;
    const key = `${l.orientation}|${l.kind}|${l.step}`;
    const S = pose.scale * pose.size;
    const tips = [4, 8, 12, 16, 20].map((i) => ({ x: (act.hand.landmarks[i]!.x * aspect) / S, y: act.hand.landmarks[i]!.y / S }));
    const list = series.get(key) ?? [];
    list.push({ t: f.t, tips, S, hand: act.hand, labelSign: pose.labelSign, facing: pose.facing });
    series.set(key, list);
  }
  const names = ['thumb', 'index', 'middle', 'ring', 'pinky'];
  for (const o of ['palm', 'side', 'back']) {
    const jit = names.map(() => [] as number[]);
    let frames = 0;
    let collapsed = 0;
    let swapped = 0;
    let openFrames = 0;
    for (const [key, list] of series) {
      if (!key.startsWith(`${o}|`)) continue;
      // Jitter: distance of each point from the mean of its neighbours (one frame either side), hand sizes, x100.
      for (let i = 1; i < list.length - 1; i++) {
        frames++;
        for (let k = 0; k < 5; k++) {
          const a = list[i - 1]!.tips[k]!;
          const b = list[i]!.tips[k]!;
          const c = list[i + 1]!.tips[k]!;
          jit[k]!.push(100 * Math.hypot(b.x - (a.x + c.x) / 2, b.y - (a.y + c.y) / 2));
        }
      }
      if (!key.includes('|open|')) continue;
      for (const s of list) {
        openFrames++;
        // Open hand: two non-thumb fingertips within 0.15 hand sizes of each other in the image = collapsed.
        let c = false;
        for (let a = 1; a < 5; a++) for (let b = a + 1; b < 5; b++) if (Math.hypot(s.tips[a]!.x - s.tips[b]!.x, s.tips[a]!.y - s.tips[b]!.y) < 0.15) c = true;
        if (c) collapsed++;
        // Order across the hand (hand frame x: index knuckle → pinky knuckle): fingertips should keep that order.
        const fr = handFrame(s.hand, s.labelSign);
        const xs = FINGERS.map((f) => toLocal(s.hand.worldLandmarks[TIPS[f]]!, fr, 1)[0]);
        if (!(xs[0]! < xs[1]! && xs[1]! < xs[2]! && xs[2]! < xs[3]!)) swapped++;
      }
    }
    if (!frames) continue;
    log(`${d} ${o.padEnd(4)}: jitter (median, % of hand size) ${names.map((n, k) => `${n} ${f2(median(jit[k]!))}`).join(', ')}; ` +
      `open hand: fingertips collapsed ${f0((100 * collapsed) / Math.max(1, openFrames))}%, out of order ${f0((100 * swapped) / Math.max(1, openFrames))}% of ${openFrames} frames`);
  }
}

/**
 * Per fast step: hands lost (an id disappears: a new hand when found again,
 * which drops its pinch and point state), frames rejected as bad, and the
 * persistence counters for hands lost while moving fast (lostFast: not found
 * again within the window; recoveredFast: found again, same id).
 */
function fastMoves(d: string, rec: LandmarkRecording): void {
  const hp = new HandPersistence({ imageSize: () => rec.source });
  const per = new Map<string, { steps: Set<number>; lost: number; rejected: number; lostFast: number; recoveredFast: number }>();
  let prev = new Set<number>();
  let before = { rejected: 0, lostFast: 0, recoveredFast: 0 };
  for (const f of rec.frames) {
    const now = new Set(hp.update(f.hands, f.t).map((h) => h.id));
    const l = f.label;
    const kind = l ? `${l.kind}${l.orientation ? ` ${l.orientation}` : ''}` : '';
    if (l && ['swipe', 'point-flick', 'move'].includes(l.kind)) {
      const e = per.get(kind) ?? { steps: new Set(), lost: 0, rejected: 0, lostFast: 0, recoveredFast: 0 };
      e.steps.add(l.step);
      for (const id of prev) if (!now.has(id)) e.lost++;
      e.rejected += hp.rejectedFrames - before.rejected;
      e.lostFast += hp.lostFast - before.lostFast;
      e.recoveredFast += hp.recoveredFast - before.recoveredFast;
      per.set(kind, e);
    }
    before = { rejected: hp.rejectedFrames, lostFast: hp.lostFast, recoveredFast: hp.recoveredFast };
    prev = now;
  }
  for (const [k, e] of per)
    log(`${d} ${k.padEnd(16)}: ${(e.lost / e.steps.size).toFixed(1)} hands lost per step (${e.lost} in ${e.steps.size} steps), ${e.rejected} frames rejected as bad, ` +
      `lost while fast ${e.recoveredFast + e.lostFast} (found again ${e.recoveredFast}, not found ${e.lostFast})`);
}
