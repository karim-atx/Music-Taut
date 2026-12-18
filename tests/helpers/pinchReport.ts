/** Shared by scripts/eval-pinch.script.ts and the regression tests: loading, detectors, report tables. */
import { readFileSync } from 'node:fs';
import { parseRecording, type LandmarkRecording } from '../../src/dev/recordingFormat';
import { GESTURES } from '../../src/gestures/config';
import { PinchTracker } from '../../src/gestures/pinch';
import { HandPersistence } from '../../src/tracking/coasting';
import { handSize } from '../../src/tracking/zoom';
import { LegacyPinchTracker } from './legacyPinch';
import { evaluate, median, summarise, type Detector, type EvalResult } from './pinchEval';

const cache = new Map<string, LandmarkRecording>();

/**
 * A pinch-test recording, cleaned of the zoom bug it was recorded with (fixed
 * since): hands found in the zoomed-in crop are dropped (a phantom hand), and
 * frames where the zoom skipped the full-frame tracker are dropped (no hand,
 * while the frames just before and after have one, within 150 ms). Those
 * frames carried no detection, so dropping them is the same as a slower frame.
 */
export function loadPinchTest(device: 'laptop' | 'phone' | 'laptop-2' | 'phone-2'): LandmarkRecording {
  const hit = cache.get(device);
  if (hit) return hit;
  const raw = parseRecording(JSON.parse(readFileSync(`tests/fixtures/pinch-test/${device}.json`, 'utf8')));
  const full = raw.frames.map((f) => ({ ...f, hands: f.hands.filter((h) => h.source !== 'zoom') }));
  const frames = full.filter((f, i) => {
    if (f.hands.length) return true;
    const a = full[i - 1];
    const b = full[i + 1];
    return !(a && b && a.hands.length && b.hands.length && b.t - a.t <= 150);
  });
  const rec = { ...raw, frames };
  cache.set(device, rec);
  return rec;
}

/** How many frames the cleaning removed, and how many crop hands it dropped. */
export function cleaningStats(device: 'laptop' | 'phone') {
  const raw = parseRecording(JSON.parse(readFileSync(`tests/fixtures/pinch-test/${device}.json`, 'utf8')));
  const clean = loadPinchTest(device);
  return { frames: raw.frames.length - clean.frames.length, zoomHands: raw.frames.reduce((n, f) => n + f.hands.filter((h) => h.source === 'zoom').length, 0) };
}

export const DETECTORS: Record<string, () => Detector> = {
  old: () => new LegacyPinchTracker() as unknown as Detector,
  score: () => new PinchTracker({ cfg: { ...GESTURES.pinch, detector: 'score' } }),
  model: () => new PinchTracker(),
};

const FINGERS = ['index', 'middle', 'ring', 'pinky'];
const ORIENTS = ['palm', 'side', 'back', 'far'];
const f0 = (v: number) => (Number.isFinite(v) ? v.toFixed(0) : '–');

export function report(device: string, name: string, rec: LandmarkRecording, d: Detector): string {
  return table(`${device} · ${name}`, evaluate(rec, d));
}

/** Splits a recording's frames in two halves by time (for held-out tests within one device). */
export function halves(rec: LandmarkRecording): [LandmarkRecording['frames'], LandmarkRecording['frames']] {
  const mid = (rec.frames[0]!.t + rec.frames.at(-1)!.t) / 2;
  // Cut between steps, so no step is split.
  const step = rec.pinchTest?.steps.find((s) => s.endMs >= mid);
  const cut = step ? step.endMs : mid;
  return [rec.frames.filter((f) => f.t < cut), rec.frames.filter((f) => f.t >= cut)];
}

export function table(title: string, r: EvalResult): string {
  const s = summarise(r);
  const lines = [`--- ${title}: recall% / wrong% / delay ms (missed of steps)`];
  for (const o of ORIENTS) {
    const row = FINGERS.map((f) => {
      const c = s.cells[`${f}|${o}`];
      return c ? `${f.padEnd(6)} ${f0(c.recall).padStart(3)}/${f0(c.wrong).padStart(2)}/${f0(c.delay).padStart(4)} (${c.missed}/${c.steps})` : '';
    }).filter(Boolean);
    if (row.length) lines.push(`  ${o.padEnd(5)} ${row.join('  ')}`);
  }
  lines.push(`  false pinches/min: ${Object.entries(s.falses).map(([k, v]) => `${k} ${v.perMin.toFixed(1)} (${v.onsets})`).join(', ')}; all ${s.falsePerMin.toFixed(2)}`);
  lines.push(`  pointing: ${f0(s.pointing)}% of point time`);
  return lines.join('\n');
}

/** Tracking only (no detector): frame rate, detect time, swipes, far, back of hand. */
export function trackingReport(rec: LandmarkRecording): string {
  const fr = rec.frames;
  const dur = (fr.at(-1)!.t - fr[0]!.t) / 1000;
  const det = fr.map((f) => f.detectionMs).filter((x): x is number => x !== undefined);
  const aspect = rec.source.width / rec.source.height;
  const hp = new HandPersistence({ imageSize: () => rec.source });
  const by = (pred: (l: NonNullable<(typeof fr)[number]['label']>) => boolean) => {
    let frames = 0, withHand = 0, coasting = 0, lost = 0, idChanges = 0;
    const sizes: number[] = [];
    let zoom = 0;
    let prevIds = new Set<number>();
    for (const f of fr) {
      const hands = hp.update(f.hands, f.t);
      if (!f.label || !pred(f.label)) { prevIds = new Set(hands.map((h) => h.id)); continue; }
      frames++;
      if (f.hands.length) withHand++;
      coasting += hands.filter((h) => h.status === 'coasting').length;
      if (f.hands.some((h) => h.source === 'zoom')) zoom++;
      for (const h of f.hands) sizes.push(handSize(h, aspect));
      const ids = new Set(hands.map((h) => h.id));
      for (const id of prevIds) if (!ids.has(id)) lost++;
      for (const id of ids) if (!prevIds.has(id) && prevIds.size) idChanges++;
      prevIds = ids;
    }
    return { frames, withHand, coasting, lost, idChanges, size: median(sizes), zoom };
  };
  const row = (name: string, x: ReturnType<typeof by>) =>
    `  ${name.padEnd(14)} frames ${x.frames}, with hand ${((100 * x.withHand) / Math.max(1, x.frames)).toFixed(0)}%, coasting ${x.coasting}, tracks lost ${x.lost}, new tracks ${x.idChanges}, hand size ${(100 * x.size).toFixed(1)}%, zoom frames ${x.zoom}`;
  return [
    `  ${dur.toFixed(1)} s, ${fr.length} frames, ${(fr.length / dur).toFixed(1)} fps processed, detect median ${median(det).toFixed(0)} ms, ${rec.source.width}×${rec.source.height}`,
    row('back pinch', by((l) => l.orientation === 'back' && !l.far && ['open', 'pinch', 'release'].includes(l.kind))),
    row('palm pinch', by((l) => l.orientation === 'palm' && !l.far && ['open', 'pinch', 'release'].includes(l.kind))),
    row('move back', by((l) => l.kind === 'move' && l.orientation === 'back')),
    row('swipe', by((l) => l.kind === 'swipe')),
    row('far (all)', by((l) => !!l.far)),
    row('far pinch', by((l) => !!l.far && l.kind === 'pinch')),
  ].join('\n');
}
