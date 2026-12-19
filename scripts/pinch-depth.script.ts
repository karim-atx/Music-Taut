import { it } from 'vitest';
import { GESTURES } from '../src/gestures/config';
import { PinchTracker } from '../src/gestures/pinch';
import { PROFILES, applyProfile } from '../src/tracking/profiles';
import { loadFixture } from '../tests/helpers/fixtures';
import { evaluate } from '../tests/helpers/pinchEval';
import { framesWith } from '../tests/helpers/trackEval';
it('depth check effect', () => {
  applyProfile(PROFILES.new);
  const out: string[] = [];
  const d = GESTURES.pinch.depth;
  const keep = { ...d, max: { ...d.max }, sideMax: { ...d.sideMax }, sideOnBoost: { ...d.sideOnBoost } };
  const variants: [string, () => void][] = [
    ['off', () => (d.enabled = false)],
    ['on', () => Object.assign(d, keep, { enabled: true })],
    ['on, no boost', () => Object.assign(d, keep, { enabled: true, sideOnBoost: { index: 0, middle: 0, ring: 0, pinky: 0 } })],
    ['on, side ring 1.3', () => Object.assign(d, keep, { enabled: true, sideMax: { ...keep.sideMax, ring: 1.3 } })],
    ['on, boost 0.05', () => Object.assign(d, keep, { enabled: true, sideOnBoost: { index: 0, middle: 0, ring: 0.05, pinky: 0.05 } })],
    ['on, ring any', () => Object.assign(d, keep, { enabled: true, max: { ...keep.max, ring: 9 }, sideMax: { ...keep.sideMax, ring: 9 }, sideOnBoost: { index: 0, middle: 0, ring: 0, pinky: 0.1 } })],
    ['on, ring boost 0 side 1.3', () => Object.assign(d, keep, { enabled: true, sideMax: { ...keep.sideMax, ring: 1.3 }, sideOnBoost: { index: 0, middle: 0, ring: 0, pinky: 0.1 } })],
  ];
  for (const [name, set] of variants) {
    set();
    const cells: Record<string, { ms: number; ok: number; wrong: number; missed: number; steps: number }> = {};
    for (const n of (process.env.RECS ?? 'pinch-test/laptop-2,pinch-test/phone-2,pinch-test/laptop,pinch-test/phone').split(',')) {
      const rec = loadFixture(n);
      const r = evaluate(rec, new PinchTracker(), framesWith(rec, new Set()));
      for (const [k, c] of Object.entries(r.cells)) {
        const a = (cells[k] ??= { ms: 0, ok: 0, wrong: 0, missed: 0, steps: 0 });
        a.ms += c.ms; a.ok += c.correctMs; a.wrong += c.wrongMs; a.missed += c.missed; a.steps += c.steps;
      }
    }
    out.push(`${name.padEnd(15)} ` + Object.entries(cells).filter(([k]) => !k.includes('far')).sort().map(([k, a]) => `${k} ${Math.round((100 * a.ok) / a.ms)}/${Math.round((100 * a.wrong) / a.ms)}`).join('  '));
  }
  Object.assign(d, keep);
  GESTURES.pinch.uncertain.edgeCut = false;
  console.log('RES\n' + out.join('\n'));
});
