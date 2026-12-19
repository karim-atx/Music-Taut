/** Round 3: where picker-mode false pinches start (step kind, view, speed, distance, classifier sum). */
import { it } from 'vitest';
import { PinchTracker, type PinchState } from '../../src/gestures/pinch';
import { PROFILES, applyProfile } from '../../src/tracking/profiles';
import { loadFixture } from '../../tests/helpers/fixtures';
import { activeHand, replay } from '../../tests/helpers/pinchEval';
import { palmLength } from '../../src/gestures/engine';
it('falses', () => {
  applyProfile(PROFILES.new);
  const out: string[] = [];
  for (const name of ['pinch-test/laptop', 'pinch-test/laptop-2', 'pinch-test/phone', 'pinch-test/phone-2']) {
    const t = new PinchTracker();
    t.setPicker(true);
    const rec = loadFixture(name);
    const steps = new Map((rec.pinchTest?.steps ?? []).map((s) => [s.step, s]));
    const fr = replay(rec, t);
    const last = new Map<number, number>();
    for (const f of fr) {
      for (const [id, s0] of f.states) {
        const s = s0 as PinchState;
        const b = last.get(id) ?? 0;
        last.set(id, s.serial);
        const l = f.label;
        if (s.serial <= b || !l || !['open', 'move', 'point', 'point-flick', 'swipe'].includes(l.kind)) continue;
        const st = steps.get(l.step)!;
        if (f.t < st.startMs + 300 || f.t > st.endMs - 300) continue;
        const sum = s.scores.index + s.scores.middle + s.scores.ring + s.scores.pinky;
        out.push(`${name} ${(f.t / 1000).toFixed(1)}s ${l.kind}/${l.orientation} finger ${s.finger} byDist ${s.byDistance} view ${s.orientation} d ${s.distance.toFixed(2)} sum ${sum.toFixed(2)} speed ${s.speed.toFixed(1)} hands ${f.hands.length} active ${activeHand(f.hands)?.id === id} palm/max ${(palmLength(f.hands.find((h) => h.id === id)!.hand, rec.source) / Math.max(...f.hands.map((h) => palmLength(h.hand, rec.source)))).toFixed(2)}`);
      }
    }
  }
  console.log('RES\n' + out.join('\n'));
});
