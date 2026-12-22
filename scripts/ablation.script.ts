/**
 * Tracking ablation (recognition audit Round 2): the baseline, the baseline
 * plus each mechanism on its own, the Round 1.5 build ("current") and the
 * tuned configuration, on the Round 2 recordings of each device (Angles
 * test, Pinch test 2, Quality check). Writes scripts/ablation.last.txt.
 *
 *   npm run ablation
 */
import { writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { type LandmarkRecording } from '../src/dev/recordingFormat';
import { DEFAULT_PROFILE, MECHANISMS, PROFILES, applyProfile, withMechanism, type Profile } from '../src/tracking/profiles';
import { judge } from '../tests/helpers/phantomJudge';
import { evaluateTracking, forgetResults, pinchResults, type CropSource } from '../tests/helpers/trackEval';
import { hasFixture, loadFixture } from '../tests/helpers/fixtures';

const DEVICES = ['laptop', 'phone'] as const;
const load = (name: string): LandmarkRecording | null => (hasFixture(name) ? loadFixture(name) : null);

function sourcesOf(p: Profile): Set<CropSource> {
  const s = new Set<CropSource>();
  if (p.features.refindCrops) s.add('refind');
  if (p.features.poseSeeds) s.add('seed');
  if (p.features.zoomCrop) s.add('zoom');
  return s;
}

const pc = (x: number) => (Number.isFinite(x) ? `${Math.round(100 * x)}%` : '–');
const f1 = (x: number) => (Number.isFinite(x) ? x.toFixed(1) : '–');
const f0 = (x: number) => (Number.isFinite(x) ? x.toFixed(0) : '–');

it('ablation', () => {
  const out: string[] = [];
  const recs = Object.fromEntries(
    DEVICES.map((d) => [
      d,
      {
        angles: load(`angles/${d}`),
        pinch: load(`pinch-test/${d}-2`),
        quality: load(`quality/${d}-480-gpu`),
        // The PR #7 pinch test (training data for the classifier; here only for tracking: it has fast swipes).
        pinch1: load(`pinch-test/${d}`),
      },
    ]),
  );
  // Judge summary and frame rates.
  out.push('## Recordings: detections judged phantom (by reason and source), processed fps');
  for (const d of DEVICES)
    for (const [name, rec] of Object.entries(recs[d]!)) {
      if (!rec) continue;
      const v = judge(rec);
      const by: Record<string, number> = {};
      let n = 0;
      for (const f of rec.frames)
        for (const h of f.hands) {
          n++;
          const x = v.get(h)!;
          if (x.phantom) by[`${h.source ?? 'full'}:${x.reason}`] = (by[`${h.source ?? 'full'}:${x.reason}`] ?? 0) + 1;
        }
      const dur = (rec.frames.at(-1)!.t - rec.frames[0]!.t) / 1000;
      const cropMs = rec.frames.reduce((s, f) => s + (f.loop?.refind?.ms ?? 0), 0);
      out.push(`${d} ${name}: ${rec.frames.length} frames, ${(rec.frames.length / dur).toFixed(1)} fps, ${n} detections; phantom ${JSON.stringify(by)}; crop time ${(cropMs / dur / 10).toFixed(1)}% of the run`);
    }

  const rows: { name: string; profile: Profile; liveOnly?: boolean }[] = [{ name: 'baseline', profile: PROFILES.baseline }];
  for (const m of MECHANISMS) rows.push({ name: `+ ${m}`, profile: withMechanism(PROFILES.baseline, m, true), liveOnly: m === 'loweredThresholds' });
  rows.push({ name: 'current (Round 1.5)', profile: PROFILES.current });
  rows.push({ name: 'tuned', profile: PROFILES.tuned });
  rows.push({ name: 'new (default)', profile: PROFILES.new });
  for (const m of MECHANISMS) {
    if (m === 'loweredThresholds') continue;
    const on = JSON.stringify(withMechanism(PROFILES.tuned, m, true)) === JSON.stringify(PROFILES.tuned);
    rows.push({ name: `tuned ${on ? '−' : '+'} ${m}`, profile: withMechanism(PROFILES.tuned, m, !on) });
  }

  for (const d of DEVICES) {
    const r = recs[d]!;
    out.push('', `## ${d}`, 'config | phantoms/min | phantom s/min | tracked | kept | id changes | gaps n / median / p90 ms (Angles · Pinch test 2 · PR #7 pinch test) | pinch recall (palm/side/back) | wrong finger | missed pinches');
    for (const row of rows) {
      if (row.liveOnly) {
        out.push(`${row.name} | live only: needs ?config= recordings`);
        continue;
      }
      applyProfile(row.profile);
      const src = sourcesOf(row.profile);
      const parts = [r.angles, r.pinch, r.pinch1, r.quality].filter((x): x is LandmarkRecording => !!x).map((x) => evaluateTracking(x, src));
      const mins = parts.reduce((s, p) => s + p.minutes, 0);
      const phantoms = parts.reduce((s, p) => s + p.phantomsPerMin * p.minutes, 0) / mins;
      const psec = parts.reduce((s, p) => s + p.phantomSecPerMin * p.minutes, 0) / mins;
      const vis = parts.slice(0, 3);
      const tracked = vis.reduce((s, p) => s + p.trackedShare, 0) / vis.length;
      const kept = vis.reduce((s, p) => s + p.keptShare, 0) / vis.length;
      const ids = vis.reduce((s, p) => s + p.idChanges, 0);
      const gaps = vis.map((p) => p.gaps);
      const pr = r.pinch ? pinchResults(r.pinch, src) : null;
      for (const x of Object.values(r)) if (x) forgetResults(x);
      out.push(
        [
          row.name,
          f1(phantoms),
          f1(psec),
          pc(tracked),
          pc(kept),
          String(ids),
          gaps.map((g) => `${g.n}/${f0(g.medianMs)}/${f0(g.p90Ms)}`).join(' · '),
          pr ? ['palm', 'side', 'back'].map((o) => pc(pr[o]?.recall ?? NaN)).join('/') : '–',
          pr ? pc(pr.all?.wrong ?? NaN) : '–',
          pr ? `${pr.all?.missed}/${pr.all?.steps}` : '–',
        ].join(' | '),
      );
    }
    // Per angle, for baseline, current and tuned.
    out.push('', `### ${d}: Angles test, share of frames with the hand tracked, per angle`);
    for (const row of [rows[0]!, rows.find((x) => x.name.startsWith('current'))!, rows.find((x) => x.name === 'tuned')!]) {
      applyProfile(row.profile);
      if (!r.angles) continue;
      const a = evaluateTracking(r.angles, sourcesOf(row.profile));
      out.push(`${row.name}: ${Object.entries(a.perAngle).map(([k, v]) => `${k} ${pc(v.tracked)}`).join(', ')}`);
    }
  }
  applyProfile(PROFILES[DEFAULT_PROFILE]);
  const text = out.join('\n');
  writeFileSync(new URL('./ablation.last.txt', import.meta.url), text + '\n');
  console.log(text);
});
