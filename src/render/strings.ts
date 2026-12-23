/**
 * Draws the strings (PLAN.md, Visuals: How a string is drawn): four stacked
 * layers following the same moving curve — bloom, glow, colour and a
 * white-hot core (no core in light mode). The bloom brightens with the
 * string's swing, so a pluck flares and fades with the sound.
 *
 * Round 3: an end whose hand let go (or was lost) while the string is live
 * slips for the re-grab grace: its anchor blinks softly with a ring that
 * empties until the end pins, so the player can pinch there again to keep
 * stretching (with reduced motion the ring does not blink).
 */
import type { Vibration } from '../model/vibration';
import type { Pt } from '../tracking/space';
import type { CanvasTheme } from './theme';

export interface DrawableString {
  /** Ends in canvas pixels (already clipped to the screen). */
  a: Pt;
  b: Pt;
  colour: string;
  /** 0..1: fades a string in or out. */
  alpha: number;
  /** Small note label, e.g. "A3". */
  label: string;
  vibration: Vibration | null;
  /** Being stretched: drawn a little lighter, no vibration. */
  live: boolean;
  /** An end slipping (its hand let go): the share of the re-grab time left, 1 → 0. */
  slipA?: number | null;
  slipB?: number | null;
}

const SEGMENTS = 28;
const CORE = '#FFF8E7';

/** Largest sideways swing in CSS pixels (scaled down with reduced motion). */
export function maxSwing(lengthPx: number, reducedMotion: boolean): number {
  return Math.min(36, lengthPx * 0.07) * (reducedMotion ? 0.35 : 1);
}

function path(ctx: CanvasRenderingContext2D, pts: Pt[]): void {
  ctx.beginPath();
  ctx.moveTo(pts[0]!.x, pts[0]!.y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i]!.x, pts[i]!.y);
}

export function drawStrings(
  ctx: CanvasRenderingContext2D,
  strings: readonly DrawableString[],
  theme: CanvasTheme,
  dpr: number,
  now: number,
  reducedMotion: boolean,
  /** Bloom and glow layers (off on the low capability tier: shadow blur is costly on phones). */
  glow = true,
  /** A dark edge under the strings and note names, in this colour (saved videos: the picture is not darkened there). */
  edge: string | null = null,
): void {
  const dark = theme.mode === 'dark';
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const s of strings) {
    const dx = s.b.x - s.a.x;
    const dy = s.b.y - s.a.y;
    const len = Math.hypot(dx, dy);
    if (len < 1) continue;
    const nx = -dy / len;
    const ny = dx / len;
    const swing = maxSwing(len / dpr, reducedMotion) * dpr;
    const pts: Pt[] = [];
    for (let i = 0; i <= SEGMENTS; i++) {
      const x = i / SEGMENTS;
      const off = s.vibration && !s.live ? s.vibration.offset(x, now) * swing : 0;
      pts.push({ x: s.a.x + dx * x + nx * off, y: s.a.y + dy * x + ny * off });
    }
    const amp = s.vibration && !s.live ? s.vibration.amplitude(now) : 0;
    const base = s.alpha * (s.live ? 0.8 : 1);

    if (edge) {
      ctx.strokeStyle = edge;
      ctx.globalAlpha = base * 0.75;
      ctx.lineWidth = 6.5 * dpr;
      path(ctx, pts);
      ctx.stroke();
    }
    ctx.strokeStyle = s.colour;
    if (glow) {
      // Bloom: wide haze; brighter while the string swings.
      ctx.shadowColor = s.colour;
      ctx.globalAlpha = base * (dark ? 0.16 + 0.45 * amp : 0.08 + 0.25 * amp);
      ctx.lineWidth = 16 * dpr;
      ctx.shadowBlur = (dark ? 11 : 7) * dpr;
      path(ctx, pts);
      ctx.stroke();
      // Glow: tight halo.
      ctx.globalAlpha = base * (dark ? 0.55 : 0.35);
      ctx.lineWidth = 5 * dpr;
      ctx.shadowBlur = (dark ? 2.6 : 1.6) * dpr;
      path(ctx, pts);
      ctx.stroke();
      ctx.shadowBlur = 0;
    } else {
      // Low tier: one soft halo, no shadow blur.
      ctx.globalAlpha = base * (dark ? 0.3 + 0.4 * amp : 0.2 + 0.2 * amp);
      ctx.lineWidth = 7 * dpr;
      path(ctx, pts);
      ctx.stroke();
    }
    // Colour.
    ctx.globalAlpha = base;
    ctx.lineWidth = 2.2 * dpr;
    path(ctx, pts);
    ctx.stroke();
    // Core (dark mode only).
    if (dark) {
      ctx.strokeStyle = CORE;
      ctx.lineWidth = 0.9 * dpr;
      path(ctx, pts);
      ctx.stroke();
    }
    // Slipping ends: a soft blink and a ring that empties until the end pins.
    for (const [p, left] of [[s.a, s.slipA], [s.b, s.slipB]] as const) {
      if (left === null || left === undefined) continue;
      const blink = reducedMotion ? 1 : 0.55 + 0.45 * Math.cos((now / 1000) * Math.PI * 2 * 2.5);
      ctx.globalAlpha = base * blink;
      ctx.strokeStyle = s.colour;
      ctx.lineWidth = 3 * dpr;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 12 * dpr, -Math.PI / 2, -Math.PI / 2 + Math.max(0.02, left) * Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = base * 0.5 * blink;
      ctx.fillStyle = s.colour;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 8 * dpr, 0, Math.PI * 2);
      ctx.fill();
    }
    // Anchors: a glowing dot with a white centre.
    for (const p of [s.a, s.b]) {
      ctx.globalAlpha = base;
      ctx.fillStyle = s.colour;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 4.5 * dpr, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = dark ? CORE : theme.background;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 1.8 * dpr, 0, Math.PI * 2);
      ctx.fill();
    }
    // Note name, small, beside the middle of the string (on the upper side).
    const mid = pts[SEGMENTS >> 1]!;
    const side = ny < 0 ? 1 : -1;
    ctx.globalAlpha = base;
    ctx.font = `500 ${11 * dpr}px "JetBrains Mono", ui-monospace, monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (edge) {
      ctx.strokeStyle = edge;
      ctx.lineWidth = 4 * dpr;
      ctx.strokeText(s.label, mid.x + nx * side * 16 * dpr, mid.y + ny * side * 16 * dpr);
    }
    ctx.fillStyle = dark ? theme.ink : theme.memphisInk;
    ctx.fillText(s.label, mid.x + nx * side * 16 * dpr, mid.y + ny * side * 16 * dpr);
  }
  ctx.restore();
}
