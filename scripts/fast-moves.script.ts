/**
 * Hands lost during fast moves (Round 2b): per fast-move step (swipe,
 * point-flick, move) of the pinch tests, a followed hand (seen in 4+
 * detections) that expires during the step while the recording still has a
 * hand: lost. Per configuration, with the wrong-finger rate (Pinch test 2).
 *   npm run audit:fast
 */
import { writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { HandPersistence, type PersistenceEvent } from '../src/tracking/coasting';
import { DEFAULT_PROFILE, PROFILES, applyProfile, withMechanism, type Profile } from '../src/tracking/profiles';
import { loadFixture } from '../tests/helpers/fixtures';
import { pinchResults } from '../tests/helpers/trackEval';

const FAST = new Set(['swipe', 'point-flick', 'move']);

export function fastLosses(name: string, p: Profile): { steps: number; lost: number; lostSteps: number } {
  applyProfile(p);
  const rec = loadFixture(name);
  const events: PersistenceEvent[] = [];
  const hp = new HandPersistence({ imageSize: () => rec.source, onEvent: (e) => events.push(e) });
  const seen = new Map<number, number>();
  const stepOf = new Map<number, number>();
  let lost = 0;
  const lostIn = new Set<number>();
  const steps = new Set<number>();
  for (const f of rec.frames) {
    events.length = 0;
    const out = hp.update(f.hands, f.t, f.poses ?? null);
    for (const h of out) if (h.status === 'tracked') seen.set(h.id, (seen.get(h.id) ?? 0) + 1);
    const l = f.label;
    if (!l || !FAST.has(l.kind)) continue;
    steps.add(l.step);
    for (const e of events) {
      if (e.kind !== 'expire' || (seen.get(e.id) ?? 0) < 4) continue;
      if (f.hands.length === 0) continue; // the hand left the picture
      lost++;
      lostIn.add(l.step);
      stepOf.set(e.id, l.step);
    }
  }
  return { steps: steps.size, lost, lostSteps: lostIn.size };
}

it('fast moves', () => {
  const N = PROFILES.new;
  const configs: [string, Profile][] = [
    ['new (default)', N],
    ['new + motion-aware coasting', withMechanism(N, 'fastCoast', true)],
    ['new + longer coasting', withMechanism(N, 'longCoast', true)],
    ['new + both', withMechanism(withMechanism(N, 'fastCoast', true), 'longCoast', true)],
    ['baseline', PROFILES.baseline],
    ['tuned', PROFILES.tuned],
    ['current (Round 1.5)', PROFILES.current],
  ];
  const out = ['config | hands lost in fast steps (steps with a loss / fast steps), per device | wrong finger, Pinch test 2 laptop · phone'];
  for (const [name, p] of configs) {
    const cells: string[] = [];
    for (const d of ['laptop', 'phone']) {
      const a = [fastLosses(`pinch-test/${d}`, p), fastLosses(`pinch-test/${d}-2`, p)];
      cells.push(`${d} ${a[0]!.lost + a[1]!.lost} lost (${a[0]!.lostSteps + a[1]!.lostSteps}/${a[0]!.steps + a[1]!.steps} steps)`);
    }
    applyProfile(p);
    const w = ['laptop', 'phone'].map((d) => (100 * pinchResults(loadFixture(`pinch-test/${d}-2`), new Set()).all!.wrong).toFixed(1) + '%');
    out.push(`${name} | ${cells.join(' · ')} | ${w.join(' · ')}`);
  }
  applyProfile(PROFILES[DEFAULT_PROFILE]);
  writeFileSync('scripts/fast-moves.last.txt', out.join('\n') + '\n');
  console.log('RES\n' + out.join('\n'));
});
