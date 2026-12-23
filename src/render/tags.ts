/**
 * Small Memphis-style tags drawn on the canvas (so they appear in
 * recordings): instrument names near pinching hands, "Main player", note
 * names. A rounded pill with an ink outline and a hard offset shadow.
 */
import type { CanvasTheme } from './theme';

export interface TagStyle {
  fill: string;
  text: string;
  shadow?: string;
  /** Font size in CSS pixels. */
  size?: number;
  mono?: boolean;
}

/** A tag's size in canvas pixels, as drawTag draws it (for laying tags out first). */
export function measureTag(ctx: CanvasRenderingContext2D, label: string, style: Pick<TagStyle, 'size' | 'mono'>, dpr: number): { w: number; h: number } {
  const size = (style.size ?? 12) * dpr;
  ctx.save();
  ctx.font = style.mono ? `500 ${size}px "JetBrains Mono", ui-monospace, monospace` : `700 ${size}px "Space Grotesk", system-ui, sans-serif`;
  const w = ctx.measureText(label).width + size * 1.2;
  ctx.restore();
  // + the 3 px offset shadow
  return { w: w + 3 * dpr, h: size * 1.8 + 3 * dpr };
}

/** Draws a tag centred at (x, y) and returns its box. */
export function drawTag(
  ctx: CanvasRenderingContext2D,
  label: string,
  x: number,
  y: number,
  style: TagStyle,
  theme: CanvasTheme,
  dpr: number,
  alpha = 1,
): { x0: number; y0: number; x1: number; y1: number } {
  const size = (style.size ?? 12) * dpr;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.font = style.mono
    ? `500 ${size}px "JetBrains Mono", ui-monospace, monospace`
    : `700 ${size}px "Space Grotesk", system-ui, sans-serif`;
  const w = ctx.measureText(label).width + size * 1.2;
  const h = size * 1.8;
  const x0 = x - w / 2;
  const y0 = y - h / 2;
  const r = h / 2;
  const outline = 2 * dpr;
  const path = () => {
    ctx.beginPath();
    // roundRect: Safari 16, Firefox 112 and later; square corners before.
    if (typeof ctx.roundRect === 'function') ctx.roundRect(x0, y0, w, h, r);
    else ctx.rect(x0, y0, w, h);
  };
  if (style.shadow) {
    ctx.fillStyle = style.shadow;
    ctx.translate(3 * dpr, 3 * dpr);
    path();
    ctx.fill();
    ctx.translate(-3 * dpr, -3 * dpr);
  }
  ctx.fillStyle = style.fill;
  path();
  ctx.fill();
  ctx.lineWidth = outline;
  ctx.strokeStyle = theme.memphisInk;
  ctx.stroke();
  ctx.fillStyle = style.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x, y + size * 0.05);
  ctx.restore();
  return { x0, y0, x1: x0 + w, y1: y0 + h };
}
