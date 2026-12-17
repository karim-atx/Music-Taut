/**
 * The pick dot (PLAN.md, Visuals: Hand tracking overlay): a small glowing dot
 * on the fingertip of a pointing hand, so the player knows it is ready to
 * pluck. Memphis style: a sun-yellow dot with an ink outline and a soft glow.
 * Steady (no pulsing), so it suits reduced motion as it is.
 */
import type { CanvasTheme } from './theme';

export interface PickDot {
  /** Canvas pixels. */
  x: number;
  y: number;
  alpha: number;
}

/** Memphis sun (PLAN.md colours). */
export const PICK_COLOUR = '#FFC93C';

export function drawPickDots(ctx: CanvasRenderingContext2D, dots: readonly PickDot[], theme: CanvasTheme, dpr: number): void {
  ctx.save();
  for (const d of dots) {
    const r = 6 * dpr;
    // Soft glow.
    const g = ctx.createRadialGradient(d.x, d.y, r * 0.5, d.x, d.y, r * 2.6);
    g.addColorStop(0, 'rgba(255, 201, 60, 0.55)');
    g.addColorStop(1, 'rgba(255, 201, 60, 0)');
    ctx.globalAlpha = d.alpha;
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(d.x, d.y, r * 2.6, 0, Math.PI * 2);
    ctx.fill();
    // The dot.
    ctx.fillStyle = PICK_COLOUR;
    ctx.strokeStyle = theme.memphisInk;
    ctx.lineWidth = 2 * dpr;
    ctx.beginPath();
    ctx.arc(d.x, d.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}
