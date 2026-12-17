import { describe, expect, it } from 'vitest';
import { compareDecisions, parityReport, replayDecisions } from '../../src/dev/decisionLog';
import { loadRecording, recording, stringScenario } from '../helpers/synthetic';
import { simulateLive } from '../helpers/liveSim';
import { loadPinchTest } from '../helpers/pinchReport';

describe('decision log: a logged session replays to exactly the same decisions', () => {
  it('a string made, plucked, cleared and fixed, with the screen drawing between frames', () => {
    const rec = recording(stringScenario(['index', 'middle']));
    const logged = simulateLive(rec, {
      initial: [{ type: 'picker', instrument: null }],
      actions: [
        { afterFrame: 40, action: { type: 'set-instrument', stringId: 1, instrument: 'harp' } },
        { afterFrame: 70, action: { type: 'clear' } },
      ],
    });
    expect(logged.decisionLog?.actions).toHaveLength(3);
    const made = logged.frames.flatMap((f) => f.decision?.strings ?? []);
    expect(made.find((e) => e.type === 'created')).toMatchObject({ instrument: 'bass', fingers: expect.arrayContaining(['index', 'middle']) });
    // Actions are logged with the frame they followed; their own events are not frame decisions.
    expect(logged.decisionLog!.actions.map((a) => [a.afterFrame, a.action.type])).toEqual([[-1, 'picker'], [40, 'set-instrument'], [70, 'clear']]);
    const mismatches = compareDecisions(logged, replayDecisions(logged));
    expect(parityReport(logged, mismatches)).toMatch(/^Parity OK/);
  });

  it('real recordings (pinch, fast flick, a hand leaving, close-up) match frame by frame, features included', () => {
    // A long detection delay (250 ms) once made hands expire sooner live than in a replay: drawing must change nothing.
    for (const [name, drawLagMs] of ['pinch-index', 'pinch-ring', 'flick-fast', 'hand-leaves', 'close-up', 'stretch'].flatMap((n) => [[n, 70], [n, 250]] as const)) {
      const logged = simulateLive(loadRecording(name), { drawLagMs });
      const withFeatures = logged.frames.filter((f) => f.decision?.hands.some((h) => h.features?.length)).length;
      expect(withFeatures, name).toBeGreaterThan(0);
      const m = compareDecisions(logged, replayDecisions(logged));
      expect(parityReport(logged, m), name).toMatch(/^Parity OK/);
    }
  });

  it('the phone pinch test (3 minutes of play, a size change half way) matches', () => {
    const rec = loadPinchTest('phone');
    const frames = rec.frames.slice(0, 1500).map((f, i) => (i === 700 ? { ...f, size: { width: 720, height: 1280 } } : f));
    const { pinchTest: _drop, ...plain } = rec;
    const logged = simulateLive({ ...plain, frames });
    const m = compareDecisions(logged, replayDecisions(logged));
    expect(parityReport(logged, m)).toMatch(/^Parity OK/);
  });

  it('a decision that does not match is reported', () => {
    const logged = simulateLive(loadRecording('pinch-index'));
    const i = logged.frames.findIndex((f) => f.decision?.hands.some((h) => h.finger));
    const h = logged.frames[i]!.decision!.hands.find((x) => x.finger)!;
    h.finger = h.finger === 'index' ? 'middle' : 'index';
    logged.frames[i + 2]!.decision!.hands[0]!.scores[0]! += 0.01;
    const m = compareDecisions(logged, replayDecisions(logged));
    expect(m.map((x) => x.what)).toEqual(expect.arrayContaining([expect.stringMatching(/finger$/), expect.stringMatching(/scores$/)]));
    expect(parityReport(logged, m)).toMatch(/^Parity FAILED: 2 mismatches/);
  });
});
