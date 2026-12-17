import { describe, expect, it } from 'vitest';
import { RENDER_PREDICT, RenderPredictor } from '../../src/tracking/renderPredict';
import { OPEN_HAND, placed } from '../helpers/synthetic';
import { LM } from '../../src/tracking/types';

const W = LM.WRIST;
const x0 = OPEN_HAND.landmarks[W]!.x;
const at = (x: number) => placed(OPEN_HAND, x, OPEN_HAND.landmarks[W]!.y);
const wx = (h: { landmarks: { x: number }[] }) => h.landmarks[W]!.x;

describe('drawing hands between detections', () => {
  it('moves smoothly between detections at screen rate, never more than 100 ms ahead of the newest detection', () => {
    const p = new RenderPredictor();
    // A hand moving right at 0.5 widths per second, detected every 75 ms (13 per second), drawn every 16.7 ms.
    const speed = 0.5 / 1000;
    let drawn: number[] = [];
    let det = 0;
    for (let now = 0; now <= 1500; now += 16.7) {
      while (det * 75 <= now - 90) {
        // Results arrive 90 ms after their camera time (detection delay).
        const t = det * 75;
        p.observe(1, at(x0 + speed * t), t);
        p.keep([1]);
        det++;
      }
      if (det > 0) drawn.push(wx(p.draw(1, at(0), now)));
    }
    drawn = drawn.slice(20);
    const steps = drawn.slice(1).map((x, i) => x - drawn[i]!);
    // Every screen frame moves forward (no holds, no jumps back)…
    expect(Math.min(...steps)).toBeGreaterThan(0);
    // …and no single frame jumps much more than the hand moves in one frame (smooth, not stepwise).
    const perFrame = speed * 16.7;
    expect(Math.max(...steps)).toBeLessThan(perFrame * 3);
    // Without prediction the drawing would step 75 ms of motion at once, every 4–5 frames.
    expect(speed * 75).toBeGreaterThan(perFrame * 4);
  });

  it('a hand that stops overshoots by at most v·τ, then settles where it is', () => {
    const p = new RenderPredictor();
    const speed = 0.8 / 1000;
    for (let t = 0; t <= 300; t += 75) {
      p.observe(1, at(x0 + speed * t), t);
      p.keep([1]);
    }
    const stopX = x0 + speed * 300;
    // Drawn long after the last detection: capped at 100 ms ahead, decayed.
    const far = wx(p.draw(1, at(0), 2000));
    expect(far - stopX).toBeLessThanOrEqual(speed * RENDER_PREDICT.decayMs + 1e-9);
    expect(far - stopX).toBeGreaterThan(0);
    // The hand stopped: the next detections show it still; the drawing glides back and settles.
    for (let t = 375; t <= 900; t += 75) {
      p.observe(1, at(stopX), t);
      p.keep([1]);
    }
    // (Screen time runs on from the last drawing, at 2000 ms.)
    expect(Math.abs(wx(p.draw(1, at(0), 2600)) - stopX)).toBeLessThan(1e-4);
  });

  it('a new detection never makes the drawing jump: it glides to it', () => {
    const p = new RenderPredictor();
    p.observe(1, at(0.3), 0);
    p.keep([1]);
    p.observe(1, at(0.3), 75);
    p.keep([1]);
    const before = wx(p.draw(1, at(0), 160));
    // The hand jumped 0.1 (a fast move between frames).
    p.observe(1, at(0.4), 150);
    p.keep([1]);
    const right = wx(p.draw(1, at(0), 160));
    expect(Math.abs(right - before)).toBeLessThan(1e-9);
    const later = wx(p.draw(1, at(0), 160 + 4 * RENDER_PREDICT.blendMs));
    expect(later).toBeGreaterThan(0.39);
  });

  it('a hand not seen again is forgotten; a gap restarts it without a velocity', () => {
    const p = new RenderPredictor();
    p.observe(1, at(0.3), 0);
    p.observe(1, at(0.35), 75);
    p.keep([2]);
    expect(wx(p.draw(1, at(0.5), 100))).toBeCloseTo(0.5, 9); // forgotten: drawn as given
    p.observe(3, at(0.3), 0);
    p.observe(3, at(0.5), 1000); // a long gap: no velocity from it
    expect(wx(p.draw(3, at(0), 1050))).toBeCloseTo(0.5, 9);
  });
});
