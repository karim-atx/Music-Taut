/**
 * How often the hand tools (gestures/tools.ts) fire on a recording. No recording was made with the tools in mind, so
 * every use is an accident, or at best a pose that looks like one.
 * - 'played': only the strings the recording itself makes.
 * - 'crowded': the worst case. Six strings always on screen, wherever the hands happen to be, all ringing.
 */
import { PlayPipeline } from '../../src/gestures/pipeline';
import type { ToolUse } from '../../src/gestures/tools';
import type { LandmarkRecording } from '../../src/dev/recordingFormat';

/** Six strings across the picture (camera space of a 16:9 or 4:3 image; x is scaled by the image's half width). */
const CROWD: [number, number, number, number][] = [
  [-0.8, -0.3, 0.8, -0.3],
  [-0.8, 0.1, 0.8, 0.1],
  [-0.7, 0.35, 0.7, -0.1],
  [-0.4, -0.4, -0.4, 0.4],
  [0.4, -0.4, 0.4, 0.4],
  [-0.2, -0.2, 0.2, 0.3],
];

export interface ToolCount extends ToolUse {
  t: number;
  /** The step of a guided recording it happened in ('open', 'pinch', 'swipe' …), or null. */
  kind: string | null;
}

export function toolUses(rec: LandmarkRecording, strings: 'played' | 'crowded'): { uses: ToolCount[]; plucks: number; made: number } {
  let size = { width: rec.source.width, height: rec.source.height };
  const p = new PlayPipeline(() => size);
  p.act({ type: 'picker', instrument: 'guitar' }, 0);
  p.act({ type: 'tools', on: true }, 0);
  const uses: ToolCount[] = [];
  let plucks = 0;
  let made = 0;
  let last = -Infinity;
  let n = 0;
  for (const f of rec.frames) {
    if (f.size) size = { ...f.size };
    const half = size.width / Math.min(size.width, size.height) / 2;
    if (strings === 'crowded' && f.t - last >= 2500) {
      last = f.t;
      while (p.engine.board.pinnedCount < CROWD.length) {
        const [ax, ay, bx, by] = CROWD[n++ % CROWD.length]!;
        p.act({ type: 'make', a: { x: ax * half, y: ay }, b: { x: bx * half, y: by }, palm: 0.15, instrument: 'guitar' }, f.t);
      }
      for (const s of p.engine.board.strings) p.act({ type: 'pluck', stringId: s.id, strength: 0.5, position: 0.5, direction: 1 }, f.t);
    }
    // Hands do nothing until somebody has pinched once: here whoever is in view plays from the start.
    const someone = p.engine.persons.find((x) => x.handIds.length > 0);
    if (strings === 'crowded' && p.engine.player.id === null && someone) {
      p.act({ type: 'switch', personId: someone.id }, f.t);
      p.act({ type: 'confirm', accept: true }, f.t);
      last = -Infinity;
    }
    const out = p.frame({ t: f.t, hands: f.hands, poses: f.poses ?? null, size, mirrored: rec.source.mirrored, screen: null });
    plucks += out.plucks.length;
    made += out.strings.filter((e) => e.type === 'pinned').length;
    for (const u of p.engine.tools.used) uses.push({ ...u, t: Math.round(f.t), kind: f.label?.kind ?? null });
  }
  return { uses, plucks, made };
}
