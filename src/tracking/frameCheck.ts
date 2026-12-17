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
 *
 * While the hand moves fast (the caller says so), motion blur makes
 * MediaPipe misjudge the hand's overall world size. A frame the bone check
 * rejects is then looked at again with the frame's overall scale divided out
 * and a wider margin, and accepted unless it still has several bad bones,
 * one bone off by more than 2× (a broken finger) or an overall size off by
 * more than 1.7× (TRACKING.rejection). The fast check never rejects a frame
 * the usual check accepts.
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

export interface CheckOptions {
  /** The hand is moving fast (from its last accepted frames): the bone check allows motion blur. */
  fast?: boolean;
}

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

/**
 * Number of suspect bones: bones whose length differs from the running
 * average `avg` by more than the allowed share. While `fast`, the frame's
 * overall scale (median ratio) is divided out first; a bone off by more than
 * `fastBoneFactor`, or an overall scale off by more than `fastScaleFactor`,
 * makes the frame bad outright (returned as Infinity).
 */
export function suspectBones(lengths: readonly number[], avg: readonly number[], fast: boolean, cfg = TRACKING.rejection): number {
  const ratios: number[] = [];
  lengths.forEach((len, i) => {
    const ref = avg[i] ?? 0;
    if (ref > 0) ratios.push(len / ref);
    else ratios.push(NaN);
  });
  if (!fast) return ratios.filter((r) => Number.isFinite(r) && Math.abs(r - 1) > cfg.boneChange).length;
  const valid = ratios.filter((r) => Number.isFinite(r) && r > 0);
  if (!valid.length) return 0;
  const scale = median(valid);
  if (scale > cfg.fastScaleFactor || scale < 1 / cfg.fastScaleFactor) return Infinity;
  let bad = 0;
  for (const r of valid) {
    const rel = r / scale;
    if (rel > cfg.fastBoneFactor || rel < 1 / cfg.fastBoneFactor) return Infinity;
    if (Math.abs(rel - 1) > cfg.fastBoneChange) bad++;
  }
  return bad;
}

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

  check(hand: HandFrame, tMs: number, opts: CheckOptions = {}): Verdict {
    const verdict = this.judge(hand, tMs, opts.fast ?? false);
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

  private judge(hand: HandFrame, tMs: number, fast: boolean): Verdict {
    if (this.accepted < this.cfg.warmupFrames || !this.avg) return { ok: true };
    // While fast the check only relaxes: a frame is bad if the usual count says so and the motion-blur allowance does too.
    const lengths = boneLengths(hand);
    const bad = (f: boolean) => suspectBones(lengths, this.avg!, f, this.cfg) >= this.cfg.badBones;
    if (bad(false) && (!fast || bad(true))) return { ok: false, reason: 'bones' };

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
