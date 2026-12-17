import { describe, expect, it } from 'vitest';
import { REFIND, RefindPlanner, addRefound, fromRefindCrop, imageSize, palmCentre } from '../../src/tracking/refind';
import { loadPinchTest } from '../helpers/pinchReport';
import { OPEN_HAND, otherHand, placed } from '../helpers/synthetic';
import { LM } from '../../src/tracking/types';

const ASPECT = 16 / 9;
const at = (x: number, y: number, h = OPEN_HAND) => {
  const w = h.landmarks[LM.WRIST]!;
  return placed(h, x, y + (w.y - palmCentre(h, 1).y));
};
const inside = (p: { x: number; y: number }, r: { x0: number; y0: number; w: number; h: number }) => p.x >= r.x0 && p.x <= r.x0 + r.w && p.y >= r.y0 && p.y <= r.y0 + r.h;

describe('re-finding a lost hand where it should be', () => {
  it('no crop while the full frame finds every hand', () => {
    const p = new RefindPlanner();
    const hands = [at(0.3, 0.5), at(0.7, 0.5, otherHand())];
    p.update(0, hands, ASPECT);
    expect(p.plan(33, hands, ASPECT)).toEqual([]);
  });

  it('a hand missing from the full frame gets a crop around where it was heading, which contains it', () => {
    const p = new RefindPlanner();
    // Moving right at 0.6 image widths per second.
    for (let t = 0; t <= 200; t += 33) p.update(t, [at(0.3 + (t / 1000) * 0.6, 0.5)], ASPECT);
    const rects = p.plan(266, [], ASPECT);
    expect(rects).toHaveLength(1);
    const r = rects[0]!;
    // It continued to about x = 0.3 + 0.6·0.2 + (decayed travel) ≈ 0.46: inside the crop, off-centre towards the motion.
    const lastX = 0.3 + 0.198 * 0.6;
    expect(r.x0 + r.w / 2).toBeGreaterThan(lastX);
    expect(inside(at(lastX + 0.03, 0.5).landmarks[LM.MIDDLE_MCP]!, r)).toBe(true);
    // Square in pixels: h = w · aspect.
    expect(r.h).toBeCloseTo(r.w * ASPECT, 6);
    // Bigger than the hand (2.4 hand sizes), within limits.
    const size = imageSize(at(0.4, 0.5), ASPECT);
    expect(r.h).toBeGreaterThanOrEqual(Math.min(REFIND.maxSide, size * REFIND.sideHands) - 1e-9);
  });

  it('forgets a hand after the window, and searches at most maxCrops hands', () => {
    const p = new RefindPlanner();
    p.update(0, [at(0.2, 0.5), at(0.5, 0.5, otherHand()), at(0.8, 0.5)], ASPECT);
    expect(p.plan(100, [], ASPECT)).toHaveLength(REFIND.maxCrops);
    expect(p.plan(REFIND.windowMs + 1, [], ASPECT)).toHaveLength(0);
  });

  it('a hand found again (by the crop or the full frame) is remembered with a fresh time', () => {
    const p = new RefindPlanner();
    p.update(0, [at(0.3, 0.5)], ASPECT);
    p.update(500, [at(0.32, 0.5)], ASPECT); // re-found by a crop
    expect(p.plan(1000, [], ASPECT)).toHaveLength(1); // 500 ms since last seen, within the window
    expect(p.remembered).toBe(1);
  });

  it('crop hands are mapped back and dropped when they repeat a full-frame hand', () => {
    const r = { x0: 0.2, y0: 0.1, w: 0.3, h: 0.3 * ASPECT };
    const inCrop = { ...OPEN_HAND, landmarks: OPEN_HAND.landmarks.map((q) => ({ ...q })) };
    const back = fromRefindCrop(inCrop, r);
    expect(back.source).toBe('refind');
    expect(back.landmarks[0]!.x).toBeCloseTo(r.x0 + inCrop.landmarks[0]!.x * r.w, 9);
    expect(addRefound([], [back], ASPECT)).toHaveLength(1);
    expect(addRefound([back], [back], ASPECT)).toHaveLength(1);
    expect(addRefound([at(0.9, 0.5)], [back], ASPECT)).toHaveLength(2);
  });

  it('on the recordings: how often a crop would have been searched (cost)', () => {
    for (const device of ['laptop', 'phone'] as const) {
      const rec = loadPinchTest(device);
      const aspect = rec.source.width / rec.source.height;
      const p = new RefindPlanner();
      let crops = 0;
      for (const f of rec.frames) {
        crops += p.plan(f.t, f.hands, aspect).length;
        p.update(f.t, f.hands, aspect);
      }
      // Hands are dropped rarely: crops run on a small share of frames, so the extra cost is small on average.
      expect(crops / rec.frames.length, device).toBeLessThan(0.08);
    }
  });
});

describe('seeding a crop from the pose (a hand the tracker has not found)', () => {
  const pose = (hands: ({ x: number; y: number; size: number } | null)[]) => [{ wrists: [], centre: { x: 0.5, y: 0.3 }, box: { x0: 0.2, y0: 0.1, x1: 0.8, y1: 0.9 }, hands }];
  it('a pose hand with no hand near it gets a crop around it; one near a found hand does not', () => {
    const p = new RefindPlanner();
    const found = [at(0.3, 0.6)];
    const seeds = p.seeds(pose([{ x: 0.3, y: 0.6, size: 0.15 }, { x: 0.7, y: 0.55, size: 0.15 }]), found, [], ASPECT, 2);
    expect(seeds).toHaveLength(1);
    expect(inside({ x: 0.7, y: 0.55 }, seeds[0]!)).toBe(true);
  });
  it('no seeds without a fresh pose, with no room left, or where a re-find crop already searches', () => {
    const p = new RefindPlanner();
    const ph = pose([{ x: 0.7, y: 0.55, size: 0.15 }]);
    expect(p.seeds(null, [], [], ASPECT, 2)).toEqual([]);
    expect(p.seeds(ph, [], [], ASPECT, 0)).toEqual([]);
    expect(p.seeds(ph, [], [{ x0: 0.6, y0: 0.4, w: 0.2, h: 0.35 }], ASPECT, 2)).toEqual([]);
  });
});
