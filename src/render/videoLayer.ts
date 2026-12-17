import type { ViewTransform } from '../tracking/coords';
import type { CanvasTheme } from './theme';

/**
 * The camera image, mirrored (if set), dimmed and slightly desaturated in dark
 * mode, or under a pale wash in light mode (PLAN.md, Camera treatment).
 *
 * Performance: the desaturate filter and the wash are applied once per camera
 * frame, at the camera's own resolution (e.g. 1280×720), into a small canvas.
 * Each screen frame then only scales that canvas onto the stage. Running
 * `ctx.filter = 'saturate(…)'` on the full stage (up to 2× device pixels,
 * e.g. 2880×1800) every screen frame cost ~2.4× more in measurements.
 */
export class VideoLayer {
  private readonly frame = document.createElement('canvas');
  private readonly frameCtx = this.frame.getContext('2d', { alpha: false })!;
  private dirty = true;
  private lastWash = '';

  /** Call when the camera has a new frame. */
  markDirty(): void {
    this.dirty = true;
  }

  draw(ctx: CanvasRenderingContext2D, video: HTMLVideoElement | null, view: ViewTransform, theme: CanvasTheme): void {
    const { width, height } = ctx.canvas;
    ctx.fillStyle = theme.background;
    ctx.fillRect(0, 0, width, height);
    if (!video || video.readyState < 2 || video.videoWidth === 0) return;

    if (this.dirty || this.lastWash !== theme.cameraWash) this.prepare(video, theme);

    ctx.save();
    if (view.mirrored) {
      ctx.translate(width, 0);
      ctx.scale(-1, 1);
      // Mirror around the canvas centre: the image's left edge lands at width - offsetX - drawWidth.
      ctx.drawImage(this.frame, width - view.offsetX - view.drawWidth, view.offsetY, view.drawWidth, view.drawHeight);
    } else {
      ctx.drawImage(this.frame, view.offsetX, view.offsetY, view.drawWidth, view.drawHeight);
    }
    ctx.restore();
  }

  private prepare(video: HTMLVideoElement, theme: CanvasTheme): void {
    const w = video.videoWidth;
    const h = video.videoHeight;
    if (this.frame.width !== w || this.frame.height !== h) {
      this.frame.width = w;
      this.frame.height = h;
    }
    const c = this.frameCtx;
    if ('filter' in c) c.filter = 'saturate(0.6)';
    c.drawImage(video, 0, 0, w, h);
    if ('filter' in c) c.filter = 'none';
    c.fillStyle = theme.cameraWash;
    c.fillRect(0, 0, w, h);
    this.dirty = false;
    this.lastWash = theme.cameraWash;
  }
}
