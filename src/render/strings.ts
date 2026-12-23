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
 *
 * A playing style draws the same layers on one, two or three lines (styleLines.ts); the bloom is drawn once.
 */
import type { Vibration } from '../model/vibration';
import type { StyleId } from '../model/styles';
import type { Pt } from '../tracking/space';
import { styleLook } from './styleLines';
import type { CanvasTheme } from './theme';

export interface DrawableString {
  /** Ends in canvas pixels (already clipped to the screen). */
  a: Pt;
  b: Pt;
  colour: string;
  /** Playing style: how many lines, and how they move. */
  style: StyleId;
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
  /** Selected: open rings at its ends (drag to re-tune) and a grip at its middle (drag to move). */
  selected?: boolean;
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
    const amp = s.vibration && !s.live ? s.vibration.amplitude(now) : 0;
    const look = styleLook(s.style, now, amp, reducedMotion);
    /** The string's curve, moved sideways by `offset` (CSS pixels). */
    const curve = (offset: (x: number) => number): Pt[] => {
      const out: Pt[] = [];
      // A fine shiver needs more points than a plain curve.
      const n = s.style === 'tremolo' ? SEGMENTS * 4 : SEGMENTS;
      for (let i = 0; i <= n; i++) {
        const x = i / n;
        const off = (s.vibration && !s.live ? s.vibration.offset(x, now) * swing * look.swing(x) : 0) + offset(x) * dpr;
        out.push({ x: s.a.x + dx * x + nx * off, y: s.a.y + dy * x + ny * off });
      }
      return out;
    };
    const centre = curve(() => 0);
    const lines = look.lines.map((l) => ({ pts: curve(l.offset), alpha: l.alpha }));
    const base = s.alpha * (s.live ? 0.8 : 1);

    ctx.strokeStyle = s.colour;
    if (glow) {
      // Bloom: wide haze; brighter while the string swings.
      ctx.shadowColor = s.colour;
      ctx.globalAlpha = base * Math.min(1, (dark ? 0.16 + 0.45 * amp : 0.08 + 0.25 * amp) + look.bloom);
      ctx.lineWidth = 16 * dpr;
      ctx.shadowBlur = (dark ? 11 : 7) * dpr;
      path(ctx, centre);
      ctx.stroke();
      // Glow: tight halo.
      ctx.lineWidth = 5 * dpr * look.width;
      ctx.shadowBlur = (dark ? 2.6 : 1.6) * dpr;
      for (const l of lines) {
        ctx.globalAlpha = base * l.alpha * (dark ? 0.55 : 0.35);
        path(ctx, l.pts);
        ctx.stroke();
      }
      ctx.shadowBlur = 0;
    } else {
      // Low tier: one soft halo, no shadow blur.
      ctx.globalAlpha = base * Math.min(1, (dark ? 0.3 + 0.4 * amp : 0.2 + 0.2 * amp) + look.bloom);
      ctx.lineWidth = 7 * dpr * (lines.length > 1 ? 1.8 : look.width);
      path(ctx, centre);
      ctx.stroke();
    }
    for (const l of lines) {
      // Colour.
      ctx.strokeStyle = s.colour;
      ctx.globalAlpha = base * l.alpha;
      ctx.lineWidth = 2.2 * dpr * look.width;
      path(ctx, l.pts);
      ctx.stroke();
      // Core (dark mode only).
      if (dark) {
        ctx.strokeStyle = CORE;
        ctx.lineWidth = 0.9 * dpr * look.width;
        path(ctx, l.pts);
        ctx.stroke();
      }
    }
    if (look.midpoint) {
      // Harmonic: the point a player touches; it stays still while the rest swings.
      ctx.globalAlpha = base;
      ctx.fillStyle = dark ? CORE : theme.background;
      ctx.strokeStyle = s.colour;
      ctx.lineWidth = 1.6 * dpr;
      ctx.beginPath();
      ctx.arc((s.a.x + s.b.x) / 2, (s.a.y + s.b.y) / 2, 3.4 * dpr, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    if (s.selected) {
      ctx.globalAlpha = s.alpha;
      ctx.strokeStyle = theme.ink;
      ctx.lineWidth = 2 * dpr;
      for (const p of [s.a, s.b]) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 10 * dpr, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.fillStyle = theme.ink;
      for (const k of [-1, 0, 1]) {
        ctx.beginPath();
        ctx.arc((s.a.x + s.b.x) / 2 + (dx / len) * k * 7 * dpr, (s.a.y + s.b.y) / 2 + (dy / len) * k * 7 * dpr, 2.4 * dpr, 0, Math.PI * 2);
        ctx.fill();
      }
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
    const mid = centre[centre.length >> 1]!;
    const side = ny < 0 ? 1 : -1;
    ctx.globalAlpha = base;
    ctx.font = `500 ${11 * dpr}px "JetBrains Mono", ui-monospace, monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = dark ? theme.ink : theme.memphisInk;
    ctx.fillText(s.label, mid.x + nx * side * 16 * dpr, mid.y + ny * side * 16 * dpr);
  }
  ctx.restore();
}
