/**
 * Round 3: palm/back read correctly by the pinch tracker on palm-on and back-on steps (active hand, from 600 ms into
 * the step, side-on readings left out as in QA-1's scripts), with the orientation guards on and off.
 */
import { writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { GESTURES } from '../../src/gestures/config';
import { PinchTracker, type PinchState } from '../../src/gestures/pinch';
import { PROFILES, applyProfile } from '../../src/tracking/profiles';
import { loadFixture } from '../../tests/helpers/fixtures';
import { activeHand, replay } from '../../tests/helpers/pinchEval';

const RECS = ['pinch-test/laptop', 'pinch-test/laptop-2', 'angles/laptop', 'pinch-test/phone', 'pinch-test/phone-2', 'angles/phone'];
it('orientation', () => {
  applyProfile(PROFILES.new);
  const out = ['Round 3: palm/back correct on palm/back steps (active hand, after 600 ms, side readings excluded). scripts/qa/round3-orient.script.ts'];
  const o = GESTURES.pinch.orientation;
  const variants: [string, Partial<typeof o>][] = [
    ['guards off', { enabled: false }],
    ['lock only', { enabled: true, lock: true, jumpGuard: false, sameLabel: false }],
    ['jump guard only', { enabled: true, lock: false, jumpGuard: true, sameLabel: false }],
    ['same-label only', { enabled: true, lock: false, jumpGuard: false, sameLabel: true }],
    ['lock + same-label', { enabled: true, lock: true, jumpGuard: false, sameLabel: true }],
    ['all on, jump hold 500 ms', { enabled: true, lock: true, jumpGuard: true, sameLabel: true, jumpHoldMs: 500 }],
    ['all on, jump hold 700 ms', { enabled: true, lock: true, jumpGuard: true, sameLabel: true, jumpHoldMs: 700 }],
    ['all on', { enabled: true, lock: true, jumpGuard: true, sameLabel: true }],
  ];
  const keep = { ...o };
  for (const [vname, v] of variants) {
    Object.assign(o, keep, v);
    const cells: string[] = [];
    for (const name of RECS) {
      const rec = loadFixture(name);
      const steps = new Map((rec.pinchTest?.steps ?? []).map((s) => [s.step, s]));
      let ok = 0;
      let n = 0;
      let flips = 0;
      for (const f of replay(rec, new PinchTracker())) {
        const l = f.label;
        const want = l?.orientation ?? ((l as { angle?: string } | undefined)?.angle === 'palm' ? 'palm' : (l as { angle?: string } | undefined)?.angle === 'back' ? 'back' : null);
        if (!l || (want !== 'palm' && want !== 'back')) continue;
        const st = steps.get(l.step);
        if (!st || f.t - st.startMs < 600) continue;
        const a = activeHand(f.hands);
        const s = a && (f.states.get(a.id) as PinchState | undefined);
        if (!s || s.orientation === 'side') continue;
        n++;
        if (s.orientation === want) ok++;
      }
      void flips;
      cells.push(`${name} ${((100 * ok) / Math.max(1, n)).toFixed(1)}% of ${n}`);
    }
    out.push(`${vname}: ${cells.join(' | ')}`);
  }
  Object.assign(o, keep);
  writeFileSync('scripts/qa/round3-orient.txt', out.join('\n') + '\n');
  console.log('RES\n' + out.join('\n'));
});
