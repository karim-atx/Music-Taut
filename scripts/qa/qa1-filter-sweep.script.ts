/**
 * QA-1: One Euro display filter candidates on real trajectories (full-frame
 * hands, tracked with the `new` persistence). For each candidate: lag while
 * moving (best time shift, ms, and distance behind in hand sizes), and still-hand
 * jitter (median frame-to-frame movement of the filtered index tip and palm
 * centre while the raw palm moves < 0.5 hand sizes/s, in thousandths of a hand
 * size). Output: qa1-filter-sweep.txt
 */
import { writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { HandPersistence, handSizePx } from '../../src/tracking/coasting';
import { OneEuroFilter } from '../../src/tracking/oneEuro';
import { PROFILES, applyProfile } from '../../src/tracking/profiles';
import { loadFixture } from '../../tests/helpers/fixtures';

const q = (a: number[], p: number) => (a.length ? [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(p * a.length))]! : NaN);
const CANDS: [string, number, number][] = [['baseline 2.5/20', 2.5, 20], ['new 1.5/5', 1.5, 5], ['1.5/20', 1.5, 20], ['1.0/20', 1.0, 20], ['1.5/40', 1.5, 40], ['2.0/15', 2.0, 15], ['none', 0, 0]];

it('filter sweep', () => {
  const out: string[] = ['candidate | device | still jitter (‰ hand) | moving lag ms median | moving distance behind (hand sizes, median) | fast (>2 hands/s) behind'];
  for (const dev of ['laptop', 'phone']) {
    const seqs: { t: number; pts: number[]; size: number }[][] = [];
    for (const name of ['angles', 'pinch-test', 'quality'].flatMap((d) => (d === 'pinch-test' ? [`${d}/${dev}`, `${d}/${dev}-2`] : d === 'quality' ? [`${d}/${dev}-480-gpu`] : [`${d}/${dev}`]))) {
      applyProfile(PROFILES.new);
      const rec = loadFixture(name);
      let size = { width: rec.source.width, height: rec.source.height };
      const hp = new HandPersistence({ imageSize: () => size });
      const by = new Map<number, { t: number; pts: number[]; size: number }[]>();
      for (const fr of rec.frames) {
        if (fr.size) size = { ...fr.size };
        const hands = fr.hands.filter((h) => !h.source);
        for (const r of hp.update(hands, fr.t, fr.poses ?? null)) {
          if (r.status !== 'tracked' || !hands.includes(r.raw)) continue;
          const l = r.raw.landmarks, ar = size.width / size.height;
          const cx = (l[0]!.x + l[5]!.x + l[9]!.x + l[17]!.x) / 4, cy = (l[0]!.y + l[5]!.y + l[9]!.y + l[17]!.y) / 4;
          const a = by.get(r.id) ?? [];
          a.push({ t: fr.t, pts: [l[8]!.x * ar, l[8]!.y, cx * ar, cy], size: handSizePx(r.raw, size.width, size.height) / size.height });
          by.set(r.id, a);
        }
      }
      seqs.push(...[...by.values()].filter((s) => s.length >= 10));
    }
    for (const [label, mc, beta] of CANDS) {
      const still: number[] = [], lag: number[] = [], behind: number[] = [], fastBehind: number[] = [];
      for (const seq of seqs) {
        const fl = [0, 1, 2, 3].map(() => new OneEuroFilter(() => ({ minCutoff: mc, beta, dCutoff: 1 })));
        const filt = seq.map((s) => (label === 'none' ? s.pts : s.pts.map((v, k) => fl[k]!.filter(v, s.t))));
        for (let i = 4; i < seq.length; i++) {
          const a = seq[i - 4]!, b = seq[i]!;
          if (b.t - a.t > 500) continue;
          const v = Math.hypot(b.pts[2]! - a.pts[2]!, b.pts[3]! - a.pts[3]!) / ((b.t - a.t) / 1000) / Math.max(1e-3, b.size);
          if (v < 0.5) {
            still.push((Math.hypot(filt[i]![0]! - filt[i - 1]![0]!, filt[i]![1]! - filt[i - 1]![1]!) + Math.hypot(filt[i]![2]! - filt[i - 1]![2]!, filt[i]![3]! - filt[i - 1]![3]!)) / 2 / b.size * 1000);
            continue;
          }
          const err = (Math.hypot(filt[i]![0]! - b.pts[0]!, filt[i]![1]! - b.pts[1]!) + Math.hypot(filt[i]![2]! - b.pts[2]!, filt[i]![3]! - b.pts[3]!)) / 2 / b.size;
          behind.push(err);
          if (v > 2) fastBehind.push(err);
          const rawAt = (t: number, k: number) => {
            let j = i;
            while (j > 0 && seq[j]!.t > t) j--;
            const s0 = seq[j]!, s1 = seq[Math.min(j + 1, seq.length - 1)]!;
            if (s1.t === s0.t) return s0.pts[k]!;
            const u = Math.max(0, Math.min(1, (t - s0.t) / (s1.t - s0.t)));
            return s0.pts[k]! + u * (s1.pts[k]! - s0.pts[k]!);
          };
          let best = 0, bestE = Infinity;
          for (let sh = 0; sh <= 250; sh += 5) {
            let e = 0;
            for (let m = i - 2; m <= i; m++) for (let k = 0; k < 4; k++) e += (filt[m]![k]! - rawAt(seq[m]!.t - sh, k)) ** 2;
            if (e < bestE) { bestE = e; best = sh; }
          }
          lag.push(best);
        }
      }
      out.push(`${label} | ${dev} | ${q(still, 0.5).toFixed(1)} | ${q(lag, 0.5)} | ${q(behind, 0.5).toFixed(3)} | ${q(fastBehind, 0.5).toFixed(3)}`);
    }
  }
  writeFileSync(new URL('./qa1-filter-sweep.txt', import.meta.url), out.join('\n') + '\n');
});
