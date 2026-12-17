/**
 * Live vs replay parity (recognition audit, PLAN.md Testing): replays every
 * decision log in tests/fixtures/decision-log/ (and any files given in
 * PARITY_FILES, comma-separated) through the offline pipeline and reports
 * every decision that differs from the live one. Any mismatch is a bug.
 *
 *   npm run parity
 *   PARITY_FILES=~/Downloads/taut-decision-log-….json npm run parity
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { it } from 'vitest';
import { compareDecisions, parityReport, replayDecisions } from '../src/dev/decisionLog';
import { parseRecording } from '../src/dev/recordingFormat';

it('live vs replay parity', () => {
  const dir = new URL('../tests/fixtures/decision-log/', import.meta.url).pathname;
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => join(dir, f)) : [];
  for (const f of (process.env.PARITY_FILES ?? '').split(',').filter(Boolean)) files.push(f.replace(/^~/, homedir()));
  const lines: string[] = [];
  for (const file of files) {
    const rec = parseRecording(JSON.parse(readFileSync(file, 'utf8')));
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
