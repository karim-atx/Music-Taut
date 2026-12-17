import type { Point3, SourceInfo } from './types';

/**
 * How the camera image is placed on the screen canvas: scaled to cover it
 * (like CSS object-fit: cover), centred, and optionally mirrored.
 * The video layer and the landmark overlay both use this, so they line up.
 */
export interface ViewTransform {
  /** Size of the scaled image in canvas pixels. */
  drawWidth: number;
  drawHeight: number;
  /** Top-left of the scaled image in canvas pixels (can be negative: cropped). */
  offsetX: number;
  offsetY: number;
  mirrored: boolean;
}

export function coverTransform(
  source: Pick<SourceInfo, 'width' | 'height' | 'mirrored'>,
  canvasWidth: number,
  canvasHeight: number,
): ViewTransform {
  const scale = Math.max(canvasWidth / source.width, canvasHeight / source.height);
  const drawWidth = source.width * scale;
  const drawHeight = source.height * scale;
  return {
    drawWidth,
    drawHeight,
    offsetX: (canvasWidth - drawWidth) / 2,
    offsetY: (canvasHeight - drawHeight) / 2,
    mirrored: source.mirrored,
  };
}

/** Converts a normalised landmark (unmirrored image space) to canvas pixels. */
export function toCanvas(p: Pick<Point3, 'x' | 'y'>, view: ViewTransform): { x: number; y: number } {
  const nx = view.mirrored ? 1 - p.x : p.x;
  return {
    x: view.offsetX + nx * view.drawWidth,
    y: view.offsetY + p.y * view.drawHeight,
  };
}
