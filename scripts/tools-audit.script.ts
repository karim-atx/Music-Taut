/** `npm run audit:tools`: how often the hand tools fire by accident, over every recording (Guided play is never read). */
import { it } from 'vitest';
import { fixtureFiles, loadRecordingFile } from '../tests/helpers/fixtures';
import { toolUses } from '../tests/helpers/toolsEval';

it('hand tools on every recording', () => {
  const lines: string[] = [];
  for (const strings of ['played', 'crowded'] as const) {
    let minutes = 0;
    const total: Record<string, number> = { mute: 0, grab: 0, retune: 0 };
    lines.push(`\n${strings === 'played' ? 'Strings the recording makes itself' : 'Worst case: six ringing strings always on screen'}`);
    for (const dir of ['recordings', 'pinch-test', 'angles', 'quality']) {
      for (const file of fixtureFiles(dir)) {
        const rec = loadRecordingFile(file);
        if (rec.guidedPlay) continue;
        minutes += rec.frames.at(-1)!.t / 60000;
        const { uses, plucks, made } = toolUses(rec, strings);
        for (const u of uses) total[u.tool]!++;
        const where = uses.map((u) => `${u.tool} at ${(u.t / 1000).toFixed(1)} s${u.kind ? ` (${u.kind})` : ''}`).join(', ');
        lines.push(`  ${dir}/${file.split('/').pop()}: strings made ${made}, plucks ${plucks}; ${uses.length ? where : 'no tool used'}`);
      }
    }
    lines.push(`  Total over ${minutes.toFixed(1)} min: mute ${total.mute}, grab ${total.grab}, re-tune ${total.retune}`);
  }
  console.log(lines.join('\n'));
});
