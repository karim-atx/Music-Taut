/** QA-2: what is in each recording (duration, fps, hands, step kinds). */
import { it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { fixtureNames, loadFixture } from '../../tests/helpers/fixtures';

it('inventory', () => {
  const out: string[] = [];
  for (const dir of ['pinch-test', 'angles', 'recordings', 'quality']) {
    for (const n of fixtureNames(dir)) {
      const rec = loadFixture(`${dir}/${n}`);
      const fr = rec.frames;
      const dur = (fr.at(-1)!.t - fr[0]!.t) / 1000;
      const two = fr.filter((f) => f.hands.length >= 2).length;
      const kinds: Record<string, number> = {};
      for (const s of rec.pinchTest?.steps ?? []) kinds[s.kind] = (kinds[s.kind] ?? 0) + 1;
      out.push(`${dir}/${n}: ${dur.toFixed(0)} s, ${fr.length} frames, ${(fr.length / dur).toFixed(1)} fps, ${rec.source.width}x${rec.source.height}, 2+ hands in ${((100 * two) / fr.length).toFixed(0)}% of frames, decisionLog ${!!rec.decisionLog}, guided ${!!rec.guidedPlay}, steps ${JSON.stringify(kinds)}`);
    }
  }
  const txt = out.join('\n');
  console.log(txt);
  writeFileSync(new URL('./qa2-inventory.txt', import.meta.url), txt + '\n');
});
