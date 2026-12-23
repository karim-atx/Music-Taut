/**
 * Upright phone view: the whole camera image across the screen's width (no sides cut), the room above and below
 * out of reach for strings, one transform for everything, and a 3:4 camera request when upright.
 */
import { describe, expect, it, vi } from 'vitest';
import { coverTransform, toCanvas, viewTransform, visibleShare } from '../../src/tracking/coords';
import { canvasToSpace, screenSegment, spaceToCanvas, toSpace } from '../../src/tracking/space';

const iphone = { width: 390 * 3, height: 844 * 3 };

describe('viewTransform', () => {
  it('sideways and laptop screens: exactly the cover transform, as before', () => {
    for (const [w, h] of [[1440, 900], [844, 390], [2532, 1170]] as const) {
      expect(viewTransform({ width: 1280, height: 720, mirrored: true }, w, h)).toEqual(coverTransform({ width: 1280, height: 720, mirrored: true }, w, h));
    }
  });

  it('upright: the image fits the width, centred, with room above and below, and all of it shows', () => {
    const v = viewTransform({ width: 960, height: 1280, mirrored: true }, iphone.width, iphone.height);
    expect(v.drawWidth).toBe(iphone.width);
    expect(v.offsetX).toBe(0);
    expect(v.drawHeight).toBeCloseTo((1280 * iphone.width) / 960);
    expect(v.offsetY).toBeCloseTo((iphone.height - v.drawHeight) / 2);
    expect(v.offsetY).toBeGreaterThan(0);
    expect(visibleShare(v, iphone.width, iphone.height)).toBeCloseTo(1);
  });

  it('the old upright view showed 82% of a 9:16 image (cover cut its sides)', () => {
    const old = coverTransform({ width: 720, height: 1280, mirrored: true }, 390, 844);
    expect(visibleShare(old, 390, 844)).toBeCloseTo(0.82, 2);
    expect(visibleShare(viewTransform({ width: 720, height: 1280, mirrored: true }, 390, 844), 390, 844)).toBe(1);
  });

  it('upright with an image taller than the screen: fits the width, cuts top and bottom only', () => {
    const v = viewTransform({ width: 720, height: 1600, mirrored: false }, 400, 800);
    expect(v.drawWidth).toBe(400);
    expect(v.offsetY).toBeLessThan(0);
  });

  it('upright with a landscape image (the request ignored, a webcam in a narrow window): a square, never a thin strip', () => {
    for (const [sw, sh, share] of [[1280, 720, 0.5625], [640, 480, 0.75]] as const) {
      for (const [w, h] of [[390, 844], [375, 667], [820, 1180]] as const) {
        const v = viewTransform({ width: sw, height: sh, mirrored: true }, w, h);
        expect(v.drawHeight).toBeCloseTo(w);
        expect(v.offsetX + v.drawWidth / 2).toBeCloseTo(w / 2);
        expect(v.offsetY).toBeCloseTo((h - w) / 2);
        expect(visibleShare(v, w, h)).toBeCloseTo(share);
      }
    }
  });

  it('iPad upright: a 3:4 image covers the screen (7% cut) rather than leaving thin bands through the logo', () => {
    const v = viewTransform({ width: 960, height: 1280, mirrored: true }, 820, 1180);
    expect(v.offsetY).toBeCloseTo(0);
    expect(visibleShare(v, 820, 1180)).toBeCloseTo(0.927, 2);
    // Phones keep the whole image.
    for (const [w, h] of [[375, 667], [390, 844], [430, 932]] as const) expect(visibleShare(viewTransform({ width: 960, height: 1280, mirrored: true }, w, h), w, h)).toBeCloseTo(1);
  });

  it('no jump as a window passes from just wider than tall to just taller', () => {
    for (const size of [{ width: 1280, height: 720 }, { width: 960, height: 1280 }]) {
      const wide = viewTransform({ ...size, mirrored: true }, 800, 800);
      const tall = viewTransform({ ...size, mirrored: true }, 800, 801);
      expect(Math.abs(wide.drawWidth - tall.drawWidth)).toBeLessThan(2);
      expect(Math.abs(wide.offsetY - tall.offsetY)).toBeLessThan(2);
    }
  });

  it('a string pulled past the cut sides of a landscape image is clipped and maps back exactly', () => {
    const size = { width: 1280, height: 720 };
    const v = viewTransform({ ...size, mirrored: true }, 390, 844);
    const seg = screenSegment({ a: { x: -0.8, y: 0.1 }, b: { x: 0.8, y: 0.1 } }, size, v, { width: 390, height: 844, margin: 10 })!;
    expect(seg.map((q) => Math.round(q.x)).sort((x, y) => x - y)).toEqual([10, 380]);
    const back = canvasToSpace(seg[0], size, v);
    expect(back.y).toBeCloseTo(0.1);
    expect(spaceToCanvas(back, size, v).x).toBeCloseTo(seg[0].x);
  });

  it('landmarks, strings and taps share it: a landmark drawn on screen maps back to the same camera-space point', () => {
    const size = { width: 960, height: 1280 };
    const v = viewTransform({ ...size, mirrored: true }, iphone.width, iphone.height);
    const lm = { x: 0.3, y: 0.7 };
    const onScreen = toCanvas(lm, v);
    const back = canvasToSpace(onScreen, size, v);
    const sp = toSpace(lm, size);
    expect(back.x).toBeCloseTo(sp.x);
    expect(back.y).toBeCloseTo(sp.y);
    const again = spaceToCanvas(sp, size, v);
    expect(again.x).toBeCloseTo(onScreen.x);
    expect(again.y).toBeCloseTo(onScreen.y);
  });
});

describe('strings upright: never drawn or plucked in the room above and below the image', () => {
  it('a string from a sideways session that reaches past the image is clipped at the image edge', () => {
    const size = { width: 960, height: 1280 };
    const v = viewTransform({ ...size, mirrored: true }, 390, 844);
    // Camera space: centred, in units of the shorter side; this string runs from above the image to below it.
    const seg = screenSegment({ a: { x: 0, y: -0.9 }, b: { x: 0, y: 0.9 } }, size, v, { width: 390, height: 844, margin: 10 });
    expect(seg).not.toBeNull();
    for (const p of seg!) {
      expect(p.y).toBeGreaterThanOrEqual(v.offsetY + 10 - 1e-6);
      expect(p.y).toBeLessThanOrEqual(v.offsetY + v.drawHeight - 10 + 1e-6);
    }
  });

  it('sideways: still clipped at the screen edge (the image covers it)', () => {
    const size = { width: 1280, height: 720 };
    const v = viewTransform({ ...size, mirrored: true }, 844, 390);
    const seg = screenSegment({ a: { x: -3, y: 0 }, b: { x: 3, y: 0 } }, size, v, { width: 844, height: 390, margin: 10 });
    const xs = seg!.map((p) => p.x).sort((a, b) => a - b);
    expect(xs[0]).toBeCloseTo(10);
    expect(xs[1]).toBeCloseTo(834);
  });
});

describe('camera request', () => {
  it('upright asks for 3:4 (960×1280), the full width of a 4:3 front camera; sideways stays 16:9', async () => {
    vi.stubGlobal('location', { search: '' });
    const { videoConstraints } = await import('../../src/camera/camera');
    const up = videoConstraints(true, true, true);
    expect(up.width).toEqual({ ideal: 960 });
    expect(up.height).toEqual({ ideal: 1280 });
    expect(up.aspectRatio).toEqual({ ideal: 0.75 });
    const side = videoConstraints(true, true, false);
    expect(side.width).toEqual({ ideal: 1280 });
    expect(side.height).toEqual({ ideal: 720 });
    expect(videoConstraints(true, false, true, { width: 640, height: 480 }).width).toEqual({ ideal: 480 });
    vi.unstubAllGlobals();
  });
});
