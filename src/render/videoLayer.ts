import type { ViewTransform } from '../tracking/coords';
import type { CanvasTheme } from './theme';

/**
 * Draws the camera image mirrored (if set), dimmed and slightly desaturated in
 * dark mode, or under a pale wash in light mode (PLAN.md, Camera treatment).
 */
export function drawVideoLayer(
  ctx: CanvasRenderingContext2D,
  video: HTMLVideoElement | null,
  view: ViewTransform,
  theme: CanvasTheme,
): void {
  const { width, height } = ctx.canvas;
  ctx.fillStyle = theme.background;
  ctx.fillRect(0, 0, width, height);
  if (!video || video.readyState < 2) return;

  ctx.save();
  if ('filter' in ctx) ctx.filter = 'saturate(0.6)';
  if (view.mirrored) {
    ctx.translate(width, 0);
    ctx.scale(-1, 1);
    // Mirror around the canvas centre: the image's left edge lands at width - offsetX - drawWidth.
    ctx.drawImage(video, width - view.offsetX - view.drawWidth, view.offsetY, view.drawWidth, view.drawHeight);
  } else {
    ctx.drawImage(video, view.offsetX, view.offsetY, view.drawWidth, view.drawHeight);
  }
  ctx.restore();

  ctx.fillStyle = theme.cameraWash;
  ctx.fillRect(0, 0, width, height);
}
