/** Shared by scripts/eval-pinch.script.ts and the regression tests: loading, detectors, report tables. */
import { type LandmarkRecording } from '../../src/dev/recordingFormat';
import { HandPersistence } from '../../src/tracking/coasting';
import { handSize } from '../../src/tracking/handBox';
import { median, summarise, type EvalResult } from './pinchEval';
import { loadFixture } from './fixtures';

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
  const raw = loadFixture(`pinch-test/${device}`);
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

const FINGERS = ['index', 'middle', 'ring', 'pinky'];
const ORIENTS = ['palm', 'side', 'back', 'far'];
const f0 = (v: number) => (Number.isFinite(v) ? v.toFixed(0) : '–');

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
    let prevIds = new Set<number>();
    for (const f of fr) {
      const hands = hp.update(f.hands, f.t);
      if (!f.label || !pred(f.label)) { prevIds = new Set(hands.map((h) => h.id)); continue; }
      frames++;
      if (f.hands.length) withHand++;
      coasting += hands.filter((h) => h.status === 'coasting').length;
      for (const h of f.hands) sizes.push(handSize(h, aspect));
      const ids = new Set(hands.map((h) => h.id));
      for (const id of prevIds) if (!ids.has(id)) lost++;
      for (const id of ids) if (!prevIds.has(id) && prevIds.size) idChanges++;
      prevIds = ids;
    }
    return { frames, withHand, coasting, lost, idChanges, size: median(sizes) };
  };
  const row = (name: string, x: ReturnType<typeof by>) =>
    `  ${name.padEnd(14)} frames ${x.frames}, with hand ${((100 * x.withHand) / Math.max(1, x.frames)).toFixed(0)}%, coasting ${x.coasting}, tracks lost ${x.lost}, new tracks ${x.idChanges}, hand size ${(100 * x.size).toFixed(1)}%`;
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
