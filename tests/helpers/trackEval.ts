/**
 * Tracking evaluation: runs a recording through the app's tracking and reports what the player would see.
 *
 * - Hands that older versions found in zoomed-in crops (`source`) are left out: Taut no longer looks there.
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
import { evaluate, stepBounds, trackedHands } from './pinchEval';

interface TrackResult {
  /** Phantom hands shown (distinct ids). */
  phantoms: number;
  /** Visible-step time with a real hand shown as tracked. */
  trackedShare: number;
  /** Per angle (Angles test): share of its frames tracked (0..1), and how many frames. */
  perAngle: Record<string, { tracked: number; frames: number }>;
  /** New real-hand ids beyond the first, per one-hand step run (each is a dropped hand: its pinch starts over). */
  idChanges: number;
}

const VISIBLE = new Set(['angle', 'open', 'pinch', 'release', 'turn', 'move']);
const SETTLE_MS = 600;

const cache = new WeakMap<LandmarkRecording, LandmarkFrame[]>();

/** The recording's frames without the crop-found hands (one array per recording, so tracking results are cached). */
function framesOf(rec: LandmarkRecording): LandmarkFrame[] {
  let hit = cache.get(rec);
  if (!hit) cache.set(rec, (hit = rec.frames.map((f) => ({ ...f, hands: f.hands.filter((h) => !h.source) }))));
  return hit;
}

export function evaluateTracking(rec: LandmarkRecording): TrackResult {
  const frames = framesOf(rec);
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
  let visibleMs = 0;
  let trackedMs = 0;
  const perAngle: TrackResult['perAngle'] = {};
  const runIds = new Map<string, Set<number>>();
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i]!;
    const dt = Math.min(200, (frames[i + 1]?.t ?? f.t) - f.t);
    const hs = shown[i]!;
    const phantoms = hs.filter(isPhantom);
    for (const h of phantoms) phantomIds.add(h.id);
    const l = f.label;
    const b = l ? bounds.get(l.step) : undefined;
    const visible = !!l && !!b && VISIBLE.has(l.kind) && l.hand !== 'both' && f.t - b.startMs >= SETTLE_MS && !l.far;
    if (!visible) continue;
    const real = hs.filter((h) => !isPhantom(h));
    const tracked = real.some((h) => h.status === 'tracked');
    visibleMs += dt;
    if (tracked) trackedMs += dt;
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
  }
  let idChanges = 0;
  for (const s of runIds.values()) idChanges += s.size - 1;
  for (const a of Object.values(perAngle)) a.tracked = a.tracked / Math.max(1, a.frames);
  return {
    phantoms: phantomIds.size,
    trackedShare: trackedMs / Math.max(1, visibleMs),
    perAngle,
    idChanges,
  };
}

function size(h: HandFrame): number {
  const xs = h.landmarks.map((p) => p.x);
  const ys = h.landmarks.map((p) => p.y);
  return Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
}

/** Pinch results per orientation (time-weighted recall and wrong-finger share; Pinch test recordings). */
export function pinchResults(rec: LandmarkRecording): Record<string, { recall: number; wrong: number; missed: number; steps: number }> {
  const r = evaluate(rec, new PinchTracker(), framesOf(rec));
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
