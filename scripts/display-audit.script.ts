/**
 * What the drawn skeleton looks like (Round 2b): the app's drawing simulated
 * at 60 Hz between detections, per tracking configuration, on the Angles test
 * and Pinch test 2 recordings (metrics: see displayAudit).
 *   npm run audit:display   (DISPLAY_EXTRA="minCutoff,beta;..." adds baseline rows with other filters)
 */
import { writeFileSync } from 'node:fs';
import { it } from 'vitest';
import type { LandmarkRecording } from '../src/dev/recordingFormat';
import { HandPersistence } from '../src/tracking/coasting';
import { RenderPredictor } from '../src/tracking/renderPredict';
import { imageSize } from '../src/tracking/refind';
import { DEFAULT_PROFILE, PROFILES, applyProfile, withMechanism, type Profile } from '../src/tracking/profiles';
import { loadFixture } from '../tests/helpers/fixtures';

const PTS = [0, 4, 8, 12, 16, 20];
/** Bones whose length should not change while a hand is held still. */
const BONES: [number, number][] = [[0, 5], [5, 8], [0, 9], [9, 12], [0, 17], [17, 20], [5, 17], [1, 4]];
type Row = { still: number; wobble: number; lag: number; blinks: number };

/**
 * - still: drawn fingertip and wrist travel while the hand is held still, hand sizes per second ×1000 (noise, drift,
 *   and the overshoot-and-correct of prediction all show as motion);
 * - wobble: how much the drawn bone lengths change while still (standard deviation over the step, in hand sizes
 *   ×1000; extrapolating each joint on its own stretches and shrinks the fingers);
 * - lag: moving steps, drawn fingertips vs the raw landmarks of the next detection just before it arrives (hand sizes);
 * - blinks: a drawn hand disappearing while the recording still has as many hands, per minute.
 */
export function displayAudit(rec: LandmarkRecording, p: Profile): Row {
  applyProfile(p);
  const aspect = rec.source.width / rec.source.height;
  const hp = new HandPersistence({ imageSize: () => rec.source });
  const pred = new RenderPredictor();
  let stillPath = 0;
  let stillMs = 0;
  const lag: number[] = [];
  let blinks = 0;
  const prev = new Map<number, { x: number; y: number }[]>();
  const bones = new Map<string, number[][]>();
  let shownBefore = new Set<number>();
  const steps = new Map((rec.pinchTest?.steps ?? []).map((s) => [s.step, s]));
  for (let i = 0; i < rec.frames.length; i++) {
    const f = rec.frames[i]!;
    const kind = f.label?.kind;
    if (kind === 'move' || kind === 'swipe' || kind === 'point-flick' || kind === 'turn') {
      for (const raw of f.hands) {
        const hs = imageSize(raw, aspect);
        let best = Infinity;
        for (const h of hp.view(f.t).filter((x) => x.status === 'tracked')) {
          const d = p.predict ? pred.draw(h.id, h.hand, f.t) : h.hand;
          best = Math.min(best, PTS.reduce((s, k) => s + Math.hypot((d.landmarks[k]!.x - raw.landmarks[k]!.x) * aspect, d.landmarks[k]!.y - raw.landmarks[k]!.y), 0) / PTS.length / hs);
        }
        if (Number.isFinite(best) && best < 2) lag.push(best);
      }
    }
    const tracked = hp.update(f.hands, f.t, f.poses ?? null);
    for (const h of tracked) if (h.status === 'tracked') pred.observe(h.id, h.hand, f.t);
    pred.keep(tracked.map((h) => h.id));
    const ids = new Set(tracked.map((h) => h.id));
    if (f.hands.length >= shownBefore.size) for (const id of shownBefore) if (!ids.has(id)) blinks++;
    shownBefore = ids;
    const next = rec.frames[i + 1]?.t ?? f.t + 70;
    const step = f.label ? steps.get(f.label.step) : undefined;
    const isStill = next - f.t <= 250 && (kind === 'open' || (kind === 'angle' && step !== undefined && f.t - step.startMs > 600));
    if (!isStill) {
      prev.clear();
      continue;
    }
    for (let t = f.t; t < next; t += 1000 / 60) {
      for (const h of hp.view(t)) {
        if (h.status !== 'tracked') continue;
        const d = p.predict ? pred.draw(h.id, h.hand, t) : h.hand;
        const hs = imageSize(h.hand, aspect);
        if (!(hs > 0)) continue;
        const pts = PTS.map((k) => ({ x: (d.landmarks[k]!.x * aspect) / hs, y: d.landmarks[k]!.y / hs }));
        const b = prev.get(h.id);
        if (b) {
          stillPath += pts.reduce((s, q, k) => s + Math.hypot(q.x - b[k]!.x, q.y - b[k]!.y), 0) / pts.length;
          stillMs += 1000 / 60;
        }
        prev.set(h.id, pts);
        const key = `${h.id}|${f.label!.step}`;
        const L = BONES.map(([a, c]) => Math.hypot((d.landmarks[a]!.x - d.landmarks[c]!.x) * aspect, d.landmarks[a]!.y - d.landmarks[c]!.y) / hs);
        (bones.get(key) ?? bones.set(key, []).get(key)!).push(L);
      }
    }
  }
  const minutes = (rec.frames.at(-1)!.t - rec.frames[0]!.t) / 60000;
  const sds: number[] = [];
  for (const series of bones.values()) {
    if (series.length < 10) continue;
    for (let b = 0; b < BONES.length; b++) {
      const xs = series.map((L) => L[b]!);
      const m = xs.reduce((s, x) => s + x, 0) / xs.length;
      sds.push(Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / xs.length));
    }
  }
  return {
    still: (stillPath / Math.max(1, stillMs)) * 1e6,
    wobble: (sds.reduce((s, x) => s + x, 0) / Math.max(1, sds.length)) * 1000,
    lag: lag.reduce((s, x) => s + x, 0) / Math.max(1, lag.length),
    blinks: blinks / minutes,
  };
}

it('display audit', () => {
  const B = PROFILES.baseline;
  const T = PROFILES.tuned;
  const configs: [string, Profile][] = [
    ['baseline', B],
    ['baseline + prediction', withMechanism(B, 'predict', true)],
    ['baseline + heavy display filter (0.3/12)', withMechanism(B, 'smoothing', true)],
    ['baseline + confirm 3', withMechanism(B, 'confirmFrames', true)],
    ['baseline + plausibility', withMechanism(B, 'plausibility', true)],
    ['baseline + duplicates', withMechanism(B, 'duplicates', true)],
    ['baseline + label tie-break', withMechanism(B, 'labelTiebreak', true)],
    ['tuned', T],
    ['tuned − prediction', withMechanism(T, 'predict', false)],
    ['tuned − heavy filter', withMechanism(T, 'smoothing', false)],
    ['tuned − prediction − heavy filter', withMechanism(withMechanism(T, 'predict', false), 'smoothing', false)],
    ['current', PROFILES.current],
    ['new (default)', PROFILES.new],
    ['new + prediction', withMechanism(PROFILES.new, 'predict', true)],
    ['new − motion-aware coasting', withMechanism(PROFILES.new, 'fastCoast', false)],
    ['new + confirm 3 + plausibility', withMechanism(withMechanism(PROFILES.new, 'confirmFrames', true), 'plausibility', true)],
  ];
  const extra = (process.env.DISPLAY_EXTRA ?? '').split(';').filter(Boolean);
  for (const e of extra) {
    const [mc, beta] = e.split(',').map(Number);
    configs.push([`baseline, filter ${mc}/${beta}`, { ...B, oneEuro: { minCutoff: mc!, beta: beta!, dCutoff: 1 } }]);
  }
  const out = ['config | laptop still · wobble · lag · blinks/min | phone still · wobble · lag · blinks/min'];
  for (const [name, p] of configs) {
    const cells: string[] = [];
    for (const d of ['laptop', 'phone']) {
      const rs = [loadFixture(`angles/${d}`), loadFixture(`pinch-test/${d}-2`)].map((r) => displayAudit(r, p));
      const avg = (k: keyof Row) => rs.reduce((s, r) => s + r[k], 0) / rs.length;
      cells.push(`${avg('still').toFixed(0)} · ${avg('wobble').toFixed(1)} · ${avg('lag').toFixed(3)} · ${avg('blinks').toFixed(1)}`);
    }
    out.push(`${name} | ${cells.join(' | ')}`);
  }
  applyProfile(PROFILES[DEFAULT_PROFILE]);
  writeFileSync('scripts/display-audit.last.txt', out.join('\n') + '\n');
  console.log(out.join('\n'));
});
