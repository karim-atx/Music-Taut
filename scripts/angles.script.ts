/**
 * Angles test report (Round 1.5): per hand angle, the share of frames with the
 * hand seen and kept, id changes and pinches held through the turn.
 *
 *   npm run angles            (tests/fixtures/angles/*.json)
 *   ANGLES_FILES=a.json npm run angles
 */
import { homedir } from 'node:os';
import { it } from 'vitest';
import { anglesReport, evaluateAngles } from '../tests/helpers/anglesEval';
import { fixtureFiles, loadRecordingFile } from '../tests/helpers/fixtures';

it('angles report', () => {
  const files = fixtureFiles('angles');
  for (const f of (process.env.ANGLES_FILES ?? '').split(',').filter(Boolean)) files.push(f.replace(/^~/, homedir()));
  const out: string[] = [];
  for (const file of files) {
    const rec = loadRecordingFile(file);
    out.push(anglesReport(file.split('/').pop()!, evaluateAngles(rec)));
  }
  const text = out.length ? out.join('\n') : 'No Angles test recordings yet (tests/fixtures/angles/ is empty).';
  console.log(text);
});
