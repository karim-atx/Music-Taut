/**
 * Camera space: the coordinates strings and gestures live in. Pure.
 *
 * MediaPipe gives landmarks normalised to the image (0..1 across, 0..1 down).
 * Those numbers change meaning when the image size changes, for example when
 * a phone rotates and the camera switches between 1280×720 and 720×1280.
 * Camera space is centred on the image and measured in units of the image's
 * shorter side, so the same spot in the room keeps the same coordinates in
 * either orientation, and a circle stays a circle.
 *
 *   x = (u − 0.5) × width / short side,   y = (v − 0.5) × height / short side
 *
 * Distances in camera space compare fairly across both axes, which pluck
 * speeds and string lengths need. Pitch uses length ÷ palm length, both in
 * camera space, so it does not depend on the image size at all.
 */
import { toCanvas, type ViewTransform } from './coords';
import type { Point3, SourceInfo } from './types';

export interface Pt {
  x: number;
  y: number;
}

type Size = Pick<SourceInfo, 'width' | 'height'>;

export function toSpace(p: Pick<Point3, 'x' | 'y'>, size: Size): Pt {
  const s = Math.min(size.width, size.height);
  return { x: ((p.x - 0.5) * size.width) / s, y: ((p.y - 0.5) * size.height) / s };
}

export function fromSpace(p: Pt, size: Size): Pt {
  const s = Math.min(size.width, size.height);
  return { x: 0.5 + (p.x * s) / size.width, y: 0.5 + (p.y * s) / size.height };
}

/** Camera space to canvas pixels, through the same transform the video uses. */
export function spaceToCanvas(p: Pt, size: Size, view: ViewTransform): Pt {
  return toCanvas(fromSpace(p, size), view);
}

/** Canvas pixels to camera space (for taps and clicks). */
export function canvasToSpace(p: Pt, size: Size, view: ViewTransform): Pt {
  const nx = (p.x - view.offsetX) / view.drawWidth;
  const ny = (p.y - view.offsetY) / view.drawHeight;
  return toSpace({ x: view.mirrored ? 1 - nx : nx, y: ny }, size);
}

export const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Clips the segment a–b to the rectangle; returns null if it is entirely
 * outside. Used to keep strings visible after the phone rotates.
 */
export function clipSegment(a: Pt, b: Pt, rect: { x0: number; y0: number; x1: number; y1: number }): [Pt, Pt] | null {
  // Liang–Barsky.
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let t0 = 0;
  let t1 = 1;
  const edges: [number, number][] = [
    [-dx, a.x - rect.x0],
    [dx, rect.x1 - a.x],
    [-dy, a.y - rect.y0],
    [dy, rect.y1 - a.y],
  ];
  for (const [p, q] of edges) {
    if (p === 0) {
      if (q < 0) return null;
      continue;
    }
    const r = q / p;
    if (p < 0) t0 = Math.max(t0, r);
    else t1 = Math.min(t1, r);
    if (t0 > t1) return null;
  }
  return [
    { x: a.x + t0 * dx, y: a.y + t0 * dy },
    { x: a.x + t1 * dx, y: a.y + t1 * dy },
  ];
}
