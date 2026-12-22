/**
 * QA-1: two candidate fixes for wrong palm/back readings, simulated on the recordings.
 * 1. Two hands of one person must have opposite left/right labels: how often both get the same label.
 * 2. "No flip without passing side-on": a palm↔back change of the reading is accepted only
 *    if the hand was read side-on (|facing| < 0.5) within the last 400 ms, or the new face
 *    has persisted for 1 s. Compared with handPose as it is, on single-hand palm/back steps.
 * 3. Chirality lock: a track's left/right sign is fixed after 5 frames with score ≥ 0.9 and only
 *    changes after 1 s of confident contrary labels.
 * Output: qa1-orient-fix.txt
 */
import { writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { HandPoseTracker, classifyFacing, facingValue, type Facing } from '../../src/gestures/handPose';
import { HandPersistence } from '../../src/tracking/coasting';
import { PROFILES, applyProfile } from '../../src/tracking/profiles';
import { loadFixture } from '../../tests/helpers/fixtures';

class Guard {
  face: Facing | null = null;
  lastSide = -Infinity;
  pending: { face: Facing; since: number } | null = null;
  update(raw: Facing, facing: number, t: number): Facing {
    if (Math.abs(facing) < 0.5) this.lastSide = t;
    if (this.face === null || raw === 'side' || this.face === 'side' || raw === this.face) {
      this.face = raw;
      this.pending = null;
      return raw;
    }
    // palm <-> back
    if (t - this.lastSide <= 400) {
      this.face = raw;
      this.pending = null;
      return raw;
    }
    if (!this.pending || this.pending.face !== raw) this.pending = { face: raw, since: t };
    if (t - this.pending.since >= 1000) {
      this.face = raw;
      this.pending = null;
    }
    return this.face;
  }
}
class Lock {
  sign: 1 | -1 | 0 = 0;
  good = 0;
  contrarySince: number | null = null;
  update(label: string, score: number, t: number): 1 | -1 | 0 {
    const s = label === 'Left' ? 1 : -1;
    if (this.sign === 0) {
      if (score >= 0.9) this.good += s;
      if (Math.abs(this.good) >= 5) this.sign = this.good > 0 ? 1 : -1;
      return this.sign;
    }
    if (s !== this.sign && score >= 0.9) {
      this.contrarySince ??= t;
      if (t - this.contrarySince >= 1000) {
        this.sign = s as 1 | -1;
        this.contrarySince = null;
      }
    } else if (s === this.sign) this.contrarySince = null;
    return this.sign;
  }
}

it('orientation fixes', () => {
  const out: string[] = [];
  for (const name of ['pinch-test/laptop', 'pinch-test/laptop-2', 'angles/laptop', 'pinch-test/phone', 'pinch-test/phone-2', 'angles/phone']) {
    applyProfile(PROFILES.new);
    const rec = loadFixture(name);
    let size = { width: rec.source.width, height: rec.source.height };
    const hp = new HandPersistence({ imageSize: () => size });
    const pose = new Map<number, HandPoseTracker>();
    const guard = new Map<number, Guard>();
    const lock = new Map<number, Lock>();
    const lockKind = new Map<number, Facing | null>();
    let two = 0, same = 0;
    const tally = { base: { right: 0, n: 0 }, guard: { right: 0, n: 0 }, lock: { right: 0, n: 0 }, both: { right: 0, n: 0 } };
    const starts = new Map((rec.pinchTest?.steps ?? []).map((s) => [s.step, s.startMs]));
    for (const fr of rec.frames) {
      if (fr.size) size = { ...fr.size };
      const hands = fr.hands.filter((h) => !h.source);
      if (hands.length === 2) {
        two++;
        if (hands[0]!.handedness.label === hands[1]!.handedness.label) same++;
      }
      const res = hp.update(hands, fr.t, fr.poses ?? null).filter((r) => r.status === 'tracked' && hands.includes(r.raw));
      const ar = size.width / size.height;
      const l = fr.label;
      const face = !l || l.hand === 'both' ? null : l.kind === 'angle' ? (l.angle === 'palm' ? 'palm' : l.angle === 'back' ? 'back' : null) : ['open', 'pinch', 'release'].includes(l.kind) ? l.orientation : null;
      for (const r of res) {
        let p = pose.get(r.id);
        if (!p) pose.set(r.id, (p = new HandPoseTracker()));
        let g = guard.get(r.id);
        if (!g) guard.set(r.id, (g = new Guard()));
        let k = lock.get(r.id);
        if (!k) lock.set(r.id, (k = new Lock()));
        const st = p.update(r.raw, ar);
        const g1 = g.update(st.orientation, st.facing, fr.t);
        const ls = k.update(r.raw.handedness.label, r.raw.handedness.score, fr.t);
        const fv = facingValue(r.raw, ar, ls === 0 ? st.labelSign : ls);
        const lk = classifyFacing(fv, lockKind.get(r.id) ?? null);
        lockKind.set(r.id, lk);
        if (!face || face === 'side' || res.length !== 1 || !l || fr.t - (starts.get(l.step) ?? 0) < 600) continue;
        for (const [key, v] of [['base', st.orientation], ['guard', g1], ['lock', lk]] as const) {
          if (v === 'side') continue;
          tally[key].n++;
          if (v === face) tally[key].right++;
        }
      }
    }
    const pc = (a: { right: number; n: number }) => `${a.n ? ((100 * a.right) / a.n).toFixed(1) : '-'}% of ${a.n}`;
    out.push(`## ${name}: two-hand frames with the same left/right label on both hands: ${same} of ${two} (${two ? ((100 * same) / two).toFixed(1) : '-'}%)`);
    out.push(`  palm/back steps read right (side readings excluded): handPose now ${pc(tally.base)}; + no-flip-without-side guard ${pc(tally.guard)}; chirality lock ${pc(tally.lock)}`);
  }
  writeFileSync(new URL('./qa1-orient-fix.txt', import.meta.url), out.join('\n') + '\n');
});
