/**
 * Angles test report (Round 1.5): per hand angle, the share of frames with the
 * hand seen and kept, frames found by re-find crops, id changes and pinches
 * held through the turn, with and without the crop-found hands.
 *
 *   npm run angles            (tests/fixtures/angles/*.json)
 *   ANGLES_FILES=a.json npm run angles
 */
import { writeFileSync } from 'node:fs';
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
    const name = file.split('/').pop();
    out.push(anglesReport(`${name} · with re-find crops (as recorded)`, evaluateAngles(rec)));
    out.push(anglesReport(`${name} · hand tracker alone (crop-found hands removed)`, evaluateAngles(rec, { withoutCrops: true })));
  }
  const text = out.length ? out.join('\n') : 'No Angles test recordings yet (tests/fixtures/angles/ is empty).';
  writeFileSync(new URL('./angles.last.txt', import.meta.url), text + '\n');
  console.log(text);
});
