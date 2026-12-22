/**
 * Upright phones show the whole camera image across the screen's width (tracking/coords.ts, viewTransform), so
 * there is room above and below it: the page's Memphis background (indigo or Paper), where the logo, messages,
 * controls and confetti go (app.css, .upright-fit), not black bars. This draws the image's edge there: an outline.
 */
import type { ViewTransform } from '../tracking/coords';
import type { CanvasTheme } from './theme';

/** Room above and below the image, in canvas pixels (0 when the image covers the screen). */
export function bandHeights(view: ViewTransform, canvasHeight: number): { top: number; bottom: number } {
  return { top: Math.max(0, view.offsetY), bottom: Math.max(0, canvasHeight - (view.offsetY + view.drawHeight)) };
}

export function drawBands(ctx: CanvasRenderingContext2D, view: ViewTransform, theme: CanvasTheme, dpr: number): void {
  const { width, height } = ctx.canvas;
  const bands = bandHeights(view, height);
  if (bands.top < dpr && bands.bottom < dpr) return;
  ctx.save();
  ctx.strokeStyle = theme.mode === 'dark' ? theme.muted : theme.memphisInk;
  ctx.lineWidth = 2 * dpr;
  ctx.beginPath();
  if (bands.top >= dpr) {
    ctx.moveTo(0, bands.top - dpr);
    ctx.lineTo(width, bands.top - dpr);
  }
  if (bands.bottom >= dpr) {
    ctx.moveTo(0, height - bands.bottom + dpr);
    ctx.lineTo(width, height - bands.bottom + dpr);
  }
  ctx.stroke();
  ctx.restore();
}
