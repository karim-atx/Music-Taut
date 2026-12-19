/** Round 3: per deliberate release (picker mode), when the fingers opened (distance ≥ off), when the classifier let go, and when the pinch ended. */
import { it } from 'vitest';
import { GESTURES } from '../../src/gestures/config';
import { PinchTracker, type PinchState } from '../../src/gestures/pinch';
import { PROFILES, applyProfile } from '../../src/tracking/profiles';
import { loadFixture } from '../../tests/helpers/fixtures';
import { replay } from '../../tests/helpers/pinchEval';
it('release diag', () => {
  applyProfile(PROFILES.new);
  const out: string[] = [];
  for (const name of ['pinch-test/laptop', 'pinch-test/laptop-2', 'pinch-test/phone-2']) {
    const t = new PinchTracker();
    t.setPicker(true);
    const rec = loadFixture(name);
    const fr = replay(rec, t);
    for (const st of rec.pinchTest?.steps ?? []) {
      if (st.kind !== 'release') continue;
      const i0 = fr.findIndex((f) => f.t >= st.startMs);
      if (i0 < 1) continue;
      const holder = [...fr[i0 - 1]!.states].find(([, s]) => s.finger)?.[0];
      if (holder === undefined) continue;
      let open = NaN, low = NaN, end = NaN, byD = (fr[i0 - 1]!.states.get(holder) as PinchState).byDistance;
      for (let i = i0; i < fr.length && fr[i]!.t < st.endMs + 3000; i++) {
        const s = fr[i]!.states.get(holder) as PinchState | undefined;
        if (!s) { end = fr[i]!.t; break; }
        if (isNaN(open) && s.distance >= GESTURES.pinch.distance.off) open = fr[i]!.t;
        if (isNaN(low) && s.scores.index < s.thresholds.index.off) low = fr[i]!.t;
        if (!s.finger) { end = fr[i]!.t; break; }
      }
      const r = (x: number) => (isNaN(x) ? '–' : String(Math.round(x - st.startMs)));
      out.push(`${name} step ${st.step} ${st.orientation} ${st.finger ?? ''} byDist ${byD}: open ${r(open)} indexLow ${r(low)} end ${r(end)} (step ${Math.round(st.endMs - st.startMs)} ms)`);
    }
  }
  console.log('RES\n' + out.join('\n'));
});
