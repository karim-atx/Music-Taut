/**
 * Draws the strings (PLAN.md, Visuals: How a string is drawn): four stacked
 * layers following the same moving curve — bloom, glow, colour and a
 * white-hot core (no core in light mode). The bloom brightens with the
 * string's sound, so a pluck flares and fades with it. Behind a swinging line,
 * a faint afterimage of where it just was.
 *
 * The effects that belong to a string (StringFx, from stringMotion.ts) are
 * drawn here too, all as plain functions of time; loose particles are
 * drawEffects (particles.ts).
 *
 * Round 3: an end whose hand let go (or was lost) while the string is live
 * slips for the re-grab grace: its anchor blinks softly with a ring that
 * empties until the end pins, so the player can pinch there again to keep
 * stretching (with reduced motion the ring does not blink).
 *
 * A playing style draws the same layers on one, two or three lines (styleLines.ts), each with its own motion; the bloom is drawn once.
 */
import type { Vibration } from '../model/vibration';
import type { StyleId } from '../model/styles';
import type { Pt } from '../tracking/space';
import { leanAt, type Touching } from './feel';
import { drawNoteDial, type NoteDial } from './noteDial';
import { FX_MS, type StringFx } from './stringMotion';
import { styleLook, type StyleLook } from './styleLines';
import { hexToRgb, type CanvasTheme } from './theme';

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
  /** Its short effects (stringMotion.ts). */
  fx?: StringFx | null;
  /** Fingers close to it (feel.ts). */
  touching?: readonly Touching[];
  /** While it is stretched: the notes around its own, instead of the small note name. */
  dial?: NoteDial | null;
  /** The string to play next in a song: lit, with a ring that breathes at its middle. */
  cue?: boolean;
}

const SEGMENTS = 48;
/** A fine shiver needs more points than a plain curve. */
const FINE_SEGMENTS = 112;
const CORE = '#FFF8E7';
/** The afterimage: where the line was this long ago (ms), and how strongly it shows. */
const AFTERIMAGE = [[34, 0.24], [68, 0.12]] as const;
/** A pinned string at rest is never quite dead: its glow breathes, and it drifts by up to a pixel. */
const REST_MS = 4000;

/** One curve in canvas pixels, reused from frame to frame. */
class Curve {
  n = 0;
  readonly x = new Float64Array(FINE_SEGMENTS + 1);
  readonly y = new Float64Array(FINE_SEGMENTS + 1);
}
const centre = new Curve();
const ghost = new Curve();
const lineCurves = [new Curve(), new Curve(), new Curve()];
/** Sideways displacement along a line, in swings. */
const swings = new Float64Array(FINE_SEGMENTS + 1);

/** Largest sideways swing in CSS pixels (scaled down with reduced motion). */
export function maxSwing(lengthPx: number, reducedMotion: boolean): number {
  return Math.min(36, lengthPx * 0.07) * (reducedMotion ? 0.35 : 1);
}

/** How far a string hangs while it is stretched, CSS pixels. */
export function sagOf(lengthPx: number): number {
  return Math.min(11, lengthPx * 0.035);
}

/** 1 → 0 over `ms` since `at`; 0 before and after. */
function fading(now: number, at: number, ms: number): number {
  const u = (now - at) / ms;
  return u >= 0 && u < 1 ? 1 - u : 0;
}

function path(ctx: CanvasRenderingContext2D, c: Curve, from = 0, to = c.n): void {
  ctx.beginPath();
  ctx.moveTo(c.x[from]!, c.y[from]!);
  for (let i = from + 1; i <= to; i++) ctx.lineTo(c.x[i]!, c.y[i]!);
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
    // Across the string, always pointing down the screen: a downward flick pushes it that way.
    const down = dx < 0 ? -1 : 1;
    const nx = (-dy / len) * down;
    const ny = (dx / len) * down;
    const swing = maxSwing(len / dpr, reducedMotion) * dpr;
    const vib = s.live ? null : s.vibration;
    const amp = vib ? vib.amplitude(now) : 0;
    const light = vib ? vib.glow(now) : 0;
    const look = styleLook(s.style, now, amp, reducedMotion, (i) => (vib ? vib.glow(now, i) : 0));
    const fx = s.fx ?? null;
    const n = s.style === 'tremolo' ? FINE_SEGMENTS : SEGMENTS;
    // Hangs a little while it is stretched (straight down, so less the steeper it is).
    const sag = s.live ? sagOf(len / dpr) * (Math.abs(dx) / len) * dpr : 0;
    const rest = s.live || reducedMotion ? 0 : (now / REST_MS) * Math.PI * 2 + s.a.y;
    const wander = rest === 0 || s.style === 'harmonic' ? 0 : 0.8 * Math.sin(rest) * dpr;
    /** A line's curve at time t. */
    const trace = (c: Curve, line: number, t: number): void => {
      c.n = n;
      if (vib) vib.sample(t, line, n, swings);
      const offset = look.lines[line]!.offset;
      for (let i = 0; i <= n; i++) {
        const x = i / n;
        const arch = 4 * x * (1 - x);
        const off = (vib ? swings[i]! * swing : 0) + offset(x) * dpr + arch * wander;
        c.x[i] = s.a.x + dx * x + nx * off;
        c.y[i] = s.a.y + dy * x + ny * off + arch * sag;
        if (!reducedMotion && s.touching) {
          for (const f of s.touching) {
            const k = leanAt(f, x);
            c.x[i]! += f.lean.x * k * dpr;
            c.y[i]! += f.lean.y * k * dpr;
          }
        }
      }
    };
    const count = look.lines.length;
    centre.n = n;
    centre.x.fill(0, 0, n + 1);
    centre.y.fill(0, 0, n + 1);
    for (let l = 0; l < count; l++) {
      const c = lineCurves[l]!;
      trace(c, l, now);
      for (let i = 0; i <= n; i++) {
        centre.x[i]! += c.x[i]! / count;
        centre.y[i]! += c.y[i]! / count;
      }
    }
    // Muted: dims, then comes back.
    const mute = fx ? fading(now, fx.muteAt, FX_MS.mute) : 0;
    // Back after an undo: fades in.
    const back = fx ? 1 - fading(now, fx.backAt, FX_MS.back) : 1;
    const base = s.alpha * (s.live ? 0.8 : 1) * (1 - 0.6 * mute) * back;
    const pin = fx ? fading(now, fx.pinAt, FX_MS.pin) * (reducedMotion ? 0.5 : 1) : 0;
    const bloom = Math.min(1, light + look.bloom + (s.cue ? 0.55 : 0) + 0.5 * pin * pin + (rest === 0 ? 0 : 0.05 + 0.05 * Math.sin(rest)));
    // Deleted: comes apart into ever shorter pieces.
    const fray = fx && fx.frayAt > -Infinity ? Math.min(1, (now - fx.frayAt) / 450) : 0;
    if (fray > 0) ctx.setLineDash([(14 - 11 * fray) * dpr, 20 * fray * dpr]);

    if (edge) {
      ctx.strokeStyle = edge;
      ctx.lineWidth = 6.5 * dpr * (count > 1 ? 0.85 : look.width);
      for (let l = 0; l < count; l++) {
        ctx.globalAlpha = base * look.lines[l]!.alpha * 0.75;
        path(ctx, lineCurves[l]!);
        ctx.stroke();
      }
    }
    ctx.strokeStyle = s.colour;
    if (glow) {
      // Bloom: wide haze; brighter while the string sounds.
      ctx.shadowColor = s.colour;
      ctx.globalAlpha = base * (dark ? 0.16 + 0.45 * bloom : 0.08 + 0.25 * bloom);
      ctx.lineWidth = 16 * dpr;
      ctx.shadowBlur = (dark ? 11 : 7) * dpr;
      path(ctx, centre);
      ctx.stroke();
      // Glow: tight halo.
      ctx.lineWidth = 5 * dpr * look.width;
      ctx.shadowBlur = (dark ? 2.6 : 1.6) * dpr;
      for (let l = 0; l < count; l++) {
        ctx.globalAlpha = base * look.lines[l]!.alpha * (dark ? 0.55 : 0.35);
        path(ctx, lineCurves[l]!);
        ctx.stroke();
      }
      ctx.shadowBlur = 0;
      if (vib && !reducedMotion && fray === 0) {
        // Afterimage, behind the line itself.
        ctx.lineWidth = 2.2 * dpr * look.width;
        for (let l = 0; l < count; l++) {
          const moving = Math.min(1, (vib.amplitude(now, l) * swing) / (6 * dpr));
          if (moving < 0.25) continue;
          for (const [ago, alpha] of AFTERIMAGE) {
            trace(ghost, l, now - ago);
            ctx.globalAlpha = base * look.lines[l]!.alpha * alpha * moving;
            path(ctx, ghost);
            ctx.stroke();
          }
        }
      }
    } else {
      // Low tier: one soft halo, no shadow blur.
      ctx.globalAlpha = base * (dark ? 0.3 + 0.4 * bloom : 0.2 + 0.2 * bloom);
      ctx.lineWidth = 7 * dpr * (count > 1 ? 1.8 : look.width);
      path(ctx, centre);
      ctx.stroke();
    }
    for (let l = 0; l < count; l++) {
      // Colour.
      ctx.strokeStyle = s.colour;
      ctx.globalAlpha = base * look.lines[l]!.alpha;
      ctx.lineWidth = 2.2 * dpr * look.width;
      path(ctx, lineCurves[l]!);
      ctx.stroke();
      // Core (dark mode only).
      if (dark) {
        ctx.strokeStyle = CORE;
        ctx.lineWidth = 0.9 * dpr * look.width;
        path(ctx, lineCurves[l]!);
        ctx.stroke();
      }
    }
    if (fray > 0) ctx.setLineDash([]);
    if (!reducedMotion) {
      if (fx) drawPluckLight(ctx, s, fx, look, theme, dpr, now, base);
      // Being stretched: a spark runs along it until it pins.
      if (s.live) {
        const u = (now % 1500) / 1500;
        for (let l = 0; l < count; l++) drawGleam(ctx, lineCurves[l]!, u, s.colour, dark, count > 1 ? dpr * 0.6 : dpr, base * look.lines[l]!.alpha * Math.sin(Math.PI * u) * 0.9);
      }
    }
    if (glow && s.touching && fray === 0) {
      // Warm where a finger is near: what a flick would hit.
      for (const f of s.touching) {
        const i = Math.round(f.x * n);
        softSpot(ctx, centre.x[i]!, centre.y[i]!, (12 + 16 * f.near) * dpr, s.colour, base * 0.75 * f.near);
      }
    }
    if (s.cue) {
      const beat = reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin((now / 1100) * Math.PI * 2);
      const i = Math.round(n / 2);
      ctx.globalAlpha = base;
      ctx.fillStyle = s.colour;
      ctx.beginPath();
      ctx.arc(centre.x[i]!, centre.y[i]!, 7 * dpr, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = base * (0.85 - 0.45 * beat);
      ctx.strokeStyle = s.colour;
      ctx.lineWidth = 3 * dpr;
      ctx.beginPath();
      ctx.arc(centre.x[i]!, centre.y[i]!, (13 + 6 * beat) * dpr, 0, Math.PI * 2);
      ctx.stroke();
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
    // A pinch took hold: a small ring opens at that end.
    if (fx) {
      for (const [p, at] of [[s.a, fx.lockA], [s.b, fx.lockB]] as const) {
        const u = fading(now, at, FX_MS.lock);
        if (u === 0) continue;
        ctx.globalAlpha = base * u * (reducedMotion ? 0.5 : 0.9);
        ctx.strokeStyle = s.colour;
        ctx.lineWidth = (1 + 2.5 * u) * dpr;
        ctx.beginPath();
        ctx.arc(p.x, p.y, (reducedMotion ? 10 : 7 + 13 * (1 - u * u)) * dpr, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    // Note name, small, beside the middle of the string (on the upper side). It stands still while the string swings.
    if (s.dial) {
      // Above the string, never across it: beside it when it is steep.
      const steep = Math.abs(dy) / len;
      drawNoteDial(ctx, s.dial, (s.a.x + s.b.x) / 2 + (steep > 0.75 ? 74 * dpr : 0), (s.a.y + s.b.y) / 2 - (steep > 0.75 ? 0 : 34 + 40 * steep) * dpr, s.colour, theme, dpr, s.alpha, edge);
      continue;
    }
    // Clear of the ring of a song's next string; further off a steep string, which the name is across.
    const off = (s.cue ? 32 : 16) + (s.cue ? 14 : 4) * (Math.abs(dy) / len);
    ctx.globalAlpha = base;
    ctx.font = `${s.cue ? 700 : 500} ${(s.cue ? 15 : 11) * dpr}px "JetBrains Mono", ui-monospace, monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (edge) {
      ctx.strokeStyle = edge;
      ctx.lineWidth = 4 * dpr;
      ctx.strokeText(s.label, (s.a.x + s.b.x) / 2 - nx * off * dpr, (s.a.y + s.b.y) / 2 + sag - ny * off * dpr);
    }
    ctx.fillStyle = dark ? theme.ink : theme.memphisInk;
    ctx.fillText(s.label, (s.a.x + s.b.x) / 2 - nx * off * dpr, (s.a.y + s.b.y) / 2 + sag - ny * off * dpr);
  }
  ctx.restore();
}

/** A soft round glow. */
function softSpot(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, colour: string, alpha: number): void {
  const soft = ctx.createRadialGradient(x, y, 0, x, y, r);
  soft.addColorStop(0, colour);
  const [red, green, blue] = hexToRgb(colour);
  soft.addColorStop(1, `rgb(${red} ${green} ${blue} / 0)`);
  ctx.fillStyle = soft;
  ctx.globalAlpha = alpha;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

/** A short bright piece of a line around x (0..1). */
function drawGleam(ctx: CanvasRenderingContext2D, c: Curve, x: number, colour: string, dark: boolean, dpr: number, alpha: number): void {
  const n = c.n;
  const half = Math.max(1, Math.round(n * 0.035));
  const i = Math.round(x * n);
  const from = Math.max(0, i - half);
  const to = Math.min(n, i + half);
  if (to <= from || alpha <= 0) return;
  ctx.globalAlpha = alpha * 0.55;
  ctx.strokeStyle = colour;
  ctx.lineWidth = 7 * dpr;
  path(ctx, c, from, to);
  ctx.stroke();
  if (!dark) return;
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = CORE;
  ctx.lineWidth = 2.6 * dpr;
  ctx.stroke();
}

/** Plucked: a small flash at the finger, and light running from there to both ends. */
function drawPluckLight(ctx: CanvasRenderingContext2D, s: DrawableString, fx: StringFx, look: StyleLook, theme: CanvasTheme, dpr: number, now: number, base: number): void {
  const dark = theme.mode === 'dark';
  const strength = 0.4 + 0.6 * fx.pluckStrength;
  const wave = fading(now, fx.waveAt, FX_MS.wave);
  if (wave > 0) {
    const u = 1 - wave;
    const alpha = base * strength * Math.min(1, 1.6 * wave);
    // Thinner where lines run side by side; none on a line that has not sounded yet.
    const thin = look.lines.length > 1 ? 0.6 : 1;
    look.lines.forEach((l, i) => {
      if (!s.vibration || s.vibration.glow(now, i) < 0.05) return;
      drawGleam(ctx, lineCurves[i]!, fx.pluckX * (1 - u), s.colour, dark, dpr * thin, alpha * l.alpha);
      drawGleam(ctx, lineCurves[i]!, fx.pluckX + (1 - fx.pluckX) * u, s.colour, dark, dpr * thin, alpha * l.alpha);
    });
  }
  const flare = fading(now, fx.flareAt, FX_MS.flare);
  if (flare > 0) {
    const i = Math.round(fx.pluckX * centre.n);
    const x = centre.x[i]!;
    const y = centre.y[i]!;
    const r = 18 * (1.25 - 0.25 * flare) * dpr;
    softSpot(ctx, x, y, r, s.colour, base * strength * flare * 0.7);
  }
}
