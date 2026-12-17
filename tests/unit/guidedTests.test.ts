import { describe, expect, it } from 'vitest';
import { GUIDED, guidedFileName, guidedPlay, pinchTest2, qualityCheck, seededRandom } from '../../src/dev/guidedTests';
import { labelOf, stepAt } from '../../src/dev/pinchTest';
import { INSTRUMENTS } from '../../src/model/instruments';

const total = (steps: readonly { ms: number }[]) => steps.reduce((s, x) => s + x.ms, 0);

describe('the new guided recordings', () => {
  it('each is under 7 minutes and shows its total time and step count on the first card', () => {
    for (const t of [pinchTest2(), guidedPlay(42), qualityCheck()]) {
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

  it('guided play: every instrument twice per view, some while moving, each followed by a pluck; the order comes from the seed', () => {
    const g = guidedPlay(7);
    for (const o of ['palm', 'side', 'back'] as const)
      for (const i of INSTRUMENTS) expect(g.steps.filter((x) => x.kind === 'make' && x.orientation === o && x.instrument === i.id && !x.moving).length).toBe(2);
    expect(g.steps.filter((x) => x.kind === 'make' && x.moving).length).toBe(4);
    g.steps.forEach((x, k) => {
      if (x.kind === 'make') expect(g.steps[k + 1]).toMatchObject({ kind: 'pluck', instrument: x.instrument });
    });
    expect(g.steps.find((x) => x.kind === 'make')?.ms).toBe(GUIDED.makeMs);
    expect(guidedPlay(7).steps.map((x) => x.title)).toEqual(g.steps.map((x) => x.title));
    expect(guidedPlay(8).steps.map((x) => x.title)).not.toEqual(g.steps.map((x) => x.title));
    // Labels carry the instrument asked for.
    const k = g.steps.findIndex((x) => x.kind === 'make');
    expect(labelOf(k, g.steps)).toMatchObject({ kind: 'make', instrument: g.steps[k]!.instrument });
    expect(stepAt(total(g.steps.slice(0, k)) + 1, 1, g.steps)!.index).toBe(k);
  });

  it('guided play in picker mode asks to choose on the palette and pinch index fingers', () => {
    const g = guidedPlay(1, 'picker');
    expect(g.mode).toBe('picker');
    expect(g.steps.find((x) => x.kind === 'make')!.detail).toMatch(/on the palette .* index fingers/);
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
