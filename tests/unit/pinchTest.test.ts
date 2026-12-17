import { describe, expect, it } from 'vitest';
import { PINCH_TEST_MS, PINCH_TEST_STEPS, labelOf, pinchTestFileName, stepAt } from '../../src/dev/pinchTest';
import { parseRecording } from '../../src/dev/recordingFormat';
import { OPEN_HAND, recording } from '../helpers/synthetic';

describe('pinch test script', () => {
  it('runs under 5 minutes, and the first card shows the total time and step count', () => {
    expect(PINCH_TEST_MS).toBeGreaterThan(180_000);
    expect(PINCH_TEST_MS).toBeLessThanOrEqual(300_000);
    expect(PINCH_TEST_STEPS[0]!.detail).toBe(`${PINCH_TEST_STEPS.length} steps, 4 min 0 s. Follow each card; keep your hands in view.`);
  });

  it('covers pointing (palm-on and side-on), whole-hand swipes and a far-away index pinch', () => {
    const kinds = (k: string) => PINCH_TEST_STEPS.filter((s) => s.kind === k);
    expect(kinds('point').map((s) => s.orientation)).toEqual(['palm', 'side']);
    expect(kinds('point-flick').map((s) => s.orientation)).toEqual(['palm', 'side']);
    expect(kinds('point').every((s) => s.title === 'Point your index finger')).toBe(true);
    expect(kinds('point-flick').every((s) => s.title === 'Point and flick through the air')).toBe(true);
    expect(kinds('swipe').map((s) => s.title)).toEqual(['Swipe your whole hand quickly']);
    const far = PINCH_TEST_STEPS.filter((s) => s.far);
    expect(far[0]!.title).toBe('Step back to about 1.5–2 m');
    expect(far.filter((s) => s.finger === 'index').map((s) => s.kind)).toEqual(['open', 'pinch', 'release']);
    // The back of the hand: index and middle are pinched (for both hands).
    for (const hand of ['right', 'left'])
      for (const finger of ['index', 'middle'])
        expect(PINCH_TEST_STEPS.some((s) => s.kind === 'pinch' && s.orientation === 'back' && s.hand === hand && s.finger === finger)).toBe(true);
    expect(labelOf(PINCH_TEST_STEPS.findIndex((s) => s.far && s.kind === 'pinch'))).toMatchObject({ kind: 'pinch', finger: 'index', far: true });
  });

  it('covers every finger × orientation × hand with open 2 s, pinch 2 s, release 1 s', () => {
    for (const hand of ['right', 'left'])
      for (const orientation of ['palm', 'side', 'back'])
        for (const finger of ['index', 'middle', 'ring', 'pinky']) {
          const kinds = PINCH_TEST_STEPS.filter((s) => s.hand === hand && s.orientation === orientation && s.finger === finger && !s.far);
          expect(kinds.map((s) => [s.kind, s.ms])).toEqual([
            ['open', 2000],
            ['pinch', 2000],
            ['release', 1000],
          ]);
        }
  });

  it('has 10 s of moving around without pinching in each orientation', () => {
    const moves = PINCH_TEST_STEPS.filter((s) => s.kind === 'move');
    expect(moves.map((s) => [s.orientation, s.ms])).toEqual([
      ['palm', 10000],
      ['side', 10000],
      ['back', 10000],
    ]);
  });

  it('finds the step at a time, and runs faster with a speed factor', () => {
    expect(stepAt(0)!.index).toBe(0);
    expect(stepAt(PINCH_TEST_STEPS[0]!.ms + 1)!.index).toBe(1);
    expect(stepAt(PINCH_TEST_MS + 1)).toBeNull();
    expect(stepAt(PINCH_TEST_MS / 20 + 1, 20)).toBeNull();
  });

  it('names the file taut-pinch-test-<date-time>.json', () => {
    expect(pinchTestFileName(new Date(2026, 11, 17, 15, 30))).toBe('taut-pinch-test-2026-12-17-1530.json');
  });

  it('labelled frames survive the file format (and still replay as a normal recording)', () => {
    const frames = [
      { t: 0, hands: [OPEN_HAND], label: labelOf(0) },
      { t: 33, hands: [OPEN_HAND], label: labelOf(3) },
    ];
    const rec = { ...recording(frames), pinchTest: { version: 1, speed: 1, steps: [{ ...labelOf(0), startMs: 0, endMs: 33 }] } };
    const back = parseRecording(JSON.parse(JSON.stringify(rec)));
    expect(back.frames[1]!.label).toEqual(labelOf(3));
    expect(back.frames[1]!.label).toMatchObject({ kind: 'pinch', hand: 'right', orientation: 'palm', finger: 'index' });
    expect(back.pinchTest!.steps).toHaveLength(1);
    expect(back.frames[0]!.hands).toHaveLength(1);
  });
});
