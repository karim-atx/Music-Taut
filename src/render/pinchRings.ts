/**
 * The pinch ring (PLAN.md, Visuals: Hand tracking overlay): while a finger's
 * pinch score builds up but has not triggered yet, a small ring at the pinch
 * point fills in the colour of the instrument it would make. When the pinch
 * triggers, one short pulse. Subtle, Memphis style: an ink track and a thick
 * coloured arc. The fingertip the app thinks is pinching gets a small dot in
 * the same colour (recognition audit), so a misread finger can be corrected
 * before the string is made.
 */
import type { CanvasTheme } from './theme';

export interface PinchRing {
  /** Canvas pixels. */
  x: number;
  y: number;
  /** 0..1 filled. */
  fill: number;
  colour: string;
  alpha: number;
  /** The fingertip being read as pinching, canvas pixels. */
  tip?: { x: number; y: number };
}

export interface PinchPulse {
  x: number;
  y: number;
  colour: string;
  /** ms since the pinch triggered. */
  age: number;
}

export const PULSE_MS = 280;

export function drawPinchRings(
  ctx: CanvasRenderingContext2D,
  rings: readonly PinchRing[],
  pulses: readonly PinchPulse[],
  theme: CanvasTheme,
  dpr: number,
  reducedMotion: boolean,
): void {
  ctx.save();
  ctx.lineCap = 'round';
  const r = 11 * dpr;
  for (const ring of rings) {
    ctx.globalAlpha = ring.alpha * 0.55;
    ctx.strokeStyle = theme.memphisInk;
    ctx.lineWidth = 1.5 * dpr;
    ctx.beginPath();
    ctx.arc(ring.x, ring.y, r, 0, Math.PI * 2);
    ctx.stroke();
    if (ring.fill > 0.01) {
      ctx.globalAlpha = ring.alpha;
      ctx.strokeStyle = ring.colour;
      ctx.lineWidth = 3.5 * dpr;
      ctx.beginPath();
      ctx.arc(ring.x, ring.y, r, -Math.PI / 2, -Math.PI / 2 + ring.fill * Math.PI * 2);
      ctx.stroke();
    }
    if (ring.tip) {
      ctx.globalAlpha = ring.alpha;
      ctx.fillStyle = ring.colour;
      ctx.strokeStyle = theme.memphisInk;
      ctx.lineWidth = 1.5 * dpr;
      ctx.beginPath();
      ctx.arc(ring.tip.x, ring.tip.y, 5.5 * dpr, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }
  for (const p of pulses) {
    const k = Math.min(1, p.age / PULSE_MS);
    const radius = reducedMotion ? r : r * (1 + 0.9 * k);
    ctx.globalAlpha = (1 - k) * 0.9;
    ctx.strokeStyle = p.colour;
    ctx.lineWidth = (3.5 - 2 * k) * dpr;
    ctx.beginPath();
    ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = theme.memphisInk;
    ctx.lineWidth = 1 * dpr;
    ctx.beginPath();
    ctx.arc(p.x, p.y, radius + 3 * dpr, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}
