/**
 * Live vs replay parity (recognition audit, PLAN.md Testing): replays every
 * decision log in tests/fixtures/decision-log/ (and any files given in
 * PARITY_FILES, comma-separated) through the offline pipeline and reports
 * every decision that differs from the live one. Any mismatch is a bug.
 *
 *   npm run parity
 *   PARITY_FILES=~/Downloads/taut-decision-log-….json npm run parity
 */
import { homedir } from 'node:os';
import { it } from 'vitest';
import { compareDecisions, parityReport, replayDecisions } from '../src/dev/decisionLog';
import { fixtureFiles, loadRecordingFile } from '../tests/helpers/fixtures';

it('live vs replay parity', () => {
  const files = fixtureFiles('decision-log');
  for (const f of (process.env.PARITY_FILES ?? '').split(',').filter(Boolean)) files.push(f.replace(/^~/, homedir()));
  const lines: string[] = [];
  for (const file of files) {
    const rec = loadRecordingFile(file);
    if (!rec.decisionLog) {
      lines.push(`${file}: no decision log`);
      continue;
    }
    const m = compareDecisions(rec, replayDecisions(rec));
    lines.push(`${file}: ${parityReport(rec, m)}`);
    for (const x of m.slice(0, 20)) lines.push(`    frame ${x.frame} (t ${x.t.toFixed(1)}): ${x.what}: live ${JSON.stringify(x.live)}, replay ${JSON.stringify(x.replay)}`);
  }
  console.log(lines.length ? lines.join('\n') : 'No decision logs yet (tests/fixtures/decision-log/ is empty).');
});
