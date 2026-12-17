/**
 * Training and validation data for the pinch classifier, from a labelled
 * pinch-test recording (PLAN.md, Pinch detection: recording and retraining).
 *
 * The recording is replayed through the app's tracking (HandPersistence) and
 * the same feature code the app runs (pinchFeatures.ts). Only the hand doing
 * the step (the highest in the frame) is labelled, and only when tracked
 * (not coasting). Labels:
 * - "pinch and hold": the step's finger, from contact (the thumb–finger gap
 *   75% of the way down to its smallest value) to the end, minus `edgeMs`;
 *   before contact the person is still reacting or moving: left out;
 * - "release": no pinch, once the gap has opened half way back up (plus
 *   `edgeMs`); before that the finger may still touch: left out;
 * - "keep pinching and turn" (guided tests): the step's finger, the whole
 *   step minus `edgeMs` at each end (the pinch was made in the step before);
 * - open hand, move around, point, point and flick, swipe: no pinch,
 *   leaving out the first and last `edgeMs` of the step;
 * - get-ready, intro and come-back steps: left out.
 */
import { readFileSync } from 'node:fs';
import type { LandmarkRecording } from '../../src/dev/recordingFormat';
import { GESTURES } from '../../src/gestures/config';
import { checkModel, type PinchModel } from '../../src/gestures/pinchModel';
import type { PinchOptions } from '../../src/gestures/pinch';
import { HandPoseTracker } from '../../src/gestures/handPose';
import { PinchFeatureTracker } from '../../src/gestures/pinchFeatures';
import { pinchInputHand } from '../../src/gestures/pinch';
import { CLASSES, type PinchClass } from '../../src/gestures/pinchModel';
import { gap } from '../../src/gestures/pinchScore';
import { activeHand, stepBounds, trackedHands } from './pinchEval';

export interface Sample {
  x: Float64Array;
  y: number;
  t: number;
  step: number;
  /** Orientation of the step (palm, side, back), or 'far'. */
  where: string;
}

export const DATA = { edgeMs: 200 };

const NONE_KINDS = new Set(['open', 'move', 'point', 'point-flick', 'swipe']);

export function samples(rec: LandmarkRecording): Sample[] {
  const aspect = rec.source.width / rec.source.height;
  const bounds = stepBounds(rec);
  const tracked = trackedHands(rec);
  const poses = new Map<number, HandPoseTracker>();
  const feats = new Map<number, PinchFeatureTracker>();
  // First pass: features and the active hand's gap for the step finger.
  const rows: { x: Float64Array; t: number; step: number; kind: string; finger: string | null; where: string; g: number }[] = [];
  for (const [fi, f] of rec.frames.entries()) {
    const hands = tracked[fi]!;
    const act = activeHand(hands);
    for (const h of hands) {
      let p = poses.get(h.id);
      if (!p) poses.set(h.id, (p = new HandPoseTracker()));
      let ft = feats.get(h.id);
      if (!ft) feats.set(h.id, (ft = new PinchFeatureTracker()));
      if (h.status !== 'tracked') continue;
      const hand = pinchInputHand(h);
      const pose = p.update(hand, aspect);
      if (!(pose.size > 0) || !(pose.scale > 0)) continue;
      const x = ft.update(hand, pose, aspect, f.t);
      const l = f.label;
      if (h !== act || !l) continue;
      const g = l.finger ? gap(hand, l.finger, pose, aspect) : NaN;
      rows.push({ x, t: f.t, step: l.step, kind: l.kind, finger: l.finger, where: l.far ? 'far' : (l.orientation ?? 'none'), g });
    }
    for (const id of [...poses.keys()]) if (!hands.some((h) => h.id === id)) (poses.delete(id), feats.delete(id));
  }
  // Contact (pinch steps) and opening (release steps) times.
  const byStep = new Map<number, typeof rows>();
  for (const r of rows) byStep.set(r.step, [...(byStep.get(r.step) ?? []), r]);
  const contact = new Map<number, number>();
  const opened = new Map<number, number>();
  const minOf = new Map<number, number>();
  for (const [step, list] of byStep) {
    const k = list[0]!.kind;
    if (k !== 'pinch' || list.length < 2) continue;
    const g0 = list[0]!.g;
    const min = Math.min(...list.map((r) => r.g));
    minOf.set(step, min);
    const hit = list.find((r) => r.g <= min + 0.25 * (g0 - min));
    if (hit) contact.set(step, hit.t);
  }
  for (const [step, list] of byStep) {
    if (list[0]!.kind !== 'release') continue;
    const lo = minOf.get(step - 1) ?? Math.min(...list.map((r) => r.g));
    const hi = Math.max(...list.map((r) => r.g));
    const hit = list.find((r) => r.g >= lo + 0.5 * (hi - lo));
    if (hit) opened.set(step, hit.t);
  }
  const out: Sample[] = [];
  for (const r of rows) {
    const b = bounds.get(r.step);
    if (!b) continue;
    let y: PinchClass | null = null;
    if (r.kind === 'pinch' && r.finger) {
      const c = contact.get(r.step);
      if (c !== undefined && r.t >= c && r.t <= b.endMs - DATA.edgeMs) y = r.finger as PinchClass;
    } else if (r.kind === 'turn' && r.finger) {
      if (r.t >= b.startMs + DATA.edgeMs && r.t <= b.endMs - DATA.edgeMs) y = r.finger as PinchClass;
    } else if (r.kind === 'release') {
      const o = opened.get(r.step);
      if (o !== undefined && r.t >= o + DATA.edgeMs) y = 'none';
    } else if (NONE_KINDS.has(r.kind) && r.t >= b.startMs + DATA.edgeMs && r.t <= b.endMs - DATA.edgeMs) y = 'none';
    if (y !== null) out.push({ x: r.x, y: CLASSES.indexOf(y), t: r.t, step: r.step, where: r.where });
  }
  return out;
}

/**
 * Pinch options with a model from a JSON file (for example
 * scripts/pinchModel.pr7.json, the PR #7 model, trained on the 'display'
 * landmarks). `input` picks the landmarks the detector reads; the levels
 * are the current GESTURES.pinch ones unless `levels` is given.
 */
export function loadModelFor(
  path: string,
  input: 'contact' | 'display' = GESTURES.pinch.input,
  levels?: Partial<typeof GESTURES.pinch.model>,
): PinchOptions {
  const model = checkModel(JSON.parse(readFileSync(path, 'utf8')) as PinchModel);
  return { model, cfg: { ...GESTURES.pinch, input, model: { ...GESTURES.pinch.model, ...levels } } };
}
