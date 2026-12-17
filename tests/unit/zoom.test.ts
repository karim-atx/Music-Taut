import { describe, expect, it } from 'vitest';
import { ZOOM, ZoomPlanner, cropPixels, fromCrop, handSize, mergeHands, rectForBody, squareRect } from '../../src/tracking/zoom';
import { FarHint } from '../../src/tracking/farHint';
import { OPEN_HAND, placed } from '../helpers/synthetic';
import type { PoseFrame } from '../../src/tracking/types';

const ASPECT = 16 / 9;
/** A body at (cx, 0.5) with shoulders `s` wide (share of frame width), wrists at chest height. */
const body = (cx: number, s: number): PoseFrame => ({
  wrists: [{ x: cx - s * 0.6, y: 0.6 }, { x: cx + s * 0.6, y: 0.6 }],
  centre: { x: cx, y: 0.45 },
  box: { x0: cx - s, y0: 0.3, x1: cx + s, y1: 1 },
  shoulderWidth: s,
});

describe('far hands: zoomed-in crop', () => {
  it('crops a pixel-square region around a far-away body, inside the frame; near bodies get no crop', () => {
    const r = rectForBody(body(0.5, 0.1), ASPECT)!;
    expect(r).not.toBeNull();
    // Square in pixels: w × 1280 = h × 720.
    expect(r.w * 1280).toBeCloseTo(r.h * 720, 6);
    expect(r.x0).toBeGreaterThanOrEqual(0);
    expect(r.y0).toBeGreaterThanOrEqual(0);
    expect(r.x0 + r.w).toBeLessThanOrEqual(1 + 1e-9);
    expect(r.y0 + r.h).toBeLessThanOrEqual(1 + 1e-9);
    // Both wrists inside.
    for (const w of body(0.5, 0.1).wrists) expect(w!.x > r.x0 && w!.x < r.x0 + r.w && w!.y > r.y0 && w!.y < r.y0 + r.h).toBe(true);
    expect(rectForBody(body(0.5, 0.35), ASPECT)).toBeNull();
    // At the frame edge, the crop is pushed back inside.
    const edge = squareRect(0.02, 0.98, 0.3, ASPECT);
    expect(edge.x0).toBe(0);
    expect(edge.y0 + edge.h).toBeCloseTo(1, 9);
  });

  it('maps crop landmarks back to the full image, and merges without duplicates', () => {
    const r = { x0: 0.4, y0: 0.3, w: 0.2, h: 0.2 * ASPECT };
    const inCrop = placed(OPEN_HAND, 0.5, 0.7, 2);
    const back = fromCrop(inCrop, r);
    expect(back.source).toBe('zoom');
    expect(back.landmarks[0]!.x).toBeCloseTo(0.4 + inCrop.landmarks[0]!.x * 0.2, 9);
    expect(back.landmarks[0]!.y).toBeCloseTo(0.3 + inCrop.landmarks[0]!.y * r.h, 9);
    expect(back.worldLandmarks).toBe(inCrop.worldLandmarks);
    expect(mergeHands([back], [back])).toHaveLength(1);
    expect(mergeHands([], [back])).toHaveLength(1);
    expect(mergeHands([], [back, back])).toHaveLength(1);
    // Small crops are scaled up for the tracker.
    expect(cropPixels({ x0: 0, y0: 0, w: 0.1, h: 0.18 }, 1280)).toBe(ZOOM.minPx);
  });

  it('zooms in only when a far body has shown no hand for 0.6 s; the full frame always runs; ends when it finds a hand or the crop loses them', () => {
    const z = new ZoomPlanner();
    // Near body, no hands: no zoom.
    expect(z.update(0, [], [], [body(0.5, 0.35)], ASPECT)).toBeNull();
    // Far body, but hands were found recently: no zoom yet.
    expect(z.update(100, [placed(OPEN_HAND, 0.5, 0.6, 0.3)], [], [body(0.5, 0.1)], ASPECT)).toBeNull();
    expect(z.update(400, [], [], [body(0.5, 0.1)], ASPECT)).toBeNull();
    // A body at normal phone distance (shoulders 0.21 of the frame) never zooms.
    expect(new ZoomPlanner().update(5000, [], [], [body(0.5, 0.21)], ASPECT)).toBeNull();
    // 0.6 s without a hand: zoom.
    const r = z.update(800, [], [], [body(0.5, 0.1)], ASPECT);
    expect(r).not.toBeNull();
    expect(z.runFull).toBe(true);
    // The crop finds a hand; the full frame still runs on every frame.
    const small = fromCrop(placed(OPEN_HAND, 0.5, 0.6, 0.3), r!);
    z.update(833, [], [small], null, ASPECT);
    expect(z.runFull).toBe(true);
    expect(z.rect).not.toBeNull();
    // The full frame finds a hand: the zoom ends (and crop hands are not used next to full-frame ones).
    const big = placed(OPEN_HAND, 0.5, 0.6, 1.5);
    expect(mergeHands([big], [small])).toEqual([big]);
    expect(z.update(866, [big], [small], null, ASPECT)).toBeNull();
    // Zoom again, then no hand in the crop for over 1.5 s: it ends.
    z.update(1500, [], [], [body(0.5, 0.1)], ASPECT);
    expect(z.rect).not.toBeNull();
    let t = 1533;
    for (; t < 3100; t += 33) z.update(t, [], [], null, ASPECT);
    expect(z.rect).toBeNull();
  });

  it('re-centres the crop only when a hand nears its edge', () => {
    const z = new ZoomPlanner();
    const r = z.update(0, [], [], [body(0.5, 0.1)], ASPECT)!;
    const mid = { ...r };
    const hand = (x: number) => {
      const h = placed(OPEN_HAND, 0.5, 0.5, 0.25);
      const cx = h.landmarks[9]!.x;
      return { ...h, landmarks: h.landmarks.map((p) => ({ ...p, x: p.x - cx + x })) };
    };
    z.update(33, null, [hand(r.x0 + r.w / 2)], null, ASPECT);
    expect(z.rect).toEqual(mid);
    z.update(66, null, [hand(r.x0 + r.w * 0.97)], null, ASPECT);
    expect(z.rect!.x0).toBeGreaterThan(mid.x0);
  });
});

describe('"Come a bit closer" hint', () => {
  it('shows when a body is seen but no hands for 2 s, or all hands are tiny for 1.5 s; hides 0.8 s after', () => {
    const f = new FarHint();
    let t = 0;
    for (; t < 1900; t += 100) expect(f.update([], [body(0.5, 0.08)], t, ASPECT)).toBe(false);
    for (; t < 2300; t += 100) f.update([], null, t, ASPECT);
    expect(f.visible).toBe(true);
    // Hands found and big: it hides after 0.8 s.
    const big = placed(OPEN_HAND, 0.5, 0.6, 1.5);
    f.update([big], null, t, ASPECT);
    expect(f.visible).toBe(true);
    t += 900;
    expect(f.update([big], null, t, ASPECT)).toBe(false);

    const g = new FarHint();
    const tiny = placed(OPEN_HAND, 0.5, 0.6, 0.15);
    expect(handSize(tiny, ASPECT)).toBeLessThan(0.07);
    for (t = 0; t < 1400; t += 100) expect(g.update([tiny], null, t, ASPECT)).toBe(false);
    expect(g.update([tiny], null, 1600, ASPECT)).toBe(true);
    // Nobody at all (no body, no hands): no hint.
    const h = new FarHint();
    for (t = 0; t < 5000; t += 100) expect(h.update([], null, t, ASPECT)).toBe(false);
  });
});
