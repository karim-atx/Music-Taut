/** The larger picture for far players: when it is asked for, when it is given back, and that it can never flip-flop. */
import { describe, expect, it } from 'vitest';
import { FAR_SIZE, FarSize, type FarInput, type PictureSize } from '../../src/camera/farSize';

/** Plays `seconds` at 15 detections a second; the camera answers at once. Returns the sizes asked for, with the time. */
function play(f: FarSize, from: number, seconds: number, x: Partial<FarInput>, answer = true): [number, PictureSize][] {
  const out: [number, PictureSize][] = [];
  for (let t = from; t < from + seconds * 1000; t += 66) {
    const want = f.update({ t, hand: 0.12, fps: 30, busy: false, low: false, ...x });
    if (!want) continue;
    out.push([t - from, want]);
    f.settled(t, answer ? want : 'usual');
  }
  return out;
}
const sizes = (x: [number, PictureSize][]) => x.map((y) => y[1]);

describe('far players', () => {
  it('small hands for a few seconds: the large picture, once; closer for a while: back, and it stays there', () => {
    const f = new FarSize();
    const up = play(f, 0, 10, {});
    expect(sizes(up)).toEqual(['large']);
    expect(up[0]![0]).toBeGreaterThanOrEqual(FAR_SIZE.smallMs);
    // In between the two limits, or gone for a moment: nothing.
    expect(play(f, 10_000, 30, { hand: 0.18 })).toEqual([]);
    expect(play(f, 40_000, 30, { hand: null })).toEqual([]);
    expect(play(f, 70_000, 3, { hand: 0.3 })).toEqual([]);
    expect(sizes(play(f, 73_000, 10, { hand: 0.3 }))).toEqual(['usual']);
    expect(play(f, 90_000, 60, {})).toEqual([]);
  });

  it('never for hands of a normal size, on the low tier, with a slow camera, or in the middle of something', () => {
    for (const x of [{ hand: 0.16 }, { hand: null }, { low: true }, { fps: 24 }, { busy: true }]) expect(play(new FarSize(), 0, 60, x)).toEqual([]);
    const f = new FarSize();
    f.never('camera too slow');
    expect(play(f, 0, 60, {})).toEqual([]);
  });

  it('too slow at the large size, or the device slowing down: back for good', () => {
    const f = new FarSize();
    play(f, 0, 6, {});
    expect(f.size).toBe('large');
    // Slow just after the change does not count: the camera is still settling.
    expect(play(f, 6000, 1, { fps: 5 })).toEqual([]);
    expect(play(f, 7000, 5, { fps: 30 })).toEqual([]);
    expect(sizes(play(f, 12_000, 10, { fps: 15 }))).toEqual(['usual']);
    expect(f.note).toContain('fps');
    expect(play(f, 30_000, 60, {})).toEqual([]);
    const g = new FarSize();
    play(g, 0, 6, {});
    expect(sizes(play(g, 6000, 1, { low: true }))).toEqual(['usual']);
  });

  it('a camera that refuses is asked once', () => {
    const f = new FarSize();
    expect(sizes(play(f, 0, 60, {}, false))).toEqual(['large']);
    expect(f.size).toBe('usual');
  });
});
