/**
 * Dev view (?dev=1): live pinch scores per finger for each hand, with the
 * on and off thresholds and the hand's orientation. Drawn on its own small
 * canvas in the dev panel (never in the camera view or recordings).
 */
import type { Finger } from '../model/instruments';

export interface BarHand {
  name: string;
  orientation: string;
  facing: number;
  scores: Readonly<Record<Finger, number>>;
  thresholds: Readonly<Record<Finger, { on: number; off: number }>>;
  held: Finger | null;
  pending: Finger | null;
  /** Fingers not seen clearly: the state is being held as it was ('holding'), or only shown as unsure ('unsure'). */
  uncertain?: { holding: boolean; why: string } | null;
  colours: Readonly<Record<Finger, string>>;
}

const FINGERS: Finger[] = ['index', 'middle', 'ring', 'pinky'];
const INK = '#1D1B3A';
const PAPER = '#FFF4E2';

export function drawPinchBars(canvas: HTMLCanvasElement, hands: readonly BarHand[], dpr: number): void {
  const cssW = canvas.clientWidth || 340;
  const rowH = 15;
  const blockH = 20 + rowH * 4 + 8;
  const cssH = Math.max(1, hands.length) * blockH;
  if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    canvas.style.height = `${cssH}px`;
  }
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, cssW, cssH);
  ctx.font = '500 11px "JetBrains Mono", ui-monospace, monospace';
  ctx.textBaseline = 'middle';
  if (!hands.length) {
    ctx.fillStyle = INK;
    ctx.fillText('No hands in view', 8, 12);
    return;
  }
  const x0 = 64;
  const x1 = cssW - 44;
  hands.forEach((h, i) => {
    const top = i * blockH;
    ctx.fillStyle = INK;
    const unsure = h.uncertain ? ` · ${h.uncertain.holding ? 'uncertain, holding' : 'unsure'} (${h.uncertain.why})` : '';
    ctx.fillText(`${h.name} · ${h.orientation} ${h.facing >= 0 ? '+' : ''}${h.facing.toFixed(2)}${unsure}`, 6, top + 10);
    FINGERS.forEach((f, j) => {
      const y = top + 20 + j * rowH;
      const s = h.scores[f];
      ctx.fillStyle = INK;
      ctx.font = `${h.held === f ? 700 : 500} 11px "JetBrains Mono", ui-monospace, monospace`;
      ctx.fillText(f, 6, y + rowH / 2);
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1;
      ctx.strokeRect(x0 + 0.5, y + 2.5, x1 - x0, rowH - 5);
      ctx.fillStyle = h.colours[f];
      ctx.fillRect(x0 + 1, y + 3, (x1 - x0 - 1) * Math.max(0, Math.min(1, s)), rowH - 6);
      // On (solid) and off (dashed) thresholds.
      const th = h.thresholds[f];
      const marks: [number, number[]][] = [
        [th.on, []],
        [th.off, [2, 2]],
      ];
      for (const [v, dash] of marks) {
        const x = x0 + (x1 - x0) * v;
        ctx.setLineDash(dash);
        ctx.beginPath();
        ctx.moveTo(x + 0.5, y);
        ctx.lineTo(x + 0.5, y + rowH);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.fillStyle = INK;
      const tag = h.held === f ? ' ●' : h.pending === f ? ' …' : '';
      ctx.fillText(`${s.toFixed(2)}${tag}`, x1 + 4, y + rowH / 2);
    });
  });
}
