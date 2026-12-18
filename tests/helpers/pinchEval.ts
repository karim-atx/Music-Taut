/**
 * Measures a pinch detector on a labelled pinch-test recording
 * (tests/fixtures/pinch-test/*.json, made with the dev Pinch test).
 *
 * The recording is replayed through the app's own tracking (HandPersistence:
 * matching, bad-frame rejection, smoothing, coasting), then the detector.
 * Every number is measured against the step labels:
 * - recall: share of "pinch and hold" time where some hand holds the
 *   asked-for finger. The hold starts at contact plus `holdAfterMs` (the
 *   stability time): people touched 0.6–1.5 s after the card appeared, so
 *   counting from the card would count their reaction time as misses;
 * - wrong finger: share of that time where a hand holds another finger and
 *   none holds the right one;
 * - false pinches per minute: new pinches (onsets) during open-hand, move,
 *   point, point-and-flick and swipe steps (edges trimmed by `edgeMs`);
 * - delay: from contact to the pinch being detected, ms. Contact is when the
 *   active hand's thumb–finger gap gets 75% of the way down to its smallest
 *   value in the step. The active hand is the highest one in the frame (the
 *   other hand rests low, sometimes in view);
 * - pointing: share of point and point-and-flick time read as pointing.
 * Time-weighted: each frame counts for the time until the next frame
 * (capped at 200 ms).
 */
import type { LandmarkRecording } from '../../src/dev/recordingFormat';
import type { Finger } from '../../src/model/instruments';
import { HandPersistence, type HandStatus, type TrackedHand } from '../../src/tracking/coasting';
import { HandPoseTracker } from '../../src/gestures/handPose';
import { gap } from '../../src/gestures/pinchScore';
import type { FrameLabel, HandFrame, LandmarkFrame } from '../../src/tracking/types';
import { TRACKING } from '../../src/tracking/config';

export interface DetectorState {
  finger: Finger | null;
  serial: number;
  pointing?: boolean;
}
export interface Detector {
  update(hands: readonly { id: number; hand: HandFrame; contact?: HandFrame; status: HandStatus }[], t: number, aspect: number): Map<number, DetectorState>;
}

export interface Cell {
  /** Evaluated pinch-and-hold time, ms. */
  ms: number;
  correctMs: number;
  wrongMs: number;
  /** Delay per pinch step that was detected, ms. */
  delays: number[];
  /** Pinch steps never detected. */
  missed: number;
  steps: number;
}

export interface EvalResult {
  /** Key: `${finger}|${orientation}` (orientation: palm, side, back, far). */
  cells: Record<string, Cell>;
  /** Key: step kind (open, move, point, point-flick, swipe). */
  falses: Record<string, { ms: number; onsets: number }>;
  pointing: { ms: number; pointingMs: number };
  /** Per frame, after the detector (for further analysis). */
  frames: { t: number; label: FrameLabel | undefined; hands: TrackedHand[]; states: Map<number, DetectorState> }[];
}

export const EVAL = { settleMs: 500, holdAfterMs: 150, edgeMs: 300, maxFrameMs: 200 };

/** The hand doing the step: the highest in the frame (smallest wrist y). */
export function activeHand<T extends { hand: HandFrame }>(hands: readonly T[]): T | undefined {
  let best: T | undefined;
  for (const h of hands) if (!best || h.hand.landmarks[0]!.y < best.hand.landmarks[0]!.y) best = h;
  return best;
}

const FALSE_KINDS = ['open', 'move', 'point', 'point-flick', 'swipe'] as const;

export function stepBounds(rec: LandmarkRecording): Map<number, { startMs: number; endMs: number }> {
  return new Map((rec.pinchTest?.steps ?? []).map((s) => [s.step, { startMs: s.startMs, endMs: s.endMs }]));
}

const tracked = new WeakMap<readonly LandmarkFrame[], Map<string, TrackedHand[][]>>();
/** Drops the cached tracking results of these frames (long ablation runs). */
export function forgetTracked(frames: readonly LandmarkFrame[]): void {
  tracked.delete(frames);
}
/**
 * The recording's frames through the app's tracking (HandPersistence). The
 * same frames and tracking settings always give the same hands, so they are
 * kept (training and tuning replay the same recordings many times).
 */
export function trackedHands(rec: LandmarkRecording, frames: readonly LandmarkFrame[] = rec.frames): TrackedHand[][] {
  const key = JSON.stringify([TRACKING, rec.source]);
  let byKey = tracked.get(frames);
  if (!byKey) tracked.set(frames, (byKey = new Map()));
  let hit = byKey.get(key);
  if (!hit) {
    const hp = new HandPersistence({ imageSize: () => rec.source });
    hit = frames.map((f) => hp.update(f.hands, f.t, f.poses ?? null));
    byKey.set(key, hit);
  }
  return hit;
}

/** Runs the recording through tracking and the detector. */
export function replay(rec: LandmarkRecording, detector: Detector, frames: readonly LandmarkFrame[] = rec.frames): EvalResult['frames'] {
  const aspect = rec.source.width / rec.source.height;
  const all = trackedHands(rec, frames);
  return frames.map((f, i) => {
    const hands = all[i]!;
    const states = detector.update(
      hands.map((h) => ({ id: h.id, hand: h.hand, contact: h.contact, status: h.status })),
      f.t,
      aspect,
    );
    return { t: f.t, label: f.label, hands, states };
  });
}

/** Contact time in a pinch step: when the target finger's gap first gets 75% of the way down to its smallest value. */
export function contactTimesOf(rec: LandmarkRecording, out: EvalResult['frames']): Map<number, number> {
  const aspect = rec.source.width / rec.source.height;
  const poses = new Map<number, HandPoseTracker>();
  const perStep = new Map<number, { t: number; g: number }[]>();
  for (const f of out) {
    const active = activeHand(f.hands);
    for (const h of f.hands) {
      let p = poses.get(h.id);
      if (!p) poses.set(h.id, (p = new HandPoseTracker()));
      const pose = p.update(h.hand, aspect);
      const l = f.label;
      if (h !== active || !l || l.kind !== 'pinch' || !l.finger || !(pose.size > 0) || !(pose.scale > 0)) continue;
      const list = perStep.get(l.step) ?? [];
      list.push({ t: f.t, g: gap(h.hand, l.finger, pose, aspect) });
      perStep.set(l.step, list);
    }
  }
  const out2 = new Map<number, number>();
  for (const [step, list] of perStep) {
    if (list.length < 2) continue;
    const start = list[0]!.g;
    const min = Math.min(...list.map((x) => x.g));
    const level = min + 0.25 * (start - min);
    const hit = list.find((x) => x.g <= level);
    if (hit) out2.set(step, hit.t);
  }
  return out2;
}

export function evaluate(rec: LandmarkRecording, detector: Detector, frames: readonly LandmarkFrame[] = rec.frames): EvalResult {
  const bounds = stepBounds(rec);
  const out = replay(rec, detector, frames);
  const contact = contactTimesOf(rec, out);
  const res: EvalResult = { cells: {}, falses: {}, pointing: { ms: 0, pointingMs: 0 }, frames: out };
  for (const k of FALSE_KINDS) res.falses[k] = { ms: 0, onsets: 0 };
  const lastSerial = new Map<number, number>();
  const detectedAt = new Map<number, number>();
  for (let i = 0; i < out.length; i++) {
    const f = out[i]!;
    const dt = Math.min(EVAL.maxFrameMs, (out[i + 1]?.t ?? f.t) - f.t);
    const held = [...f.states.values()].map((s) => s.finger).filter((x): x is Finger => x !== null);
    let onsets = 0;
    for (const [id, s] of f.states) {
      const before = lastSerial.get(id);
      if (before !== undefined && s.serial > before) onsets++;
      lastSerial.set(id, s.serial);
    }
    const l = f.label;
    if (!l) continue;
    const b = bounds.get(l.step);
    if (!b) continue;
    const intoStep = f.t - b.startMs;
    const toEnd = b.endMs - f.t;
    if (l.kind === 'pinch' && l.finger && l.orientation) {
      const key = `${l.finger}|${l.far ? 'far' : l.orientation}`;
      const c = (res.cells[key] ??= { ms: 0, correctMs: 0, wrongMs: 0, delays: [], missed: 0, steps: 0 });
      if (held.includes(l.finger) && !detectedAt.has(l.step)) detectedAt.set(l.step, f.t);
      const from = contact.has(l.step) ? contact.get(l.step)! + EVAL.holdAfterMs : b.startMs + EVAL.settleMs;
      if (f.t >= from) {
        c.ms += dt;
        if (held.includes(l.finger)) c.correctMs += dt;
        else if (held.length) c.wrongMs += dt;
      }
    }
    if ((FALSE_KINDS as readonly string[]).includes(l.kind) && intoStep >= EVAL.edgeMs && toEnd >= EVAL.edgeMs) {
      const fk = res.falses[l.kind]!;
      fk.ms += dt;
      fk.onsets += onsets;
    }
    if ((l.kind === 'point' || l.kind === 'point-flick') && intoStep >= EVAL.settleMs) {
      res.pointing.ms += dt;
      if ([...f.states.values()].some((s) => s.pointing)) res.pointing.pointingMs += dt;
    }
  }
  // Delays: per pinch step, contact to detection.
  const first = frames[0]?.t ?? 0;
  const last = frames.at(-1)?.t ?? 0;
  for (const s of rec.pinchTest?.steps ?? []) {
    if (s.kind !== 'pinch' || !s.finger || !s.orientation || s.startMs < first || s.endMs > last) continue;
    const c = res.cells[`${s.finger}|${s.far ? 'far' : s.orientation}`];
    if (!c) continue;
    c.steps++;
    const det = detectedAt.get(s.step);
    const on = contact.get(s.step);
    if (det === undefined) c.missed++;
    else if (on !== undefined) c.delays.push(det - on);
  }
  return res;
}

export const pct = (a: number, b: number) => (b > 0 ? (100 * a) / b : NaN);
export const median = (a: readonly number[]) => {
  if (!a.length) return NaN;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.floor((s.length - 1) / 2)]!;
};

/** Summary numbers of one evaluation. */
export function summarise(r: EvalResult) {
  const cells = Object.fromEntries(
    Object.entries(r.cells).map(([k, c]) => [k, { recall: pct(c.correctMs, c.ms), wrong: pct(c.wrongMs, c.ms), delay: median(c.delays), missed: c.missed, steps: c.steps }]),
  );
  const falses = Object.fromEntries(Object.entries(r.falses).map(([k, v]) => [k, { perMin: v.ms > 0 ? (v.onsets * 60000) / v.ms : NaN, onsets: v.onsets, ms: v.ms }]));
  const allFalse = Object.values(r.falses).reduce((s, v) => ({ ms: s.ms + v.ms, onsets: s.onsets + v.onsets }), { ms: 0, onsets: 0 });
  return { cells, falses, falsePerMin: (allFalse.onsets * 60000) / allFalse.ms, pointing: pct(r.pointing.pointingMs, r.pointing.ms) };
}

/** Adds two evaluations (for example the two held-out halves of a recording). */
export function mergeEval(a: EvalResult, b: EvalResult): EvalResult {
  const cells: Record<string, Cell> = {};
  for (const r of [a, b])
    for (const [k, c] of Object.entries(r.cells)) {
      const m = (cells[k] ??= { ms: 0, correctMs: 0, wrongMs: 0, delays: [], missed: 0, steps: 0 });
      m.ms += c.ms;
      m.correctMs += c.correctMs;
      m.wrongMs += c.wrongMs;
      m.delays.push(...c.delays);
      m.missed += c.missed;
      m.steps += c.steps;
    }
  const falses: EvalResult['falses'] = {};
  for (const r of [a, b])
    for (const [k, v] of Object.entries(r.falses)) {
      const m = (falses[k] ??= { ms: 0, onsets: 0 });
      m.ms += v.ms;
      m.onsets += v.onsets;
    }
  return {
    cells,
    falses,
    pointing: { ms: a.pointing.ms + b.pointing.ms, pointingMs: a.pointing.pointingMs + b.pointing.pointingMs },
    frames: [...a.frames, ...b.frames],
  };
}
