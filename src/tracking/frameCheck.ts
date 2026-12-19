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
 *
 * Hard angles (recognition audit, round 2): while the hand is edge-on or
 * turning (TRACKING.rejection.turn), MediaPipe's world estimate changes its
 * overall size (in the pinch tests the bones of a turning hand grew or shrank
 * together by 20–30% with nothing else wrong) and the short bones across the
 * knuckles (index–middle, middle–ring, ring–pinky) lie along the depth axis,
 * where learned depth is worst. A frame the usual check rejects is then looked
 * at again with the overall scale divided out and, edge-on, without those
 * three knuckle bones. Broken frames (5 or more other bones off, any bone off
 * by 2×, the whole hand by more than 1.5×) are still rejected.
 *
 * The jump check measures against the palm's rotation-stable size in the
 * image (`palmScalePx`): the longest of wrist→index knuckle, wrist→middle
 * knuckle and 1.25 × the knuckle width. The palm length alone shrinks to a
 * few pixels when the fingers point at the camera, which made ordinary finger
 * movement read as a jump (phone pinch test: 98 rejections on a resting hand).
 * Landmarks outside the image (0..1) are normal for a hand cut off at the
 * edge and are never a reason to reject.
 */
import { FINGERTIPS, FINGER_CONNECTIONS, LM, PALM_CONNECTIONS, type HandFrame, type Point3 } from './types';
import { TRACKING } from './config';

export const BONES: ReadonlyArray<readonly [number, number]> = [...FINGER_CONNECTIONS, ...PALM_CONNECTIONS];

const dist = (a: Point3 | undefined, b: Point3 | undefined) =>
  a && b ? Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) : 0;

export function boneLengths(hand: HandFrame): number[] {
  return BONES.map(([a, b]) => dist(hand.worldLandmarks[a], hand.worldLandmarks[b]));
}

/** The three short bones across the knuckles (index–middle, middle–ring, ring–pinky): along the depth axis when the hand is edge-on. */
export const KNUCKLE_BONES: readonly number[] = BONES.map(([a, b], i) => ((a === 5 && b === 9) || (a === 9 && b === 13) || (a === 13 && b === 17) ? i : -1)).filter((i) => i >= 0);

/** Depth part of the unit palm normal (world wrist, index and pinky knuckles): ±1 palm or back to the camera, 0 edge-on. */
export function palmDepth(hand: HandFrame): number {
  const w = hand.worldLandmarks;
  const o = w[LM.WRIST];
  const a = w[LM.INDEX_MCP];
  const b = w[LM.PINKY_MCP];
  if (!o || !a || !b) return 1;
  const ax = a.x - o.x, ay = a.y - o.y, az = a.z - o.z;
  const bx = b.x - o.x, by = b.y - o.y, bz = b.z - o.z;
  const nx = ay * bz - az * by;
  const ny = az * bx - ax * bz;
  const nz = ax * by - ay * bx;
  const l = Math.hypot(nx, ny, nz);
  return l > 0 ? nz / l : 1;
}

/**
 * Rotation-stable palm size in image pixels: the longest of wrist→index
 * knuckle, wrist→middle knuckle and `widthK` × the knuckle width (index to
 * pinky knuckle; about 0.8 of the palm length on an adult hand). A plane can
 * lose at most one of its directions to foreshortening, so one of these keeps
 * about the palm length at any angle.
 */
export function palmScalePx(hand: HandFrame, width: number, height: number, widthK = TRACKING.rejection.palmWidthK): number {
  const l = hand.landmarks;
  const d = (i: number, j: number) => {
    const p = l[i];
    const q = l[j];
    return p && q ? Math.hypot((p.x - q.x) * width, (p.y - q.y) * height) : 0;
  };
  return Math.max(d(LM.WRIST, LM.INDEX_MCP), d(LM.WRIST, LM.MIDDLE_MCP), widthK * d(LM.INDEX_MCP, LM.PINKY_MCP));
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

/**
 * Suspect bones with the overall scale divided out, for a hand at a hard
 * angle (see the file comment): bones listed in `skip` (the knuckle bones,
 * edge-on) do not count. Infinity when the overall scale is off by more than
 * `turnScaleFactor` or any counted bone by more than `turnBoneFactor`.
 */
export function suspectBonesTurned(lengths: readonly number[], avg: readonly number[], skip: readonly number[] | null, cfg = TRACKING.rejection): number {
  // Median ratio without allocating per bone list beyond one small array.
  const ratios: number[] = [];
  for (let i = 0; i < lengths.length; i++) {
    const ref = avg[i] ?? 0;
    if (ref > 0 && lengths[i]! > 0 && !(skip && skip.includes(i))) ratios.push(lengths[i]! / ref);
  }
  if (!ratios.length) return 0;
  const scale = median(ratios);
  if (scale > cfg.turnScaleFactor || scale < 1 / cfg.turnScaleFactor) return Infinity;
  let bad = 0;
  for (const r of ratios) {
    const rel = r / scale;
    if (rel > cfg.turnBoneFactor || rel < 1 / cfg.turnBoneFactor) return Infinity;
    if (Math.abs(rel - 1) > cfg.boneChange) bad++;
  }
  return bad;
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
  /** Palm depth (palmDepth) of the last accepted frame. */
  private lastDepth = 1;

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
    if (bad(false) && (!fast || bad(true)) && !this.turnedOk(hand, lengths)) return { ok: false, reason: 'bones' };

    if (this.last) {
      const { width, height } = this.imageSize();
      const palm = palmScalePx(this.last.hand, width, height, this.cfg.palmWidthK);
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

  /**
   * Hard angle: the hand is edge-on now or at its last accepted frame, or
   * turned by `turn.depthChange` since. Then a frame with only its overall
   * scale off (and, edge-on, the knuckle bones) is fine.
   */
  private turnedOk(hand: HandFrame, lengths: readonly number[]): boolean {
    const c = this.cfg.turn;
    if (!c.enabled) return false;
    const depth = Math.abs(palmDepth(hand));
    const edgeOn = depth < c.edgeOnDepth || this.lastDepth < c.edgeOnDepth;
    if (!edgeOn && Math.abs(depth - this.lastDepth) < c.depthChange) return false;
    return suspectBonesTurned(lengths, this.avg!, edgeOn ? KNUCKLE_BONES : null, this.cfg) < this.cfg.badBones;
  }

  private accept(hand: HandFrame, tMs: number): void {
    this.lastDepth = Math.abs(palmDepth(hand));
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

/** Indices (in BONES) of the finger and thumb bones: the bones MediaPipe guesses when a finger is hidden. */
const FINGER_BONES: readonly number[] = BONES.map((_, i) => i).filter((i) => i < FINGER_CONNECTIONS.length);

export interface ConsistencyConfig {
  /** A finger bone whose length (overall scale divided out) is off its running average by more than this share is suspect. */
  boneChange: number;
  /** Frames needed to learn the hand's bone lengths before judging. */
  warmupFrames: number;
  /** After this many inconsistent frames in a row, the running lengths start over (the hand really changed). */
  resetAfter: number;
}

/**
 * Landmark consistency of one hand (recognition audit, round 2): how far
 * this frame's landmarks are from the hand's own shape. Used by the pinch
 * and point detectors to tell a frame where fingers are hidden (MediaPipe
 * guesses them) from a real change of shape. Pure and cheap: 21 bone
 * lengths and one median per frame.
 *
 * `update` returns the inconsistency: the number of finger and thumb bones
 * (16) whose world length, with the frame's overall scale divided out, is
 * off the hand's running average by more than `boneChange`; plus 16 if the
 * knuckles (index, middle, ring, pinky) are out of order across the hand,
 * which no real hand does. The running lengths learn only from consistent
 * frames (fewer than `limit` suspect bones), and start over after
 * `resetAfter` inconsistent frames in a row.
 */
export class LandmarkConsistency {
  private avg: number[] | null = null;
  private frames = 0;
  private streak = 0;
  private readonly ratios: number[] = [];

  constructor(private readonly cfg: ConsistencyConfig) {}

  reset(): void {
    this.avg = null;
    this.frames = 0;
    this.streak = 0;
  }

  /** Inconsistency of this frame (0 while still learning); `limit`: the count from which a frame is inconsistent. */
  update(hand: HandFrame, limit: number): number {
    const lengths = boneLengths(hand);
    const order = knucklesInOrder(hand) ? 0 : FINGER_BONES.length;
    let bad = 0;
    if (this.avg && this.frames >= this.cfg.warmupFrames) {
      const r = this.ratios;
      r.length = 0;
      for (const i of FINGER_BONES) {
        const ref = this.avg[i]!;
        const len = lengths[i]!;
        if (ref > 0 && len > 0) r.push(len / ref);
      }
      if (r.length) {
        const scale = median(r);
        for (const x of r) if (Math.abs(x / scale - 1) > this.cfg.boneChange) bad++;
      }
    }
    const score = bad + order;
    if (score < limit) {
      this.learn(lengths);
      this.streak = 0;
    } else if (++this.streak >= this.cfg.resetAfter) {
      this.avg = null;
      this.frames = 0;
      this.streak = 0;
    }
    return score;
  }

  private learn(lengths: number[]): void {
    if (!this.avg) this.avg = lengths;
    else for (let i = 0; i < lengths.length; i++) this.avg[i]! += 0.1 * (lengths[i]! - this.avg[i]!);
    this.frames++;
  }
}

/**
 * The four finger knuckles are in order across the hand (world landmarks):
 * along the index→pinky knuckle line, middle and ring knuckles lie between
 * index and pinky, in that order.
 */
export function knucklesInOrder(hand: HandFrame): boolean {
  const w = hand.worldLandmarks;
  const a = w[LM.INDEX_MCP];
  const b = w[LM.PINKY_MCP];
  const m = w[LM.MIDDLE_MCP];
  const r = w[LM.RING_MCP];
  if (!a || !b || !m || !r) return true;
  const ax = b.x - a.x, ay = b.y - a.y, az = b.z - a.z;
  const l2 = ax * ax + ay * ay + az * az;
  if (!(l2 > 0)) return false;
  const along = (p: Point3) => ((p.x - a.x) * ax + (p.y - a.y) * ay + (p.z - a.z) * az) / l2;
  const tm = along(m);
  const tr = along(r);
  return tm > -0.1 && tm < tr && tr < 1.1;
}

/** Landmarks of a hand outside the camera image (x or y outside 0..1): MediaPipe's guesses for a hand cut off at the edge. */
export function landmarksOutside(hand: HandFrame): number {
  let n = 0;
  for (const p of hand.landmarks) if (p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1) n++;
  return n;
}

/** Of the thumb tip and the four fingertips, how many lie outside the camera image. */
export function tipsOutside(hand: HandFrame): number {
  let n = 0;
  for (const i of FINGERTIPS) {
    const p = hand.landmarks[i];
    if (p && (p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1)) n++;
  }
  return n;
}
