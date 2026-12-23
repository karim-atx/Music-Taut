/** The first-visit guide, the tips and the controls that step back: when each says or does something, and when not. */
import { describe, expect, it, vi } from 'vitest';
import { FADE, ControlsFade } from '../../src/ui/controlsFade';
import { Guide, STYLE_LINE_MS } from '../../src/ui/guide';
import { PlayTips, TIPS, cutOffAtEdge, type TipInput } from '../../src/ui/playTips';
import { OPEN_HAND, moved, otherHand } from '../helpers/synthetic';

const none = { pulling: false, strings: 0 };
const pulling = { pulling: true, strings: 0 };

describe('the guide', () => {
  it('goes on when the player really does each step, then ends by itself, once', () => {
    const seen = vi.fn();
    const g = new Guide(seen);
    expect(g.step).toBeNull();
    g.start();
    g.update(0, none);
    expect(g.step).toBe('pinch');
    g.update(1, pulling);
    expect(g.step).toBe('stretch');
    g.pinned();
    g.update(2, { pulling: false, strings: 1 });
    expect(g.step).toBe('flick');
    g.played(1000);
    expect(g.step).toBe('style');
    g.update(1000 + STYLE_LINE_MS - 1, none);
    expect(g.step).toBe('style');
    expect(seen).not.toHaveBeenCalled();
    g.update(1000 + STYLE_LINE_MS, none);
    expect(g.step).toBeNull();
    g.end();
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it('goes back when the string is gone: let go too early, or cleared', () => {
    const g = new Guide(() => {});
    g.start();
    g.update(0, pulling);
    g.update(1, none);
    expect(g.step).toBe('pinch');
    g.pinned();
    g.update(2, none);
    expect(g.step).toBe('pinch');
  });

  it('a string made in one go (by touch) skips the stretch; playing an old string does not count before there is a new one', () => {
    const g = new Guide(() => {});
    g.start();
    g.played(0);
    expect(g.step).toBe('pinch');
    g.pinned();
    expect(g.step).toBe('flick');
  });

  it('can be skipped at any step, and does nothing when it is not running', () => {
    for (const upTo of [0, 1, 2, 3]) {
      const seen = vi.fn();
      const g = new Guide(seen);
      g.start();
      if (upTo > 0) g.update(0, pulling);
      if (upTo > 1) g.pinned();
      if (upTo > 2) g.played(0);
      g.end();
      expect([g.step, seen.mock.calls.length]).toEqual([null, 1]);
      g.update(5, pulling);
      g.pinned();
      g.played(5);
      expect(g.step).toBeNull();
    }
  });
});

describe('tips', () => {
  const right = otherHand();
  const input = (over: Partial<TipInput> = {}): TipInput => ({ luma: 0.5, hands: [OPEN_HAND, right], strings: 0, quiet: false, ...over });
  /** Feeds the same input at 30 fps; returns the tips that started, with their times. */
  const run = (tips: PlayTips, from: number, ms: number, s: TipInput) => {
    const out: [string, number][] = [];
    let last: string | null = null;
    for (let t = from; t < from + ms; t += 33) {
      const tip = tips.update(t, s);
      if (tip && tip !== last) out.push([tip, t - from]);
      last = tip;
    }
    return out;
  };

  it('nothing wrong: nothing said, ever', () => {
    expect(run(new PlayTips(), 0, 600_000, input())).toEqual([]);
  });

  it('each problem must last; the tip then shows for a few seconds, twice a visit at most, minutes apart', () => {
    const cases = [['dark', input({ luma: 0.05, hands: [] })], ['one-hand', input({ hands: [right] })], ['edge', input({ hands: [moved(OPEN_HAND, 0.9), right] })]] as const;
    for (const [tip, s] of cases) {
      const shown = run(new PlayTips(), 0, 1_200_000, s);
      expect(shown.map((x) => x[0]), tip).toEqual([tip, tip]);
      expect(shown[0]![1], tip).toBeGreaterThanOrEqual(TIPS.after[tip]);
      expect(shown[1]![1] - shown[0]![1], tip).toBeGreaterThanOrEqual(TIPS.repeatMs);
    }
  });

  it('one hand is enough once there are strings, and nothing is said over another message', () => {
    expect(run(new PlayTips(), 0, 60_000, input({ hands: [right], strings: 2 }))).toEqual([]);
    expect(run(new PlayTips(), 0, 60_000, input({ luma: 0.02, hands: [], quiet: true }))).toEqual([]);
  });

  it('goes soon after the problem does', () => {
    const tips = new PlayTips();
    run(tips, 0, 5000, input({ luma: 0.05, hands: [] }));
    expect(tips.update(5000, input())).toBe('dark');
    let t = 5000;
    while (tips.update(t, input())) t += 33;
    expect(t).toBeLessThan(4000 + TIPS.minShowMs + TIPS.gapMs + 200);
  });

  it('hands resting at the bottom edge are not cut off', () => {
    expect(cutOffAtEdge(OPEN_HAND)).toBe(false);
    expect(cutOffAtEdge(moved(OPEN_HAND, 0, 0.9))).toBe(false);
    expect(cutOffAtEdge(moved(OPEN_HAND, -0.9))).toBe(true);
    expect(cutOffAtEdge(moved(OPEN_HAND, 0, -0.9))).toBe(true);
  });
});

describe('controls that step back', () => {
  it('fade only while strings are played and nothing came near for 3 s; back when it does, or when play stops', () => {
    const f = new ControlsFade();
    f.used(0);
    expect(f.update(10_000, false)).toBe(false);
    f.played(10_000);
    expect(f.update(10_000, false)).toBe(true);
    f.used(10_100);
    expect(f.update(10_100, false)).toBe(false);
    f.played(12_000);
    expect(f.update(13_000, false)).toBe(false);
    expect(f.update(13_100, false)).toBe(true);
    expect(f.update(12_000 + FADE.playingMs, false)).toBe(false);
  });

  it('never while something needs them, nor right after', () => {
    const f = new ControlsFade();
    for (let t = 0; t < 20_000; t += 100) {
      f.played(t);
      expect(f.update(t, true)).toBe(false);
    }
    f.played(22_000);
    expect(f.update(22_000, false)).toBe(false);
    expect(f.update(23_000, false)).toBe(true);
  });
});
