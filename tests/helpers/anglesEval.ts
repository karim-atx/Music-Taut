/**
 * Angles test evaluation (Round 1.5; PLAN.md Testing). Per hand angle, with
 * an open hand and while holding an index pinch:
 * - seen: share of frames where MediaPipe returned at least one hand;
 * - kept: share of frames where the app still shows the hand (tracked or
 *   coasting) after its own tracking;
 * - from crops: share of frames whose hand came from a re-find or pose-seeded
 *   crop (tracking/refind.ts);
 * - id changes: new hand ids while one hand turns (each is a dropped hand,
 *   and its pinch and pointing start over);
 * - pinch held: in pinch segments, share of frames where the hand is read as
 *   pinching the index;
 * - jitter: median frame-to-frame fingertip movement while the hand is held
 *   at that angle, in hand sizes (raw landmarks).
 *
 * `withoutCrops` replays the same recording with the crop-found hands
 * removed: what the hand tracker alone gave (an estimate of before Round
 * 1.5's re-find), on the same movements.
 *
 * The first `settleMs` of each card is left out (the hand is still turning
 * to the new angle).
 */
import type { LandmarkRecording } from '../../src/dev/recordingFormat';
import { PlayPipeline } from '../../src/gestures/pipeline';
import { HAND_ANGLES, type HandAngle, type LandmarkFrame } from '../../src/tracking/types';
import { imageSize } from '../../src/tracking/refind';

export const SETTLE_MS = 600;
const TIPS = [4, 8, 12, 16, 20];

export interface AngleRow {
  angle: HandAngle;
  pinch: boolean;
  frames: number;
  seen: number;
  kept: number;
  fromCrops: number;
  pinchHeld: number | null;
  jitter: number | null;
}

export interface AnglesResult {
  rows: AngleRow[];
  /** New hand ids during each hand's angle sequence (open and pinching), summed. */
  idChanges: number;
  /** Share of pinch-segment frames read as pinching the index, over all angles. */
  pinchHeld: number | null;
}

export function evaluateAngles(rec: LandmarkRecording, opts: { withoutCrops?: boolean } = {}): AnglesResult {
  const steps = rec.pinchTest?.steps ?? [];
  const frames: LandmarkFrame[] = opts.withoutCrops ? rec.frames.map((f) => ({ ...f, hands: f.hands.filter((h) => h.source !== 'refind' && h.source !== 'seed') })) : rec.frames;
  let size = { width: rec.source.width, height: rec.source.height };
  const pipeline = new PlayPipeline(() => size);
  const acc = new Map<string, { frames: number; seen: number; kept: number; crops: number; held: number; pinchFrames: number; jit: number[] }>();
  let idChanges = 0;
  const lastIdByRun = new Map<string, number>();
  let prev: { t: number; tips: { x: number; y: number }[]; hs: number } | null = null;
  for (const f of frames) {
    if (f.size) size = { ...f.size };
    const aspect = size.width / size.height;
    const out = pipeline.frame({ t: f.t, hands: f.hands, poses: f.poses ?? null, size, mirrored: rec.source.mirrored, screen: null });
    const label = f.label;
    const step = label ? steps[label.step] : undefined;
    // A hand's whole sequence (its pinch card and angle cards): ids should not change.
    if (label && (label.kind === 'angle' || (label.kind === 'pinch' && label.hand !== 'both'))) {
      const run = `${label.hand}:${label.finger ?? 'open'}`;
      const shown = pipeline.persistence.view(f.t);
      const main = shown.find((h) => h.status === 'tracked') ?? shown[0];
      if (main) {
        const last = lastIdByRun.get(run);
        if (last !== undefined && last !== main.id && !shown.some((h) => h.id === last)) idChanges++;
        lastIdByRun.set(run, main.id);
      }
    }
    if (!label || label.kind !== 'angle' || !label.angle || !step || f.t < step.startMs + SETTLE_MS) {
      prev = null;
      continue;
    }
    const key = `${label.angle}|${label.finger ? 'pinch' : 'open'}`;
    const a = acc.get(key) ?? { frames: 0, seen: 0, kept: 0, crops: 0, held: 0, pinchFrames: 0, jit: [] };
    acc.set(key, a);
    a.frames++;
    if (f.hands.length) a.seen++;
    if (f.hands.some((h) => h.source === 'refind' || h.source === 'seed')) a.crops++;
    const shown = pipeline.persistence.view(f.t);
    if (shown.length) a.kept++;
    if (label.finger) {
      a.pinchFrames++;
      if (out.hands.some((h) => h.pinch.finger === 'index')) a.held++;
    }
    // Jitter: the largest raw hand, fingertips frame to frame.
    const raw = [...f.hands].sort((x, y) => imageSize(y, aspect) - imageSize(x, aspect))[0];
    if (raw) {
      const hs = imageSize(raw, aspect);
      const tips = TIPS.map((i) => ({ x: raw.landmarks[i]!.x * aspect, y: raw.landmarks[i]!.y }));
      if (prev && f.t - prev.t < 200 && hs > 0) {
        const d = tips.map((p, i) => Math.hypot(p.x - prev!.tips[i]!.x, p.y - prev!.tips[i]!.y) / hs);
        a.jit.push([...d].sort((x, y) => x - y)[2]!);
      }
      prev = { t: f.t, tips, hs };
    } else prev = null;
  }
  const rows: AngleRow[] = [];
  let held = 0;
  let pinchFrames = 0;
  for (const pinch of [false, true])
    for (const angle of HAND_ANGLES) {
      const a = acc.get(`${angle}|${pinch ? 'pinch' : 'open'}`);
      if (!a || !a.frames) continue;
      const med = a.jit.length ? [...a.jit].sort((x, y) => x - y)[Math.floor(a.jit.length / 2)]! : null;
      rows.push({
        angle,
        pinch,
        frames: a.frames,
        seen: a.seen / a.frames,
        kept: a.kept / a.frames,
        fromCrops: a.crops / a.frames,
        pinchHeld: pinch ? a.held / Math.max(1, a.pinchFrames) : null,
        jitter: med,
      });
      held += a.held;
      pinchFrames += a.pinchFrames;
    }
  return { rows, idChanges, pinchHeld: pinchFrames ? held / pinchFrames : null };
}

export function anglesReport(title: string, r: AnglesResult): string {
  const pc = (x: number | null) => (x === null ? '   –' : `${Math.round(100 * x)}%`.padStart(4));
  const lines = [`--- ${title}`, `  angle              hand   seen  kept  crops  pinch held  jitter (hand sizes)`];
  for (const row of r.rows) {
    lines.push(
      `  ${row.angle.padEnd(18)} ${row.pinch ? 'pinch' : 'open '}  ${pc(row.seen)}  ${pc(row.kept)}  ${pc(row.fromCrops)}   ${row.pinch ? pc(row.pinchHeld) : '   –'}        ${row.jitter === null ? '–' : row.jitter.toFixed(3)}   (${row.frames} frames)`,
    );
  }
  lines.push(`  id changes while turning: ${r.idChanges}; pinch held through the turn: ${pc(r.pinchHeld)}`);
  return lines.join('\n');
}
