import { it } from 'vitest';
import { PinchTracker, type PinchState } from '../../src/gestures/pinch';
import { PROFILES, applyProfile } from '../../src/tracking/profiles';
import { loadFixture } from '../../tests/helpers/fixtures';
import { replay } from '../../tests/helpers/pinchEval';
it('dbg', () => {
  applyProfile(PROFILES.new);
  const t = new PinchTracker();
  t.setPicker(true);
  const rec = loadFixture(process.env.REC ?? 'pinch-test/laptop');
  const st = rec.pinchTest!.steps.find((s) => s.step === Number(process.env.STEP ?? 7))!;
  const fr = replay(rec, t);
  const out: string[] = [];
  for (const f of fr) {
    if (f.t < st.startMs - 300 || f.t > st.startMs + 1500) continue;
    for (const [id, s0] of f.states) {
      const s = s0 as PinchState;
      const h = t.get(id) as unknown as { minGap: number; pNone: number; releaseSince: number | null; lowSince: number | null };
      out.push(`${Math.round(f.t - st.startMs)} id ${id} finger ${s.finger} mid ${s.scores.middle.toFixed(2)} pNone ${h?.pNone?.toFixed(2)} min ${h?.minGap?.toFixed(2)} rel ${s.releasing?.toFixed(2)} slip ${s.slipping} unc ${s.uncertain}/${s.uncertainWhy} status ${f.hands.find((x) => x.id === id)?.status}`);
    }
  }
  console.log('RES\n' + out.join('\n'));
});
