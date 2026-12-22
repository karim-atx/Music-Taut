/**
 * QA-1: where the processed rate goes over time. Per 10 s bucket: processed fps,
 * worker time, camera-callback→result lag, camera frames skipped per processed
 * frame (worker busy), and implied camera fps = processed × (1 + skipped).
 * If the implied camera fps falls, the camera (or the main thread's video
 * callbacks) slowed, not the detector. Output: qa1-thermal.txt
 */
import { writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { loadFixture } from '../../tests/helpers/fixtures';

const q = (a: number[], p: number) => (a.length ? [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(p * a.length))]! : NaN);

it('thermal', () => {
  const out: string[] = ['bucket: processed fps | worker ms median | lag ms median | skipped per processed | implied camera fps | hands mean'];
  for (const name of ['quality/phone-480-gpu', 'quality/laptop-480-gpu', 'angles/phone', 'angles/laptop', 'pinch-test/phone-2', 'pinch-test/laptop-2']) {
    const rec = loadFixture(name);
    out.push(`## ${name}`);
    const B = 10000;
    const by = new Map<number, typeof rec.frames>();
    for (const f of rec.frames) {
      const b = Math.floor(f.t / B);
      if (b < 0) continue;
      by.set(b, [...(by.get(b) ?? []), f]);
    }
    for (const [b, fs] of by) {
      const lp = fs.filter((f) => f.loop);
      const sk = lp.reduce((a, f) => a + f.loop!.skipped, 0);
      const fps = fs.length / (B / 1000);
      out.push(`  ${b * 10}s: ${fps.toFixed(1)} | ${q(lp.map((f) => f.loop!.workerMs ?? NaN).filter(Number.isFinite), 0.5).toFixed(0)} | ${q(lp.map((f) => f.loop!.lagMs), 0.5).toFixed(0)} | ${(sk / Math.max(1, lp.length)).toFixed(2)} | ${((fs.length + sk) / (B / 1000)).toFixed(1)} | ${(fs.reduce((a, f) => a + f.hands.filter((h) => !h.source).length, 0) / fs.length).toFixed(1)}`);
    }
  }
  writeFileSync(new URL('./qa1-thermal.txt', import.meta.url), out.join('\n') + '\n');
});
