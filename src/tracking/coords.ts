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

/**
 * The app's one transform from the camera image to the screen (PLAN.md, Phones and tablets).
 * - Upright screens (taller than wide, e.g. a phone held upright): the image fits the screen's width, so none of its
 *   sides is cut off and both hands fit; the space above and below shows the background, where the logo, messages
 *   and controls go. If the image is taller than the screen (rare), its top and bottom are cut instead.
 * - Other screens (laptops, phones sideways): it covers the screen, as before.
 * Video, hands, strings, tags, taps, plucks and the gesture pipeline all use this, so they line up.
 */
export function viewTransform(
  source: Pick<SourceInfo, 'width' | 'height' | 'mirrored'>,
  canvasWidth: number,
  canvasHeight: number,
): ViewTransform {
  if (canvasHeight <= canvasWidth) return coverTransform(source, canvasWidth, canvasHeight);
  const scale = canvasWidth / source.width;
  const drawHeight = source.height * scale;
  return { drawWidth: canvasWidth, drawHeight, offsetX: 0, offsetY: (canvasHeight - drawHeight) / 2, mirrored: source.mirrored };
}

/** How much of the camera image is on screen (0–1), e.g. 0.82 when cover crops 18% of its width. */
export function visibleShare(view: ViewTransform, canvasWidth: number, canvasHeight: number): number {
  const w = Math.min(view.offsetX + view.drawWidth, canvasWidth) - Math.max(view.offsetX, 0);
  const h = Math.min(view.offsetY + view.drawHeight, canvasHeight) - Math.max(view.offsetY, 0);
  return Math.max(0, w / view.drawWidth) * Math.max(0, h / view.drawHeight);
}

/** Converts a normalised landmark (unmirrored image space) to canvas pixels. */
export function toCanvas(p: Pick<Point3, 'x' | 'y'>, view: ViewTransform): { x: number; y: number } {
  const nx = view.mirrored ? 1 - p.x : p.x;
  return {
    x: view.offsetX + nx * view.drawWidth,
    y: view.offsetY + p.y * view.drawHeight,
  };
}
