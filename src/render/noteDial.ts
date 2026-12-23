/**
 * The notes around the one a string has while it is stretched: a dial that turns as the string gets longer (lower notes
 * come from the right) or shorter, so the player sees which note comes next and how far away it is.
 */
import type { CanvasTheme } from './theme';

export interface NoteDial {
  /** The notes this string can have, highest (shortest) first. */
  names: readonly string[];
  /** Where between them its length is now, and the note it has. */
  at: number;
  current: number;
}

const SPACING = 46;
/** Notes shown on each side. */
const REACH = 1.7;

/** What to draw: each note's place (CSS pixels from the middle) and strength. Pure. */
export function dialMarks(d: NoteDial): { name: string; x: number; alpha: number; current: boolean }[] {
  return d.names.flatMap((name, i) => {
    const off = i - d.at;
    const current = i === d.current;
    if (Math.abs(off) > REACH && !current) return [];
    return [{ name, x: Math.max(-REACH, Math.min(REACH, off)) * SPACING, alpha: current ? 1 : 0.75 * (1 - Math.abs(off) / REACH) ** 0.8, current }];
  });
}

/** Centred on (x, y), canvas pixels. `edge`: a dark edge under the names (saved videos). */
export function drawNoteDial(ctx: CanvasRenderingContext2D, d: NoteDial, x: number, y: number, colour: string, theme: CanvasTheme, dpr: number, alpha: number, edge: string | null): void {
  const ink = theme.mode === 'dark' ? theme.ink : theme.memphisInk;
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  // The current note last, on top.
  for (const m of dialMarks(d).sort((a, b) => Number(a.current) - Number(b.current))) {
    const at = x + m.x * dpr;
    ctx.globalAlpha = alpha * m.alpha;
    ctx.font = `${m.current ? 700 : 500} ${(m.current ? 24 : 12) * dpr}px "JetBrains Mono", ui-monospace, monospace`;
    ctx.strokeStyle = edge ?? theme.background;
    ctx.lineWidth = (m.current ? 6 : 4) * dpr;
    ctx.strokeText(m.name, at, y);
    ctx.fillStyle = ink;
    ctx.fillText(m.name, at, y);
  }
  // The middle: where the string is.
  ctx.globalAlpha = alpha;
  ctx.fillStyle = colour;
  ctx.beginPath();
  ctx.arc(x, y + 19 * dpr, 2.6 * dpr, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}
