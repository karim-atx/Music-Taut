import { describe, expect, it } from 'vitest';
import { coverTransform } from '../../src/tracking/coords';
import { canvasToSpace, clipSegment, dist, fromSpace, spaceToCanvas, toSpace } from '../../src/tracking/space';
import { PitchTracker } from '../../src/model/pitch';

const LANDSCAPE = { width: 1280, height: 720, mirrored: true };
const PORTRAIT = { width: 720, height: 1280, mirrored: true };

describe('camera space', () => {
  it('is centred and measured in the image’s shorter side', () => {
    expect(toSpace({ x: 0.5, y: 0.5 }, LANDSCAPE)).toEqual({ x: 0, y: 0 });
    expect(toSpace({ x: 1, y: 0.5 }, LANDSCAPE).x).toBeCloseTo(1280 / 720 / 2, 9);
    expect(toSpace({ x: 0.5, y: 1 }, LANDSCAPE).y).toBeCloseTo(0.5, 9);
    const p = { x: 0.3, y: 0.8 };
    const back = fromSpace(toSpace(p, PORTRAIT), PORTRAIT);
    expect(back.x).toBeCloseTo(p.x, 9);
    expect(back.y).toBeCloseTo(p.y, 9);
  });

  it('a string keeps its length (and so its pitch) when the camera image rotates', () => {
    // The same two pinch points in the world, seen in a landscape then a portrait image:
    // the centre crop is shared, so a point at offset (dx, dy) px from the centre stays there.
    const px = (size: { width: number; height: number }, dx: number, dy: number) => ({ x: 0.5 + dx / size.width, y: 0.5 + dy / size.height });
    for (const size of [LANDSCAPE, PORTRAIT]) {
      const a = toSpace(px(size, -200, 40), size);
      const b = toSpace(px(size, 220, -60), size);
      expect(dist(a, b)).toBeCloseTo(Math.hypot(420, 100) / 720, 9);
    }
    // Pitch from length/palm: the same in both.
    const lengthPalms = Math.hypot(420, 100) / 120; // palm 120 px
    expect(new PitchTracker('guitar').update(lengthPalms)).toBe(new PitchTracker('guitar').update(lengthPalms));
  });

  it('maps to the screen and back through the same transform, in both orientations, mirrored', () => {
    for (const [size, w, h] of [
      [LANDSCAPE, 1600, 900],
      [LANDSCAPE, 780, 1688], // landscape image on a portrait phone screen (cropped)
      [PORTRAIT, 780, 1688],
      [PORTRAIT, 1688, 780],
    ] as const) {
      const view = coverTransform(size, w, h);
      const p = { x: 0.1, y: -0.2 };
      const c = spaceToCanvas(p, size, view);
      const q = canvasToSpace(c, size, view);
      expect(q.x).toBeCloseTo(p.x, 9);
      expect(q.y).toBeCloseTo(p.y, 9);
      // Mirrored: a point right of centre in the image is left of centre on screen.
      expect(spaceToCanvas({ x: 0.2, y: 0 }, size, view).x).toBeLessThan(w / 2);
    }
  });

  it('clips a string to the screen edge (Liang–Barsky)', () => {
    const rect = { x0: 0, y0: 0, x1: 100, y1: 100 };
    expect(clipSegment({ x: 10, y: 10 }, { x: 90, y: 90 }, rect)).toEqual([{ x: 10, y: 10 }, { x: 90, y: 90 }]);
    const c = clipSegment({ x: -50, y: 50 }, { x: 50, y: 50 }, rect)!;
    expect(c[0]).toEqual({ x: 0, y: 50 });
    expect(c[1]).toEqual({ x: 50, y: 50 });
    expect(clipSegment({ x: -50, y: -10 }, { x: 150, y: -10 }, rect)).toBeNull();
  });
});
