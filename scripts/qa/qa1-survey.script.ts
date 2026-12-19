/**
 * QA-1 (vision & devices): what each recording holds. Source, camera notes,
 * duration, processed fps, detection and loop timings, step kinds.
 *   npx vitest run --config scripts/vitest.config.ts qa1-survey
 */
import { writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { fixtureNames, loadFixture } from '../../tests/helpers/fixtures';

const q = (a: number[], p: number) => {
  if (!a.length) return NaN;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))]!;
};
const f0 = (n: number) => (Number.isFinite(n) ? n.toFixed(0) : '-');

it('survey', () => {
  const names = [
    ...['angles', 'pinch-test', 'quality'].flatMap((d) => fixtureNames(d).map((n) => `${d}/${n}`)),
    ...fixtureNames('recordings').map((n) => `recordings/${n}`),
  ];
  const out: string[] = [];
  for (const name of names) {
    const r = loadFixture(name);
    const fr = r.frames;
    const dur = (fr.at(-1)!.t - fr[0]!.t) / 1000;
    const s = r.source;
    out.push(`## ${name}: ${r.recordedAt} ${s.width}x${s.height} mirrored=${s.mirrored} fps=${s.frameRate ?? '-'} ${s.delegate ?? '-'} ${s.thread ?? '-'}; ${fr.length} frames, ${dur.toFixed(1)} s, ${(fr.length / dur).toFixed(1)} processed fps`);
    if (s.camera) out.push(`  camera: ${s.camera}`);
    const sizes = fr.filter((f) => f.size).map((f) => `${f.t.toFixed(0)}:${f.size!.width}x${f.size!.height}`);
    if (sizes.length) out.push(`  size changes: ${sizes.join(' ')}`);
    for (const n of [0, 1, 2, 3]) {
      const d = fr.filter((f) => f.hands.length === n && f.detectionMs !== undefined).map((f) => f.detectionMs!);
      if (d.length) out.push(`  detection ms with ${n} hands: n=${d.length} median ${f0(q(d, 0.5))} p90 ${f0(q(d, 0.9))}`);
    }
    const lag = fr.filter((f) => f.loop).map((f) => f.loop!.lagMs);
    const wk = fr.filter((f) => f.loop?.workerMs !== undefined).map((f) => f.loop!.workerMs!);
    const sk = fr.filter((f) => f.loop).map((f) => f.loop!.skipped);
    if (lag.length) out.push(`  loop: lag (camera callback -> result) median ${f0(q(lag, 0.5))} p90 ${f0(q(lag, 0.9))}; worker ms median ${f0(q(wk, 0.5))}; skipped/frame mean ${(sk.reduce((a, b) => a + b, 0) / sk.length).toFixed(2)}`);
    const gaps = fr.slice(1).map((f, i) => f.t - fr[i]!.t);
    out.push(`  frame gap median ${f0(q(gaps, 0.5))} p90 ${f0(q(gaps, 0.9))}`);
    const kinds = new Map<string, number>();
    for (const f of fr) if (f.label) kinds.set(`${f.label.kind}${f.label.angle ? ':' + f.label.angle : ''}${f.label.far ? ':far' : ''}`, (kinds.get(`${f.label.kind}${f.label.angle ? ':' + f.label.angle : ''}${f.label.far ? ':far' : ''}`) ?? 0) + 1);
    if (kinds.size) out.push(`  labels: ${[...kinds].map(([k, v]) => `${k}=${v}`).join(' ')}`);
    const poses = fr.filter((f) => f.poses).length;
    const src = new Map<string, number>();
    for (const f of fr) for (const h of f.hands) src.set(h.source ?? 'full', (src.get(h.source ?? 'full') ?? 0) + 1);
    out.push(`  frames with pose: ${poses}; hand sources: ${[...src].map(([k, v]) => `${k}=${v}`).join(' ')}`);
  }
  writeFileSync(new URL('./qa1-survey.txt', import.meta.url), out.join('\n') + '\n');
});
