/**
 * The pinch ring (PLAN.md, Visuals: Hand tracking overlay): while a finger's
 * pinch score builds up but has not triggered yet, a small ring at the pinch
 * point fills in the colour of the instrument it would make. When the pinch
 * triggers, one short pulse. Subtle, Memphis style: an ink track and a thick
 * coloured arc. The fingertip the app thinks is pinching gets a small dot in
 * the same colour (recognition audit), so a misread finger can be corrected
 * before the string is made.
 *
 * Round 3 (QA-2 F7), what the player sees through a pinch:
 * - building: the ring fills as the fingers close (continuously, from how
 *   close they are), so the player sees how near the pinch is;
 * - holding: a full ring at the pinch point, in the instrument's colour;
 * - letting go: the ring turns dashed and empties over the release time (the
 *   dashes turn slowly unless reduced motion is on), so a release that was
 *   not meant can be caught by closing the fingers again.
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
  /** Smaller for small hands (`ringScale`), so a ring never hides the fingers or a short string. */
  scale?: number;
  /** The fingertip being read as pinching, canvas pixels. */
  tip?: { x: number; y: number };
  /** building (default): filling up to a pinch; holding: pinched; slipping: letting go (fill = time left). */
  state?: 'building' | 'holding' | 'slipping';
}

export interface PinchPulse {
  x: number;
  y: number;
  colour: string;
  scale?: number;
  /** ms since the pinch triggered. */
  age: number;
}

export const PULSE_MS = 280;

/** Size of a hand's ring and dot, 0.5 to 1: full from a hand 110 CSS pixels long. */
export const ringScale = (handCssPx: number): number => Math.min(1, Math.max(0.5, handCssPx / 110));

export function drawPinchRings(
  ctx: CanvasRenderingContext2D,
  rings: readonly PinchRing[],
  pulses: readonly PinchPulse[],
  theme: CanvasTheme,
  pixelRatio: number,
  reducedMotion: boolean,
  now = 0,
): void {
  ctx.save();
  ctx.lineCap = 'round';
  for (const ring of rings) {
    const dpr = pixelRatio * (ring.scale ?? 1);
    const r = 11 * dpr;
    if (ring.state === 'holding' || ring.state === 'slipping') {
      drawHeld(ctx, ring, r, theme, dpr, reducedMotion, now);
      continue;
    }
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
    const dpr = pixelRatio * (p.scale ?? 1);
    const r = 11 * dpr;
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

/** A held pinch: a full ring with an ink outline; letting go, a dashed ring that empties as the release comes. */
function drawHeld(ctx: CanvasRenderingContext2D, ring: PinchRing, r: number, theme: CanvasTheme, dpr: number, reducedMotion: boolean, now: number): void {
  const slipping = ring.state === 'slipping';
  ctx.save();
  ctx.globalAlpha = ring.alpha;
  ctx.strokeStyle = theme.memphisInk;
  ctx.lineWidth = 1.5 * dpr;
  ctx.beginPath();
  ctx.arc(ring.x, ring.y, r + 3 * dpr, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = ring.colour;
  ctx.lineWidth = 3.5 * dpr;
  if (slipping) {
    ctx.setLineDash([4 * dpr, 4 * dpr]);
    ctx.lineDashOffset = reducedMotion ? 0 : -(now / 40) % (8 * dpr);
    ctx.beginPath();
    ctx.arc(ring.x, ring.y, r, -Math.PI / 2, -Math.PI / 2 + Math.max(0.02, ring.fill) * Math.PI * 2);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.arc(ring.x, ring.y, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}
