/**
 * Tracking evaluation for the ablation (recognition audit Round 2): runs a
 * recording through the app's tracking with the settings currently applied
 * (profiles.ts applyProfile) and reports what the player would see.
 *
 * - Crop-found hands (`source` refind / seed / zoom) are kept only if the
 *   matching mechanism is on (`sources`): a recording holds what the live
 *   worker returned, so switching a crop off offline removes its hands.
 *   Confidence thresholds cannot be changed offline.
 * - Phantoms come from phantomJudge.ts. A shown hand (tracked or coasting) is
 *   a phantom if most of its accepted detections were judged phantom.
 * - "Visible" steps are the ones where the asked hand is up: Angles test
 *   angle cards and Pinch test open / pinch / release / turn / move steps,
 *   after the first 600 ms (the hand is still coming up).
 */
import type { LandmarkRecording } from '../../src/dev/recordingFormat';
import { PinchTracker } from '../../src/gestures/pinch';
import type { TrackedHand } from '../../src/tracking/coasting';
import type { HandFrame, LandmarkFrame } from '../../src/tracking/types';
import { judge } from './phantomJudge';
import { evaluate, forgetTracked, stepBounds, trackedHands } from './pinchEval';

export type CropSource = 'refind' | 'seed' | 'zoom';

export interface TrackResult {
  minutes: number;
  /** Phantom hands shown (distinct ids) per minute, and the share of time one is on screen. */
  phantomsPerMin: number;
  phantomSecPerMin: number;
  /** Visible-step time with a real hand shown as tracked / tracked or coasting. */
  trackedShare: number;
  keptShare: number;
  /** Per angle (Angles test): share of its frames tracked (0..1), and how many frames. */
  perAngle: Record<string, { tracked: number; frames: number }>;
  /** New real-hand ids beyond the first, per one-hand step run (each is a dropped hand: its pinch starts over). */
  idChanges: number;
  /** Gaps with no real hand shown during visible steps: count and median / 90th percentile length, ms. */
  gaps: { n: number; medianMs: number; p90Ms: number };
}

const VISIBLE = new Set(['angle', 'open', 'pinch', 'release', 'turn', 'move']);
const SETTLE_MS = 600;

const framesCache = new WeakMap<LandmarkRecording, Map<string, LandmarkFrame[]>>();

/** The recording's frames with only the crop-found hands of `sources` kept (one array per set, so tracking results are cached). */
export function framesWith(rec: LandmarkRecording, sources: ReadonlySet<CropSource>): LandmarkFrame[] {
  const key = [...sources].sort().join(',');
  let m = framesCache.get(rec);
  if (!m) framesCache.set(rec, (m = new Map()));
  let hit = m.get(key);
  if (!hit) {
    hit = rec.frames.map((f) => ({ ...f, hands: f.hands.filter((h) => !h.source || sources.has(h.source)) }));
    m.set(key, hit);
  }
  return hit;
}

/** Drops every cached tracking result of the recording (long ablation runs). */
export function forgetResults(rec: LandmarkRecording): void {
  forgetTracked(rec.frames);
  for (const frames of framesCache.get(rec)?.values() ?? []) forgetTracked(frames);
}

const q = (xs: number[], p: number) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))]!;
};

export function evaluateTracking(rec: LandmarkRecording, sources: ReadonlySet<CropSource>): TrackResult {
  const frames = framesWith(rec, sources);
  const shown = trackedHands(rec, frames);
  const verdicts = judge(rec);
  const bounds = stepBounds(rec);
  // Per track: accepted detections judged phantom / real.
  const votes = new Map<number, { phantom: number; real: number; seen: Set<HandFrame> }>();
  for (const hs of shown)
    for (const h of hs) {
      const v = votes.get(h.id) ?? { phantom: 0, real: 0, seen: new Set() };
      votes.set(h.id, v);
      if (v.seen.has(h.raw)) continue;
      v.seen.add(h.raw);
      if (verdicts.get(h.raw)?.phantom) v.phantom++;
      else v.real++;
    }
  const isPhantom = (h: TrackedHand) => {
    const v = votes.get(h.id)!;
    return v.phantom > v.real;
  };
  const phantomIds = new Set<number>();
  let phantomMs = 0;
  let visibleMs = 0;
  let trackedMs = 0;
  let keptMs = 0;
  const perAngle: TrackResult['perAngle'] = {};
  const runIds = new Map<string, Set<number>>();
  const gaps: number[] = [];
  let gapStart: number | null = null;
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i]!;
    const dt = Math.min(200, (frames[i + 1]?.t ?? f.t) - f.t);
    const hs = shown[i]!;
    const phantoms = hs.filter(isPhantom);
    for (const h of phantoms) phantomIds.add(h.id);
    if (phantoms.length) phantomMs += dt;
    const l = f.label;
    const b = l ? bounds.get(l.step) : undefined;
    const visible = !!l && !!b && VISIBLE.has(l.kind) && l.hand !== 'both' && f.t - b.startMs >= SETTLE_MS && !l.far;
    if (!visible) {
      gapStart = null;
      continue;
    }
    const real = hs.filter((h) => !isPhantom(h));
    const tracked = real.some((h) => h.status === 'tracked');
    visibleMs += dt;
    if (tracked) trackedMs += dt;
    if (real.length) keptMs += dt;
    if (l.kind === 'angle' && l.angle) {
      const a = (perAngle[`${l.angle}${l.finger ? '+pinch' : ''}`] ??= { tracked: 0, frames: 0 });
      a.frames++;
      if (tracked) a.tracked++;
    }
    // One-hand runs: the largest real hand is the asked one.
    const main = [...real].sort((x, y) => size(y.hand) - size(x.hand))[0];
    if (main) {
      const run = `${l.hand}:${l.kind === 'angle' ? (l.finger ?? 'open') : l.step}`;
      const s = runIds.get(run) ?? new Set<number>();
      s.add(main.id);
      runIds.set(run, s);
    }
    if (!real.length) gapStart ??= f.t;
    else if (gapStart !== null) {
      gaps.push(f.t - gapStart);
      gapStart = null;
    }
  }
  const minutes = (rec.frames.at(-1)!.t - rec.frames[0]!.t) / 60000;
  let idChanges = 0;
  for (const s of runIds.values()) idChanges += s.size - 1;
  for (const a of Object.values(perAngle)) a.tracked = a.tracked / Math.max(1, a.frames);
  return {
    minutes,
    phantomsPerMin: phantomIds.size / minutes,
    phantomSecPerMin: phantomMs / 1000 / minutes,
    trackedShare: trackedMs / Math.max(1, visibleMs),
    keptShare: keptMs / Math.max(1, visibleMs),
    perAngle,
    idChanges,
    gaps: { n: gaps.length, medianMs: q(gaps, 0.5), p90Ms: q(gaps, 0.9) },
  };
}

function size(h: HandFrame): number {
  const xs = h.landmarks.map((p) => p.x);
  const ys = h.landmarks.map((p) => p.y);
  return Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
}

/** Pinch results per orientation (time-weighted recall and wrong-finger share; Pinch test recordings). */
export function pinchResults(rec: LandmarkRecording, sources: ReadonlySet<CropSource>): Record<string, { recall: number; wrong: number; missed: number; steps: number }> {
  const r = evaluate(rec, new PinchTracker(), framesWith(rec, sources));
  const out: Record<string, { ms: number; correct: number; wrong: number; missed: number; steps: number }> = {};
  for (const [k, c] of Object.entries(r.cells)) {
    const o = k.split('|')[1]!;
    for (const key of [o, 'all']) {
      const a = (out[key] ??= { ms: 0, correct: 0, wrong: 0, missed: 0, steps: 0 });
      a.ms += c.ms;
      a.correct += c.correctMs;
      a.wrong += c.wrongMs;
      a.missed += c.missed;
      a.steps += c.steps;
    }
  }
  return Object.fromEntries(Object.entries(out).map(([k, a]) => [k, { recall: a.correct / Math.max(1, a.ms), wrong: a.wrong / Math.max(1, a.ms), missed: a.missed, steps: a.steps }]));
}
