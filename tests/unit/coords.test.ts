import { describe, expect, it } from 'vitest';
import { coverTransform, toCanvas } from '../../src/tracking/coords';

describe('coverTransform', () => {
  it('fills a same-shaped canvas exactly', () => {
    const v = coverTransform({ width: 1280, height: 720, mirrored: false }, 640, 360);
    expect(v).toEqual({ drawWidth: 640, drawHeight: 360, offsetX: 0, offsetY: 0, mirrored: false });
  });

  it('crops the sides of a landscape camera on a portrait screen', () => {
    const v = coverTransform({ width: 1280, height: 720, mirrored: true }, 360, 720);
    expect(v.drawHeight).toBe(720);
    expect(v.drawWidth).toBe(1280);
    expect(v.offsetX).toBe(-460);
    expect(v.offsetY).toBe(0);
  });
});

describe('toCanvas', () => {
  const plain = coverTransform({ width: 1280, height: 720, mirrored: false }, 1280, 720);
  const mirrored = coverTransform({ width: 1280, height: 720, mirrored: true }, 1280, 720);

  it('maps normalised points to pixels', () => {
    expect(toCanvas({ x: 0.25, y: 0.5 }, plain)).toEqual({ x: 320, y: 360 });
  });

  it('flips x when mirrored, so landmarks follow the mirrored video', () => {
    expect(toCanvas({ x: 0.25, y: 0.5 }, mirrored)).toEqual({ x: 960, y: 360 });
  });

  it('applies the crop offset', () => {
    const v = coverTransform({ width: 1280, height: 720, mirrored: false }, 360, 720);
    expect(toCanvas({ x: 0.5, y: 0.5 }, v)).toEqual({ x: 180, y: 360 });
  });
});
