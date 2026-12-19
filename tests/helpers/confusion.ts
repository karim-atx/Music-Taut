/**
 * Confusion matrices of pinch decisions (recognition audit). Rows: what was
 * asked for (index, middle, ring, pinky, or none); columns: what the app
 * decided. Two kinds:
 * - first pinch: per pinch step, the finger of the first pinch that started
 *   during the step on the hand doing it (or "none" if no pinch started).
 *   This is what makes an instrument in real play: a wrong first pinch makes
 *   the wrong string, even if the right finger is read a moment later.
 * - frames: per labelled frame, the finger the hand holds (or "none").
 */
import type { LandmarkRecording } from '../../src/dev/recordingFormat';
import type { Finger } from '../../src/model/instruments';
import { activeHand, stepBounds, type EvalResult } from './pinchEval';

export const LABELS = ['index', 'middle', 'ring', 'pinky', 'none'] as const;
export type Label = (typeof LABELS)[number];
/** matrix[asked][decided] = count. */
export type Matrix = Record<Label, Record<Label, number>>;

export function emptyMatrix(): Matrix {
  return Object.fromEntries(LABELS.map((a) => [a, Object.fromEntries(LABELS.map((b) => [b, 0]))])) as Matrix;
}

export function addMatrix(into: Matrix, m: Matrix): Matrix {
  for (const a of LABELS) for (const b of LABELS) into[a][b] += m[a][b];
  return into;
}

/** First-pinch matrices per orientation (palm, side, back, far), from an evaluation's frames. */
export function firstPinchMatrices(rec: LandmarkRecording, frames: EvalResult['frames']): Record<string, Matrix> {
  const bounds = stepBounds(rec);
  const out: Record<string, Matrix> = {};
  const lastSerial = new Map<number, number>();
  const firstOf = new Map<number, Label>();
  const stepInfo = new Map<number, { asked: Label; where: string }>();
  for (const f of frames) {
    const act = activeHand(f.hands);
    const l = f.label;
    for (const [id, s] of f.states) {
      const before = lastSerial.get(id);
      lastSerial.set(id, s.serial);
      if (!l || before === undefined || s.serial <= before || !s.finger || id !== act?.id) continue;
      if (!firstOf.has(l.step)) firstOf.set(l.step, s.finger as Label);
    }
    if (l && l.kind === 'pinch' && l.finger && l.orientation && !stepInfo.has(l.step)) {
      stepInfo.set(l.step, { asked: l.finger as Label, where: l.far ? 'far' : l.orientation });
    }
  }
  for (const [step, info] of stepInfo) {
    if (!bounds.has(step)) continue;
    const m = (out[info.where] ??= emptyMatrix());
    m[info.asked][firstOf.get(step) ?? 'none']++;
  }
  return out;
}

/** Per-frame matrices per orientation: pinch-and-hold frames (from contact) and open-hand frames. */
export function frameMatrices(frames: EvalResult['frames'], contact: Map<number, number>): Record<string, Matrix> {
  const out: Record<string, Matrix> = {};
  for (const f of frames) {
    const l = f.label;
    const act = activeHand(f.hands);
    if (!l || !act || !l.orientation) continue;
    let asked: Label | null = null;
    if (l.kind === 'pinch' && l.finger) {
      const c = contact.get(l.step);
      if (c !== undefined && f.t >= c + 150) asked = l.finger as Label;
    } else if (l.kind === 'open' || l.kind === 'move') asked = 'none';
    if (!asked) continue;
    const held = (f.states.get(act.id)?.finger ?? null) as Finger | null;
    (out[l.far ? 'far' : l.orientation] ??= emptyMatrix())[asked][held ?? 'none']++;
  }
  return out;
}

/** A matrix as text, with the share of correct answers per row. */
export function matrixText(title: string, m: Matrix): string {
  const head = `${title.padEnd(22)}${LABELS.map((b) => b.padStart(7)).join('')}   correct`;
  const rows = LABELS.filter((a) => LABELS.some((b) => m[a][b] > 0)).map((a) => {
    const n = LABELS.reduce((s, b) => s + m[a][b], 0);
    return `  asked ${a.padEnd(14)}${LABELS.map((b) => String(m[a][b]).padStart(7)).join('')}   ${n ? ((100 * m[a][a]) / n).toFixed(0).padStart(3) : '  –'}% of ${n}`;
  });
  return [head, ...rows].join('\n');
}
