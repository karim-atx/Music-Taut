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

/**
 * Per-string summary of a replay with the current code (QA round 2, gestures F4): the user's complaint is one end
 * pinning at a length they didn't want while the other hand still holds. Per string: ends that slipped while the
 * other end was held, and how many of those were re-grabbed or pinned anyway (one-sided pins); the length change
 * from the first slip to the pin; the time from creation to pin; strings cleared while still live; and, for the
 * stretch-and-pin tasks, the pinned note against the target. Rates are per minute of task cards.
 */
function stringSummary(rec: LandmarkRecording): string {
  const held = new Map<number, { a: boolean; b: boolean; created: number; firstSlipLen: number | null }>();
  let pinned = 0;
  let oneSidedSlips = 0;
  let oneSidedRegrabs = 0;
  let oneSidedPins = 0;
  let clearedLive = 0;
  const lenChange: number[] = [];
  const toPin: number[] = [];
  const lines: string[] = [];
  const decisions = replayDecisions(rec, { every: true });
  decisions.forEach((d, i) => {
    const t = rec.frames[i]!.t;
    for (const s of d?.strings ?? []) {
      if (s.type === 'created') held.set(s.id, { a: true, b: true, created: t, firstSlipLen: null });
      else if (s.type === 'end') {
        const h = held.get(s.id);
        if (!h) continue;
        const other = s.end === 'a' ? h.b : h.a;
        if (s.what === 'slip') {
          h[s.end] = false;
          h.firstSlipLen ??= s.lengthPalms;
          if (other) oneSidedSlips++;
        } else if (s.what === 'regrab') {
          h[s.end] = true;
          if (other) oneSidedRegrabs++;
        } else if (other) {
          oneSidedPins++;
          lines.push(`    string ${s.id}: end ${s.end} pinned at ${(t / 1000).toFixed(1)} s while the other hand still held it (${s.lengthPalms.toFixed(2)} palms)`);
        }
      } else if (s.type === 'pinned') {
        pinned++;
        const h = held.get(s.id);
        if (h) {
          toPin.push(t - h.created);
          if (h.firstSlipLen !== null && s.lengthPalms !== undefined) lenChange.push(Math.abs(s.lengthPalms - h.firstSlipLen));
        }
        held.delete(s.id);
      } else if (s.type === 'cancelled') held.delete(s.id);
      else if (s.type === 'removed' && s.reason === 'clear' && held.has(s.id)) {
        clearedLive++;
        held.delete(s.id);
      }
    }
  });
  const taskMs = (rec.pinchTest?.steps ?? []).filter((st) => st.kind === 'make').reduce((a, st) => a + Math.max(0, (st.endMs ?? st.startMs) - st.startMs), 0);
  const min = Math.max(taskMs, 1) / 60000;
  const med = (xs: number[]) => (xs.length ? [...xs].sort((x, y) => x - y)[xs.length >> 1]! : NaN);
  const pins = (rec.guidedPlay?.tasks ?? []).filter((x) => x.targetNote !== undefined);
  const offBy = pins.flatMap((x) => (x.pinned ?? []).map((n) => Math.abs(n - x.targetNote!)));
  return [
    `  strings (current code): ${pinned} pinned; one-sided slips ${oneSidedSlips} (re-grabbed ${oneSidedRegrabs}, pinned anyway ${oneSidedPins} = ${(oneSidedPins / min).toFixed(2)}/min of task time); ` +
      `length change first slip → pin median ${med(lenChange).toFixed(2)} palms; creation → pin median ${Math.round(med(toPin))} ms; cleared while live ${clearedLive}`,
    ...(pins.length ? [`  stretch and pin: ${pins.filter((x) => x.outcome === 'success').length} of ${pins.length} pinned near the target; pinned notes off by median ${med(offBy)} semitones (${offBy.length} pins)`] : []),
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
