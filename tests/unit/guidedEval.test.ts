import { describe, expect, it } from 'vitest';
import type { LandmarkRecording } from '../../src/dev/recordingFormat';
import type { InstrumentId, Finger } from '../../src/model/instruments';
import type { FrameLabel, LandmarkFrame } from '../../src/tracking/types';
import { evaluateGuided, guidedReport } from '../helpers/guidedEval';
import { recording, stringScenario } from '../helpers/synthetic';

/** A small guided-play recording: one "make" card per task, made from the synthetic string scenario. */
function guided(tasks: { asked: InstrumentId; pinch: [Finger, Finger]; oneHand?: boolean }[]): LandmarkRecording {
  const frames: LandmarkFrame[] = [];
  const steps: (FrameLabel & { startMs: number; endMs: number })[] = [];
  tasks.forEach((task, k) => {
    const t0 = k * 3000;
    const label: FrameLabel = { step: k, kind: 'make', hand: 'both', orientation: 'palm', finger: null, instrument: task.asked };
    steps.push({ ...label, startMs: t0, endMs: t0 + 2400 });
    for (const f of stringScenario(task.pinch)) {
      if (f.t > 1200) continue; // made and pinned; no pluck needed
      frames.push({ t: t0 + f.t, hands: task.oneHand ? f.hands.slice(0, 1) : f.hands, label });
    }
    // Hands down between cards.
    for (let t = t0 + 1250; t < t0 + 3000; t += 100) frames.push({ t, hands: [] });
  });
  return { ...recording(frames), pinchTest: { version: 1, speed: 1, steps, test: 'guided-play' } };
}

describe('guided play evaluation and the per-stage breakdown', () => {
  it('the string actually made is the outcome; wrong and missing strings get a cause', () => {
    const rec = guided([
      { asked: 'guitar', pinch: ['index', 'index'] },
      { asked: 'bass', pinch: ['index', 'middle'] },
      // Asked for a violin, but the hands pinch index fingers: the landmarks never show the middle finger touching.
      { asked: 'violin', pinch: ['index', 'index'] },
      // Only one hand in view.
      { asked: 'harp', pinch: ['ring', 'ring'], oneHand: true },
    ]);
    const r = evaluateGuided(rec);
    expect(r.tasks.map((t) => [t.asked, t.made, t.cause])).toEqual([
      ['guitar', 'guitar', null],
      ['bass', 'bass', null],
      ['violin', 'guitar', 'landmarks'],
      ['harp', null, 'hand lost'],
    ]);
    expect(r.tasks[2]!.why).toMatch(/thumb never closest to middle/);
    const text = guidedReport('synthetic', r);
    expect(text).toContain('palm     50% /  25% /  25% (4)');
    expect(text).toContain('causes of 2 wrong or missing strings: hand lost 1, landmarks 1, classifier 0, temporal 0, string 0');
  });
});

describe('guided play version 2: tries per view and mode', () => {
  it('first try, average tries, skipped and wrong-instrument tries; null for older files', async () => {
    const { guidedTries, guidedTriesReport } = await import('../helpers/guidedEval');
    const base = { step: 0, noStringTries: 0, timeMs: 1000 };
    const rec: LandmarkRecording = {
      ...recording([{ t: 0, hands: [] }]),
      guidedPlay: {
        version: 2,
        mode: 'picker',
        seed: 1,
        taskMs: 16000,
        tasks: [
          { ...base, task: 0, instrument: 'guitar', orientation: 'palm', outcome: 'success', tries: 1, wrongTries: 0, made: ['guitar'] },
          { ...base, task: 1, instrument: 'violin', orientation: 'palm', outcome: 'success', tries: 3, wrongTries: 2, made: ['harp', 'oud', 'violin'] },
          { ...base, task: 2, instrument: 'harp', orientation: 'side', outcome: 'skipped', tries: 1, wrongTries: 1, made: ['guitar'] },
          { ...base, task: 3, instrument: 'oud', orientation: 'side', outcome: 'timeout', tries: 0, wrongTries: 0, made: [] },
        ],
      },
    };
    const rows = guidedTries([rec])!;
    expect(rows.find((r) => r.group === 'picker palm')).toEqual({ group: 'picker palm', tasks: 2, firstTry: 0.5, avgTries: 2, skipped: 0, wrongTries: 2 });
    expect(rows.find((r) => r.group === 'picker side')).toMatchObject({ tasks: 2, firstTry: 0, skipped: 1, wrongTries: 1 });
    expect(rows.find((r) => r.group === 'picker all')).toMatchObject({ tasks: 4, firstTry: 0.25, avgTries: 1.25, skipped: 0.5, wrongTries: 3 });
    expect(guidedTriesReport('x', rows)).toContain('picker all     25% /  1.3 /  50% /   3 (4 tasks)');
    expect(guidedTries([recording([{ t: 0, hands: [] }])])).toBeNull();
  });
});
