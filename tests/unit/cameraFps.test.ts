import { describe, expect, it } from 'vitest';
import { shouldStartLower } from '../../src/camera/camera';
import { CameraFpsHint } from '../../src/tracking/cameraFpsHint';

/** Feeds camera frames at `fps` from `from` to `to` ms, calling update every 16 ms; returns the last result. */
function run(hint: CameraFpsHint, fps: number, from: number, to: number): boolean {
  let shown = false;
  let next = from;
  for (let t = from; t < to; t += 16) {
    while (next <= t) {
      hint.frame(next);
      next += 1000 / fps;
    }
    shown = hint.update(t);
  }
  return shown;
}

describe('camera slowing down hint', () => {
  it('shows after 3 s under 15 fps', () => {
    const hint = new CameraFpsHint();
    expect(run(hint, 8, 0, 2500)).toBe(false);
    expect(run(hint, 8, 2500, 4500)).toBe(true);
  });

  it('never shows at 30 fps or 20 fps', () => {
    expect(run(new CameraFpsHint(), 30, 0, 10000)).toBe(false);
    expect(run(new CameraFpsHint(), 20, 0, 10000)).toBe(false);
  });

  it('does not show for a short dip', () => {
    const hint = new CameraFpsHint();
    run(hint, 30, 0, 2000);
    run(hint, 5, 2000, 4000);
    expect(run(hint, 30, 4000, 8000)).toBe(false);
  });

  it('goes away 2 s after the camera is back to 15 fps or more', () => {
    const hint = new CameraFpsHint();
    expect(run(hint, 8, 0, 5000)).toBe(true);
    expect(run(hint, 30, 5000, 7000)).toBe(true);
    expect(run(hint, 30, 7000, 9000)).toBe(false);
  });

  it('shows when the camera stops delivering frames altogether', () => {
    const hint = new CameraFpsHint();
    run(hint, 30, 0, 1000);
    expect(run(hint, 0.001, 1000, 6000)).toBe(true);
  });
});

describe('startup resolution choice', () => {
  it('switches down from 1280×720 when the camera delivers under 15 fps there', () => {
    expect(shouldStartLower(8)).toBe(true);
    expect(shouldStartLower(10)).toBe(true);
    expect(shouldStartLower(14.9)).toBe(true);
  });

  it('keeps 1280×720 at 15 fps or more, and when nothing could be measured', () => {
    expect(shouldStartLower(15)).toBe(false);
    expect(shouldStartLower(30)).toBe(false);
    expect(shouldStartLower(0)).toBe(false);
  });
});
