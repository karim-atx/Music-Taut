/**
 * Hand tracking overlay (PLAN.md, Visuals: "Hand tracking overlay"):
 * 21 joints, lines along each finger and across the palm, fingertip rings,
 * corner brackets around the hand and a small label.
 *
 * The skeleton's shape and line style never change; its colour shows the
 * instrument about to be made (model/handColour.ts). Other people's hands
 * are drawn faded and grey.
 */
import { toCanvas, type ViewTransform } from '../tracking/coords';
import { FINGERTIPS, FINGER_CONNECTIONS, PALM_CONNECTIONS, type HandFrame } from '../tracking/types';
import type { CanvasTheme } from './theme';

interface Pt {
  x: number;
  y: number;
}

export interface OverlayHand {
  hand: HandFrame;
  /** 0..1: coasting hands fade out. */
  opacity: number;
  /** Colour of fingers, joints and rings (CSS); defaults to the theme ink. */
  colour?: string;
  /** Colour of the palm lines and brackets; defaults to the theme's muted colour. */
  palmColour?: string;
  /** Another person's hand: faded and grey. */
  other?: boolean;
  /** Label suffix, e.g. "INDEX PINCH". */
  pinch?: string | null;
  /** Fingertips (landmark indices) taking part in a pinch: their rings are filled. */
  pinchTips?: readonly number[];
  /** Debug view: text appended to the label, e.g. "refind · age 4". */
  note?: string;
}

/** Hands sorted left to right on screen, so "Hand A" is the one on the left. */
export function orderHandsOnScreen<T extends { hand: HandFrame }>(
  hands: readonly T[],
  view: ViewTransform,
): { item: T; pts: Pt[]; index: number }[] {
  return hands
    .map((item, index) => ({ item, index, pts: item.hand.landmarks.map((p) => toCanvas(p, view)) }))
    .sort((a, b) => (a.pts[0]?.x ?? 0) - (b.pts[0]?.x ?? 0));
}

function line(ctx: CanvasRenderingContext2D, pts: Pt[], pairs: ReadonlyArray<readonly [number, number]>): void {
  ctx.beginPath();
  for (const [a, b] of pairs) {
    const p = pts[a];
    const q = pts[b];
    if (!p || !q) continue;
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(q.x, q.y);
  }
  ctx.stroke();
}

function brackets(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, len: number): void {
  ctx.beginPath();
  ctx.moveTo(x0, y0 + len); ctx.lineTo(x0, y0); ctx.lineTo(x0 + len, y0);
  ctx.moveTo(x1 - len, y0); ctx.lineTo(x1, y0); ctx.lineTo(x1, y0 + len);
  ctx.moveTo(x1, y1 - len); ctx.lineTo(x1, y1); ctx.lineTo(x1 - len, y1);
  ctx.moveTo(x0 + len, y1); ctx.lineTo(x0, y1); ctx.lineTo(x0, y1 - len);
  ctx.stroke();
}

export interface HandBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Draws the hands (`lines` false: nothing); returns each hand's bracket box (same order as `hands`), for placing tags. */
export function drawHandOverlay(
  ctx: CanvasRenderingContext2D,
  hands: readonly OverlayHand[],
  view: ViewTransform,
  theme: CanvasTheme,
  dpr: number,
  lines = true,
): HandBox[] {
  const boxes: HandBox[] = new Array(hands.length);
  const ordered = orderHandsOnScreen(hands, view);
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  let letter = 0;
  for (const { item, pts, index } of ordered) {
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const pad = 14 * dpr;
    const x0 = Math.min(...xs) - pad;
    const y0 = Math.min(...ys) - pad;
    const x1 = Math.max(...xs) + pad;
    const y1 = Math.max(...ys) + pad;
    boxes[index] = { x0, y0, x1, y1 };
    if (!lines) continue;
    const fade = item.other ? 0.35 : 1;
    const a = item.opacity * fade;
    const ink = item.other ? theme.muted : (item.colour ?? theme.ink);
    const palm = item.other ? theme.muted : (item.palmColour ?? theme.muted);
    // Palm lines and finger lines.
    ctx.strokeStyle = palm;
    ctx.globalAlpha = 0.8 * a;
    ctx.lineWidth = 1.25 * dpr;
    line(ctx, pts, PALM_CONNECTIONS);
    ctx.strokeStyle = ink;
    ctx.globalAlpha = 0.7 * a;
    line(ctx, pts, FINGER_CONNECTIONS);

    // Joints.
    ctx.globalAlpha = a;
    ctx.fillStyle = ink;
    for (const p of pts) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, 2.25 * dpr, 0, Math.PI * 2);
      ctx.fill();
    }

    // Fingertip rings; filled for fingers in a pinch.
    ctx.strokeStyle = ink;
    ctx.lineWidth = 1.25 * dpr;
    for (const idx of FINGERTIPS) {
      const p = pts[idx];
      if (!p) continue;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 6 * dpr, 0, Math.PI * 2);
      if (item.pinchTips?.includes(idx)) {
        ctx.globalAlpha = 0.45 * a;
        ctx.fill();
        ctx.globalAlpha = a;
      }
      ctx.stroke();
    }

    // Corner brackets around the hand.
    ctx.strokeStyle = palm;
    ctx.lineWidth = 1.5 * dpr;
    brackets(ctx, x0, y0, x1, y1, Math.min(16 * dpr, (x1 - x0) / 3, (y1 - y0) / 3));

    // Label, e.g. "HAND A · INDEX PINCH · 98%". Other people's hands get no letter.
    const name = item.other ? 'HAND' : `HAND ${String.fromCharCode(65 + letter++)}`;
    const label = [name, item.pinch, `${Math.round(item.hand.handedness.score * 100)}%`, item.note].filter(Boolean).join(' · ');
    ctx.font = `500 ${11 * dpr}px "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace`;
    ctx.textBaseline = 'bottom';
    ctx.textAlign = 'left';
    ctx.fillStyle = ink;
    ctx.fillText(label, x0, y0 - 4 * dpr);
  }
  ctx.restore();
  return boxes;
}
