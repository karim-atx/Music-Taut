/**
 * Guided play report (the main recognition number; PLAN.md Testing).
 * Version 2 files (tasks that wait for the player) first report, per view
 * and mode, success on the first try, average tries, skipped and
 * wrong-instrument tries from the saved results. Every file (old ones too)
 * is then replayed for the correct instrument of the first string per task,
 * wrong instrument and no string per view, the instrument confusion matrix and the per-stage breakdown of
 * every miss, for the shipped model and the PR #7 model
 * (scripts/pinchModel.pr7.json). Guided play files are test data: never
 * train or tune on them.
 *
 * Then, per file, the strings as the current code makes them (Round 3): how
 * many pinned at under 80% of the longest they were stretched to (let go
 * too soon), ends that slipped, were re-grabbed or pinned on their own.
 *
 *   npm run guided            (tests/fixtures/guided-play/*.json)
 *   GUIDED_FILES=a.json,b.json npm run guided
 */
import { existsSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { it } from 'vitest';
import { evaluateGuided, guidedReport, guidedTries, guidedTriesReport } from '../tests/helpers/guidedEval';
import { replayDecisions } from '../src/dev/decisionLog';
import type { LandmarkRecording } from '../src/dev/recordingFormat';

/** Per-string summary of a replay with the current code: pinned short of the stretch, slips, re-grabs. */
function stringSummary(rec: LandmarkRecording): string {
  let pinned = 0;
  let short = 0;
  let slips = 0;
  let regrabs = 0;
  let endPins = 0;
  const lines: string[] = [];
  for (const d of replayDecisions(rec, { every: true })) {
    for (const s of d?.strings ?? []) {
      if (s.type === 'end') {
        if (s.what === 'slip') slips++;
        else if (s.what === 'regrab') regrabs++;
        else endPins++;
      } else if (s.type === 'pinned') {
        pinned++;
        const max = s.maxLengthPalms ?? s.lengthPalms ?? 0;
        const len = s.lengthPalms ?? 0;
        if (max > 0 && len < 0.8 * max) {
          short++;
          lines.push(`    string ${s.id}: pinned at ${len.toFixed(2)} palms, stretched to ${max.toFixed(2)}`);
        }
      }
    }
  }
  const min = (rec.frames.at(-1)?.t ?? 0) / 60000;
  return [
    `  strings (current code): ${pinned} pinned, ${short} pinned under 80% of their stretch (${(short / Math.max(min, 1e-9)).toFixed(2)}/min); ends: ${slips} slipped, ${regrabs} re-grabbed, ${endPins} pinned on their own`,
    ...lines,
  ].join('\n');
}
import { fixtureFiles, loadRecordingFile } from '../tests/helpers/fixtures';

it('guided play report', async () => {
  const files = fixtureFiles('guided-play');
  for (const f of (process.env.GUIDED_FILES ?? '').split(',').filter(Boolean)) files.push(f.replace(/^~/, homedir()));
  const models: [string, Parameters<typeof evaluateGuided>[1]][] = [['shipped model', {}]];
  const pr7 = new URL('./pinchModel.pr7.json', import.meta.url).pathname;
  if (existsSync(pr7)) {
    // The PR #7 model as it shipped: display-smoothed input and its levels.
    const { loadModelFor } = await import('../tests/helpers/pinchData');
    models.push(['PR #7 model', loadModelFor(pr7, 'display', { on: 0.6, off: 0.3, margin: 0.2 })]);
  }
  const out: string[] = [];
  const recs = files.map((file) => ({ file, rec: loadRecordingFile(file) }));
  // Guided play version 2 (tasks that wait for the player): tries per view and mode, from the saved results.
  const tries = guidedTries(recs.map((r) => r.rec));
  if (tries) out.push(guidedTriesReport(`all version-2 files (${recs.filter((r) => r.rec.guidedPlay).length})`, tries));
  for (const { file, rec } of recs) {
    const own = guidedTries([rec]);
    if (own) out.push(guidedTriesReport(`${file.split('/').pop()}`, own));
    out.push(stringSummary(rec));
    for (const [name, pinch] of models) {
      const r = evaluateGuided(rec, pinch);
      out.push(guidedReport(`${file.split('/').pop()} · ${rec.pinchTest?.mode ?? 'fingers'} mode · ${name}`, r));
      for (const t of r.tasks.filter((x) => x.made !== x.asked)) out.push(`    step ${t.step} ${t.orientation}${t.moving ? ' moving' : ''}: asked ${t.asked}, made ${t.made ?? 'none'} → ${t.cause}: ${t.why}`);
    }
  }
  const text = out.length ? out.join('\n') : 'No guided play recordings yet (tests/fixtures/guided-play/ is empty).';
  writeFileSync(new URL('./guided.last.txt', import.meta.url), text + '\n');
  console.log(text);
});
