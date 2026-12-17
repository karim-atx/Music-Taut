/**
 * "Your camera is slowing down — try more light" hint. Pure logic.
 *
 * Many webcams lower their frame rate on their own in dim light (longer
 * exposures). If the camera delivers fewer than 15 frames per second for
 * 3 seconds, Taut shows a hint; it goes away after 2 seconds at 15 or more.
 */
export interface CameraFpsHintOptions {
  minFps: number;
  showAfterMs: number;
  hideAfterMs: number;
}

export const DEFAULT_CAMERA_FPS_HINT: CameraFpsHintOptions = { minFps: 15, showAfterMs: 3000, hideAfterMs: 2000 };

export class CameraFpsHint {
  private readonly opts: CameraFpsHintOptions;
  private frames: number[] = [];
  private slowSince: number | null = null;
  private okSince: number | null = null;
  private shown = false;

  constructor(options: Partial<CameraFpsHintOptions> = {}) {
    this.opts = { ...DEFAULT_CAMERA_FPS_HINT, ...options };
  }

  get visible(): boolean {
    return this.shown;
  }

  reset(): void {
    this.frames = [];
    this.slowSince = null;
    this.okSince = null;
    this.shown = false;
  }

  /** Call on every new camera frame. */
  frame(nowMs: number): void {
    this.frames.push(nowMs);
  }

  /** Call regularly (for example every screen frame); returns whether the hint should show. */
  update(nowMs: number): boolean {
    while (this.frames.length > 0 && nowMs - this.frames[0]! > 1000) this.frames.shift();
    const first = this.frames[0];
    // Need a full second of history before judging.
    if (first === undefined && this.slowSince === null) this.slowSince = nowMs;
    const fps = this.frames.length;
    if (fps < this.opts.minFps) {
      this.okSince = null;
      this.slowSince ??= nowMs;
      if (nowMs - this.slowSince >= this.opts.showAfterMs) this.shown = true;
    } else {
      this.slowSince = null;
      if (this.shown) {
        this.okSince ??= nowMs;
        if (nowMs - this.okSince >= this.opts.hideAfterMs) this.shown = false;
      }
    }
    return this.shown;
  }
}
