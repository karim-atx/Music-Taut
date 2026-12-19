import { describe, expect, it } from 'vitest';
import { guidedFileName, guidedPlay, pinchTest2, qualityCheck, seededRandom } from '../../src/dev/guidedTests';
import { GUIDED_CAP_MS, guidedMaxMs } from '../../src/dev/guidedSession';

const total = (steps: readonly { ms: number }[]) => steps.reduce((s, x) => s + x.ms, 0);

describe('the new guided recordings', () => {
  it('each is under 7 minutes and shows its total time and step count on the first card', () => {
    for (const t of [pinchTest2(), qualityCheck()]) {
      const ms = total(t.steps);
      expect(ms, t.name).toBeLessThanOrEqual(7 * 60_000);
      const min = Math.floor(ms / 60000);
      const sec = Math.round((ms % 60000) / 1000);
      expect(t.steps[0]!.detail).toContain(`${t.steps.length} steps, ${min} min ${sec} s.`);
    }
  });

  it('pinch test 2: side-on every finger and both hands twice, turning while holding, palm and back once more, fast moves', () => {
    const s = pinchTest2().steps;
    for (const hand of ['right', 'left'] as const)
      for (const finger of ['index', 'middle', 'ring', 'pinky'] as const) {
        expect(s.filter((x) => x.kind === 'pinch' && x.orientation === 'side' && x.hand === hand && x.finger === finger)).toHaveLength(2);
        expect(s.filter((x) => x.kind === 'turn' && x.hand === hand && x.finger === finger)).toHaveLength(1);
        for (const o of ['palm', 'back'] as const) expect(s.some((x) => x.kind === 'pinch' && x.orientation === o && x.hand === hand && x.finger === finger)).toBe(true);
      }
    expect(s.find((x) => x.kind === 'point-flick')?.ms).toBe(8000);
    expect(s.find((x) => x.kind === 'swipe')?.ms).toBe(8000);
    // A turn follows a palm pinch of the same finger, so the pinch is already held.
    const i = s.findIndex((x) => x.kind === 'turn');
    expect(s[i - 1]).toMatchObject({ kind: 'pinch', orientation: 'palm', finger: s[i]!.finger });
  });

  it('guided play: tasks that wait for the player, under 5 minutes, the total on the first card; the order comes from the seed', () => {
    const g = guidedPlay(7);
    expect(g.tasks).toHaveLength(15);
    expect(guidedMaxMs(g.tasks!)).toBeLessThan(GUIDED_CAP_MS);
    expect(g.steps[0]!.detail).toMatch(/^15 tasks, at most 4 min \d+ s\./);
    expect(guidedPlay(7).tasks).toEqual(g.tasks);
    expect(guidedPlay(8).tasks).not.toEqual(g.tasks);
  });

  it('guided play in picker mode asks to choose on the palette and pinch index fingers', () => {
    const g = guidedPlay(1, 'picker');
    expect(g.mode).toBe('picker');
    expect(guidedPlay(1).mode).toBe('fingers');
  });

  it('file names and the seeded order are stable', () => {
    expect(guidedFileName('guided-play', new Date(2026, 11, 17, 15, 30))).toBe('taut-guided-play-2026-12-17-1530.json');
    const r = seededRandom(3);
    const a = [r(), r(), r()];
    const r2 = seededRandom(3);
    expect([r2(), r2(), r2()]).toEqual(a);
  });
});

describe('angles test', () => {
  it('about 2 minutes; each hand turns fully over, points at the camera and tilts, open and pinching', async () => {
    const { anglesTest } = await import('../../src/dev/guidedTests');
    const t = anglesTest();
    const ms = t.steps.reduce((s, x) => s + x.ms, 0);
    expect(ms).toBeGreaterThan(90_000);
    expect(ms).toBeLessThan(150_000);
    expect(t.steps[0]!.detail).toContain(`${t.steps.length} steps`);
    for (const hand of ['right', 'left'] as const)
      for (const finger of [null, 'index'] as const) {
        const seq = t.steps.filter((x) => x.kind === 'angle' && x.hand === hand && x.finger === finger).map((x) => x.angle);
        expect(seq).toEqual(['palm', 'thumb-side', 'back', 'pinky-side', 'palm', 'fingers-at-camera', 'tilt-up', 'tilt-down']);
      }
  });
});
