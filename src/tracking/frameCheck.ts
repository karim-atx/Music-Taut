/**
 * Bad-frame rejection. Pure logic.
 *
 * During fast motion MediaPipe sometimes returns landmarks that are plainly
 * wrong: fingers stretched or shrunk, or points far from where they were a
 * moment ago. A frame is bad when:
 * - several bones change length by more than ~30% of the hand's running
 *   average (measured in world coordinates, so distance to the camera does
 *   not matter), or
 * - a landmark jumps more than ~1.5 palm lengths in one frame (the limit
 *   grows for slower frame rates, so a real fast move at 8 fps is not
 *   rejected).
 * Bad frames are not shown and not fed to the smoothing filter; the hand
 * coasts instead.
 */
import { FINGER_CONNECTIONS, LM, PALM_CONNECTIONS, type HandFrame, type Point3 } from './types';
import { TRACKING } from './config';

export const BONES: ReadonlyArray<readonly [number, number]> = [...FINGER_CONNECTIONS, ...PALM_CONNECTIONS];

const dist = (a: Point3 | undefined, b: Point3 | undefined) =>
  a && b ? Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) : 0;

export function boneLengths(hand: HandFrame): number[] {
  return BONES.map(([a, b]) => dist(hand.worldLandmarks[a], hand.worldLandmarks[b]));
}

/** Palm length (wrist to middle-finger knuckle) in image pixels. */
export function palmLengthPx(hand: HandFrame, width: number, height: number): number {
  const w = hand.landmarks[LM.WRIST];
  const m = hand.landmarks[LM.MIDDLE_MCP];
  if (!w || !m) return 0;
  return Math.hypot((w.x - m.x) * width, (w.y - m.y) * height);
}

export type Verdict = { ok: true } | { ok: false; reason: 'bones' | 'jump' };

/** Per-hand checker: keeps the hand's running bone lengths and last good frame. */
export class FrameChecker {
  private avg: number[] | null = null;
  private accepted = 0;
  private streak = 0;
  private last: { hand: HandFrame; tMs: number } | null = null;

  constructor(
    /** Image size in pixels, so x and y distances compare fairly. */
    private readonly imageSize: () => { width: number; height: number } = () => ({ width: 1280, height: 720 }),
    private readonly cfg = TRACKING.rejection,
  ) {}

  check(hand: HandFrame, tMs: number): Verdict {
    const verdict = this.judge(hand, tMs);
    if (verdict.ok) {
      this.accept(hand, tMs);
    } else {
      this.streak++;
      // Many bad frames in a row: the "running average" is probably what is wrong. Start over.
      if (this.streak >= this.cfg.maxRejectStreak) {
        this.avg = null;
        this.accepted = 0;
        this.accept(hand, tMs);
        return { ok: true };
      }
    }
    return verdict;
  }

  private judge(hand: HandFrame, tMs: number): Verdict {
    if (this.accepted < this.cfg.warmupFrames || !this.avg) return { ok: true };
    const lengths = boneLengths(hand);
    let bad = 0;
    lengths.forEach((len, i) => {
      const ref = this.avg![i]!;
      if (ref > 0 && Math.abs(len - ref) / ref > this.cfg.boneChange) bad++;
    });
    if (bad >= this.cfg.badBones) return { ok: false, reason: 'bones' };

    if (this.last) {
      const { width, height } = this.imageSize();
      const palm = palmLengthPx(this.last.hand, width, height);
      const dt = Math.max(1, tMs - this.last.tMs);
      const limit = this.cfg.jumpPalms * palm * Math.max(1, dt / this.cfg.jumpRefMs);
      if (palm > 0) {
        const jumped = hand.landmarks.some((p, i) => {
          const q = this.last!.hand.landmarks[i];
          return q ? Math.hypot((p.x - q.x) * width, (p.y - q.y) * height) > limit : false;
        });
        if (jumped) return { ok: false, reason: 'jump' };
      }
    }
    return { ok: true };
  }

  private accept(hand: HandFrame, tMs: number): void {
    const lengths = boneLengths(hand);
    if (!this.avg) this.avg = lengths;
    else {
      // Running average over roughly the last 10 good frames.
      const k = 0.1;
      this.avg = this.avg.map((a, i) => a + k * ((lengths[i] ?? a) - a));
    }
    this.accepted++;
    this.streak = 0;
    this.last = { hand, tMs };
  }
}
