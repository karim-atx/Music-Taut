/**
 * Hand tracking overlay (PLAN.md, Visuals: "Hand tracking overlay"):
 * 21 joints, lines along each finger and across the palm, fingertip rings,
 * corner brackets around the hand and a small label.
 * Pinch highlighting in the instrument colour arrives with gestures in Phase 1.
 */
import { toCanvas, type ViewTransform } from '../tracking/coords';
import { FINGERTIPS, FINGER_CONNECTIONS, PALM_CONNECTIONS, type HandFrame } from '../tracking/types';
import type { CanvasTheme } from './theme';

interface Pt {
  x: number;
  y: number;
}

/** Hands sorted left to right on screen, so "Hand A" is the one on the left. */
export function orderHandsOnScreen(
  hands: readonly HandFrame[],
  view: ViewTransform,
): { hand: HandFrame; pts: Pt[]; index: number }[] {
  return hands
    .map((hand, index) => ({ hand, index, pts: hand.landmarks.map((p) => toCanvas(p, view)) }))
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

export function drawHandOverlay(
  ctx: CanvasRenderingContext2D,
  hands: readonly HandFrame[],
  view: ViewTransform,
  theme: CanvasTheme,
  dpr: number,
  /** Per-hand opacity (same order as `hands`), 0..1. Coasting hands fade out. */
  opacities?: readonly number[],
): void {
  const ordered = orderHandsOnScreen(hands, view);
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  ordered.forEach(({ hand, pts, index }, i) => {
    const a = opacities?.[index] ?? 1;
    // Palm lines (muted) and finger lines (ink).
    ctx.strokeStyle = theme.muted;
    ctx.globalAlpha = 0.8 * a;
    ctx.lineWidth = 1.25 * dpr;
    line(ctx, pts, PALM_CONNECTIONS);
    ctx.strokeStyle = theme.ink;
    ctx.globalAlpha = 0.7 * a;
    line(ctx, pts, FINGER_CONNECTIONS);

    // Joints, rings, brackets and label.
    ctx.globalAlpha = a;
    ctx.fillStyle = theme.ink;
    for (const p of pts) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, 2.25 * dpr, 0, Math.PI * 2);
      ctx.fill();
    }

    // Fingertip rings.
    ctx.strokeStyle = theme.ink;
    ctx.lineWidth = 1.25 * dpr;
    for (const idx of FINGERTIPS) {
      const p = pts[idx];
      if (!p) continue;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 6 * dpr, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Corner brackets around the hand.
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const pad = 14 * dpr;
    const x0 = Math.min(...xs) - pad;
    const y0 = Math.min(...ys) - pad;
    const x1 = Math.max(...xs) + pad;
    const y1 = Math.max(...ys) + pad;
    ctx.strokeStyle = theme.muted;
    ctx.lineWidth = 1.5 * dpr;
    brackets(ctx, x0, y0, x1, y1, Math.min(16 * dpr, (x1 - x0) / 3, (y1 - y0) / 3));

    // Label, e.g. "HAND A · 98%".
    const letter = String.fromCharCode(65 + i);
    const label = `HAND ${letter} · ${Math.round(hand.handedness.score * 100)}%`;
    ctx.font = `500 ${11 * dpr}px "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace`;
    ctx.textBaseline = 'bottom';
    ctx.fillStyle = theme.ink;
    ctx.fillText(label, x0, y0 - 4 * dpr);
  });
  ctx.restore();
}
