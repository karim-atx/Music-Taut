/**
 * Hand persistence: identity, smoothing and coasting. Pure logic: no DOM, camera or canvas.
 *
 * For each detection result:
 * 1. Two detections of one hand (nearly the same landmarks, or a small box mostly inside a hand's box: MediaPipe
 *    sometimes finds the fingers of a hand again as a small second hand) become one.
 * 2. Detections are matched to the hands already on screen by wrist position (PLAN.md, Which hand is which). The
 *    pairing with the smallest total distance wins, so two hands cannot swap just because MediaPipe listed them the
 *    other way. MediaPipe's left/right label only breaks near-ties, where two hands cross.
 * 3. A detection that matches no hand starts a new one, if it is plausible (its size, and near the person's arms when
 *    a pose result shows them) and not right on top of a hand found in this frame.
 * 4. Landmarks are smoothed with the One Euro filter (oneEuro.ts).
 * 5. A lost hand keeps being shown for a short time ("coasting"), moved along its last velocity, slowing to a stop
 *    and fading out; for longer when it was lost while moving fast (TRACKING.coasting): MediaPipe follows a hand from
 *    where it was in the last frame, so fast moves outrun it until the palm detector finds the hand again.
 * 6. A hand found again near where it is predicted to be (a radius in hand sizes that grows with its speed and the
 *    time lost) is the same hand: same id, so its pinch and point state carry on.
 *
 * For the gestures: a coasting hand is uncertain, so no new pinch starts from it and a held one is not released until
 * the hand is really gone (pinch.ts). It may pluck along its predicted path (a fast swipe often loses tracking for a
 * frame or two); pluck.ts silences the crossing back if the prediction overshot.
 */
import { TRACKING, coastWindowMs } from './config';
import { HandSmoother, handGain } from './oneEuro';
import { LM, type HandFrame, type Point3, type PoseFrame } from './types';

export type HandStatus = 'tracked' | 'coasting';

export interface TrackedHand {
  /** Stable id for as long as the hand is tracked or coasting. */
  id: number;
  status: HandStatus;
  /** Landmarks to show now: detected (and smoothed), or predicted while coasting. */
  hand: HandFrame;
  /**
   * The same hand lightly smoothed (TRACKING.oneEuroContact), for the pinch,
   * point and fist detectors: the shape of the fingers now, without the
   * display smoothing's lag. Predicted (the same as `hand`) while coasting.
   */
  contact: HandFrame;
  /** 1 while tracked; falls linearly to 0 over the coasting window. */
  opacity: number;
  /** Time since the hand was last accepted, in ms (0 while tracked). */
  sinceSeenMs: number;
  /** When it was last seen, ms (the clock of `update`). */
  seenAt: number;
  /**
   * Recent peak speed of the palm centre in hand sizes per second (the hand's
   * size in the image, so the same near and far); decays while coasting.
   */
  speed: number;
  /** The last accepted detection as MediaPipe returned it (no smoothing; dev views and audits). */
  raw: HandFrame;
  /** Accepted detections so far (the hand's age in frames). */
  age: number;
}

export interface PersistenceOptions {
  /** Fixed coasting window in ms. Omit to use config.ts. */
  coastMs?: number;
  /**
   * Largest wrist distance from a hand's predicted position that still
   * counts as the same hand, in normalised image units. A cap on top of the
   * radius in hand sizes (TRACKING.matching).
   */
  maxMatchDistance: number;
  /** Velocities are only trusted between accepted frames closer than this, in ms. */
  maxVelocityGapMs: number;
  /** Smooth landmarks with the One Euro filter. */
  smooth: boolean;
  /** Camera image size in pixels. */
  imageSize: () => { width: number; height: number };
}

const DEFAULT_PERSISTENCE: PersistenceOptions = {
  maxMatchDistance: 0.45,
  maxVelocityGapMs: 450,
  smooth: true,
  imageSize: () => ({ width: 1280, height: 720 }),
};

interface Track {
  id: number;
  /** Hand size in pixels (larger side of its bounding box), running average. */
  sizePx: number;
  /** Rotation-stable hand size in pixels (running average; see `stableSize`): for what lies on top of or near a hand. */
  stableSizePx: number;
  /** Running vote of MediaPipe's left/right label: > 0 "Left" (only to break near-ties in matching). */
  labelVote: number;
  /** Recent peak speed of the palm centre in hand sizes per second, at `lastSeenMs`. */
  peak: number;
  /** Last accepted hand as detected (not smoothed), for the speed. */
  raw: HandFrame;
  /** Accepted frames so far. */
  seen: number;
  /** The hand was moving fast when it was lost: it coasts for the longer window. */
  fastLoss: boolean;
  /** Last accepted (smoothed) hand. */
  last: HandFrame;
  /** Last accepted hand, lightly smoothed. */
  contact: HandFrame;
  contactSmoother: HandSmoother;
  lastSeenMs: number;
  /** Image-space velocity per landmark, in normalised units per ms. */
  velocity: Point3[] | null;
  smoother: HandSmoother;
  /** Found implausible by a fresh pose result while young: removed at the end of this update. */
  dropped?: boolean;
  /** True if the last update missed this hand. */
  missing: boolean;
  /** When the hand was found missing in ms. */
  missingSinceMs: number;
}

/** Wrist distance in normalised image units (x and y each 0..1 of the frame). */
function wristDistance(a: HandFrame, b: HandFrame): number {
  const p = a.landmarks[LM.WRIST];
  const q = b.landmarks[LM.WRIST];
  if (!p || !q) return Infinity;
  return Math.hypot(p.x - q.x, p.y - q.y);
}

/** Wrist distance in pixels. */
function wristDistancePx(a: HandFrame, b: HandFrame, width: number, height: number): number {
  const p = a.landmarks[LM.WRIST];
  const q = b.landmarks[LM.WRIST];
  if (!p || !q) return Infinity;
  return Math.hypot((p.x - q.x) * width, (p.y - q.y) * height);
}

/** Landmarks averaged for the palm centre: wrist and the four finger knuckles. */
const PALM_CENTRE: readonly number[] = [LM.WRIST, LM.INDEX_MCP, LM.MIDDLE_MCP, LM.RING_MCP, LM.PINKY_MCP];

function palmCentre(h: HandFrame): { x: number; y: number } {
  let x = 0;
  let y = 0;
  for (const i of PALM_CENTRE) {
    x += h.landmarks[i]?.x ?? 0;
    y += h.landmarks[i]?.y ?? 0;
  }
  return { x: x / PALM_CENTRE.length, y: y / PALM_CENTRE.length };
}

/** Rigid palm bones for the palm's rotation-stable size. */
const RIGID: ReadonlyArray<readonly [number, number]> = [
  [LM.WRIST, LM.INDEX_MCP],
  [LM.WRIST, LM.MIDDLE_MCP],
  [LM.WRIST, LM.PINKY_MCP],
  [LM.INDEX_MCP, LM.PINKY_MCP],
];

/**
 * The palm's size in image pixels whatever its angle: the mean world length
 * of four rigid palm bones times the image scale (pixels per metre) of the
 * least foreshortened of them. A bone can only look shorter when it turns
 * away, and these four point in different directions, so one of them keeps
 * close to the true scale. Needs plausible world landmarks.
 */
function rigidSizePx(h: HandFrame, width: number, height: number): number {
  let scale = 0;
  let sum = 0;
  for (const [i, j] of RIGID) {
    const a = h.worldLandmarks[i];
    const b = h.worldLandmarks[j];
    const p = h.landmarks[i];
    const q = h.landmarks[j];
    if (!a || !b || !p || !q) return 0;
    const world = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
    sum += world;
    if (world > 1e-4) scale = Math.max(scale, Math.hypot((p.x - q.x) * width, (p.y - q.y) * height) / world);
  }
  return (scale * sum) / RIGID.length;
}

/**
 * Rotation-stable hand size for matching, in box pixels: the larger of the
 * box size `boxPx` and the rigid palm size × `rigidK` (a palm-on hand's box
 * is about 1.6–2 rigid palm sizes), but at most `rigidMax` × the box (broken
 * world landmarks can make the rigid size huge).
 */
function stableSize(h: HandFrame, boxPx: number, width: number, height: number, m = TRACKING.matching): number {
  return Math.max(boxPx, Math.min(m.rigidMax * boxPx, m.rigidK * rigidSizePx(h, width, height)));
}

/** Bounding box of the image landmarks (normalised units). */
function box(h: HandFrame): { x0: number; y0: number; x1: number; y1: number } {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of h.landmarks) {
    if (p.x < x0) x0 = p.x;
    if (p.x > x1) x1 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.y > y1) y1 = p.y;
  }
  return { x0, y0, x1, y1 };
}

/**
 * Detection `b` duplicates detection `a` (TRACKING.matching): their image
 * landmarks are on average within `dupSizes` hand sizes of each other, or
 * `b`'s box lies at least `dupInside` inside `a`'s box (the fingers of a hand
 * found again as a small second hand).
 */
export function isDuplicate(a: HandFrame, b: HandFrame, width: number, height: number, m = TRACKING.matching): boolean {
  const n = Math.min(a.landmarks.length, b.landmarks.length);
  if (!n) return false;
  const size = Math.max(handSizePx(a, width, height), handSizePx(b, width, height));
  if (!(size > 0)) return false;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const p = a.landmarks[i]!;
    const q = b.landmarks[i]!;
    sum += Math.hypot((p.x - q.x) * width, (p.y - q.y) * height);
  }
  if (sum / n / size < m.dupSizes) return true;
  const A = box(a);
  const B = box(b);
  const bArea = (B.x1 - B.x0) * (B.y1 - B.y0);
  if (!(bArea > 0)) return false;
  const ix = Math.max(0, Math.min(A.x1, B.x1) - Math.max(A.x0, B.x0));
  const iy = Math.max(0, Math.min(A.y1, B.y1) - Math.max(A.y0, B.y0));
  // Only a clearly smaller box: two real hands of about the same size can overlap almost fully as they cross.
  const sb = Math.max((B.x1 - B.x0) * width, (B.y1 - B.y0) * height);
  const sa = Math.max((A.x1 - A.x0) * width, (A.y1 - A.y0) * height);
  const inside = (ix * iy) / bArea;
  return (sb <= m.dupInsideSize * sa && inside >= m.dupInside) || (sb <= m.dupSmallSize * sa && inside >= m.dupSmallInside);
}

/** +1 for a confident "Left" label, −1 for a confident "Right", 0 for an unsure one. */
function labelSign(h: HandFrame, minScore: number): number {
  if (!(h.handedness.score >= minScore)) return 0;
  return h.handedness.label === 'Left' ? 1 : h.handedness.label === 'Right' ? -1 : 0;
}

/**
 * Matching radius in hand sizes for a track lost `lostMs` ago that was
 * moving at `speed` hand sizes per second (TRACKING.matching).
 */
export function matchRadius(speed: number, lostMs: number, m = TRACKING.matching): number {
  return Math.min(m.maxSizes, m.sizes + m.speedGrowth * speed * (Math.max(0, lostMs) / 1000));
}

/** Hand size in pixels: the larger side of the landmarks' bounding box (like handBox.ts handSize). */
export function handSizePx(h: HandFrame, width: number, height: number): number {
  if (!h.landmarks.length) return 0;
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const p of h.landmarks) {
    x0 = Math.min(x0, p.x);
    x1 = Math.max(x1, p.x);
    y0 = Math.min(y0, p.y);
    y1 = Math.max(y1, p.y);
  }
  return Math.max((x1 - x0) * width, (y1 - y0) * height);
}

/**
 * How far (as a share of the velocity × time) a coasting hand travels in
 * `dtMs` when its velocity decays with time constant `decayMs`: the
 * displacement is v × decayMs × (1 − e^(−dt/decayMs)).
 */
export function decayedTravelMs(dtMs: number, decayMs = TRACKING.coasting.decayMs): number {
  if (dtMs <= 0) return 0;
  if (!(decayMs > 0)) return dtMs;
  return decayMs * (1 - Math.exp(-dtMs / decayMs));
}

/**
 * All one-to-one pairings of tracks and hands (small n: a handful of hands).
 * `cost[t][h]` is Infinity where track t may not take hand h.
 */
function bestAssignment(cost: number[][]): [number, number][] {
  const nT = cost.length;
  const nH = cost[0]?.length ?? 0;
  let best: [number, number][] = [];
  let bestScore = -Infinity;
  const used = new Set<number>();
  const pairs: [number, number][] = [];
  const walk = (t: number, total: number) => {
    if (t === nT) {
      // Prefer more matches, then the smallest total distance.
      const score = pairs.length * 1e6 - total;
      if (score > bestScore) {
        bestScore = score;
        best = [...pairs];
      }
      return;
    }
    walk(t + 1, total); // track t unmatched
    for (let h = 0; h < nH; h++) {
      const c = cost[t]![h]!;
      if (used.has(h) || !Number.isFinite(c)) continue;
      used.add(h);
      pairs.push([t, h]);
      walk(t + 1, total + c);
      pairs.pop();
      used.delete(h);
    }
  };
  walk(0, 0);
  return best;
}

export class HandPersistence {
  private tracks: Track[] = [];
  private nextId = 1;
  private readonly opts: PersistenceOptions;
  private lastUpdateMs: number | null = null;
  /** Running mean time between processed frames, in ms. */
  private intervalMs = 33;
  private lostNow: HandFrame[] = [];
  private lostFastCount = 0;
  private recoveredFastCount = 0;
  /** The latest pose result and its time (plausibility of new hands). */
  private poses: { t: number; poses: readonly PoseFrame[] } | null = null;

  constructor(options: Partial<PersistenceOptions> = {}) {
    this.opts = { ...DEFAULT_PERSISTENCE, ...options };
  }

  reset(): void {
    this.tracks = [];
    // Ids start again at 1, so a decision log (which starts with a reset) replays with the same ids.
    this.nextId = 1;
    this.lastUpdateMs = null;
    this.intervalMs = 33;
    this.lostNow = [];
    this.lostFastCount = 0;
    this.recoveredFastCount = 0;
    this.poses = null;
  }

  /** Hands that were tracked before the last update and are missing now. */
  get justLost(): readonly HandFrame[] {
    return this.lostNow;
  }

  /**
   * Hands lost while moving fast that were not found again within the
   * coasting window (each such hand comes back, if at all, as a new hand,
   * which drops its pinch and point state). Since the last reset.
   */
  get lostFast(): number {
    return this.lostFastCount;
  }

  /** Hands lost while moving fast and found again within the window (same id). Since the last reset. */
  get recoveredFast(): number {
    return this.recoveredFastCount;
  }

  /** Per detection: true if it duplicates a larger (or surer) detection of the same result. */
  private findDuplicates(hands: readonly HandFrame[], width: number, height: number): boolean[] {
    const dropped = hands.map(() => false);
    if (hands.length < 2) return dropped;
    const sizes = hands.map((h) => handSizePx(h, width, height));
    for (let i = 0; i < hands.length; i++) {
      for (let j = i + 1; j < hands.length; j++) {
        if (dropped[i] || dropped[j]) continue;
        // The bigger box is the hand; a smaller copy inside it is the phantom. About the same size: the surer label wins.
        const iFirst = Math.abs(sizes[i]! - sizes[j]!) > 0.1 * Math.max(sizes[i]!, sizes[j]!) ? sizes[i]! > sizes[j]! : hands[i]!.handedness.score >= hands[j]!.handedness.score;
        const [keep, drop] = iFirst ? [i, j] : [j, i];
        if (isDuplicate(hands[keep]!, hands[drop]!, width, height)) {
          dropped[drop] = true;
        }
      }
    }
    return dropped;
  }

  /** Current coasting window in ms. */
  get coastMs(): number {
    return this.opts.coastMs ?? coastWindowMs(this.intervalMs);
  }

  /** Coasting window for a hand lost while moving fast, in ms. */
  get fastCoastMs(): number {
    return this.opts.coastMs ?? Math.max(TRACKING.coasting.fastMs, this.coastMs);
  }

  private windowOf(track: Track): number {
    return track.missing && track.fastLoss ? this.fastCoastMs : this.coastMs;
  }

  /**
   * Feeds one detection result (all hands MediaPipe found in a camera frame)
   * taken at `nowMs`. Returns the hands to show at that moment.
   */
  update(hands: readonly HandFrame[], nowMs: number, poses: readonly PoseFrame[] | null = null): TrackedHand[] {
    // Time went backwards (a replay started over): nothing from "later" applies.
    if (this.lastUpdateMs !== null && nowMs < this.lastUpdateMs) {
      this.tracks = [];
      this.lastUpdateMs = null;
      this.poses = null;
    }
    if (poses) this.poses = { t: nowMs, poses };
    if (this.lastUpdateMs !== null) {
      const dt = nowMs - this.lastUpdateMs;
      if (dt > 0 && dt < 1000) this.intervalMs += 0.2 * (dt - this.intervalMs);
    }
    this.lastUpdateMs = nowMs;

    // A hand lost for longer than its coasting window is gone for good.
    this.tracks = this.tracks.filter((t) => {
      const keep = nowMs - t.lastSeenMs <= this.windowOf(t);
      if (!keep && t.missing && t.fastLoss && !this.leftView(t)) this.lostFastCount++;
      return keep;
    });

    const { width, height } = this.opts.imageSize();
    // Duplicate detections of one hand (isDuplicate): the smaller (or, the same size, the less sure) is dropped
    // before matching, so it can neither become a phantom hand nor be taken by another hand's track.
    const dropped = this.findDuplicates(hands, width, height);
    const cost = this.tracks.map((t) => {
      const predicted = this.predict(t, nowMs);
      const lostMs = nowMs - t.lastSeenMs;
      // The speed it had when last seen: the real hand may have kept going while the prediction slowed down.
      const radius = matchRadius(t.peak, lostMs);
      return hands.map((h, hi) => {
        if (dropped[hi] || wristDistance(predicted, h) > this.opts.maxMatchDistance) return Infinity;
        const sizes = t.sizePx > 0 ? wristDistancePx(predicted, h, width, height) / t.sizePx : 0;
        return sizes > radius ? Infinity : sizes;
      });
    });
    // MediaPipe's left/right label, only as a tie-break where position cannot tell (hands crossing or overlapping):
    // a detection about as near to two hands (within `labelAmbiguity` hand sizes of each other), where a hand's
    // smoothed label vote confidently disagrees with the detection's confident label.
    if (this.tracks.length >= 2) {
      const m = TRACKING.matching;
      for (let hi = 0; hi < hands.length; hi++) {
        const near = cost.map((row, ti) => ({ ti, c: row[hi]! })).filter((x) => Number.isFinite(x.c)).sort((a, b) => a.c - b.c);
        if (near.length < 2 || near[1]!.c - near[0]!.c > m.labelAmbiguity) continue;
        for (const { ti } of near) {
          const t = this.tracks[ti]!;
          const vote = Math.abs(t.labelVote) >= m.labelVoteMin ? Math.sign(t.labelVote) : 0;
          if (vote !== 0 && labelSign(hands[hi]!, m.labelMinScore) === -vote) cost[ti]![hi]! += m.labelPenalty;
        }
      }
    }
    const pairs = bestAssignment(cost);
    const matchedTracks = new Set<Track>();
    const matchedHands = new Set<number>();
    this.lostNow = [];

    for (const [ti, hi] of pairs) {
      const track = this.tracks[ti]!;
      matchedTracks.add(track);
      matchedHands.add(hi);
      const raw = hands[hi]!;
      // A young hand is checked against the pose once more when a fresh pose result comes with this frame.
      if (poses !== null && track.seen < TRACKING.plausible.youngFrames && !this.nearArms(raw, handSizePx(raw, width, height) / height, nowMs, width / height)) {
        track.dropped = true;
        continue;
      }
      this.accept(track, raw, nowMs);
    }
    // Hands found implausible are gone at once; their detection is not offered as a new hand.
    const paired = this.tracks;
    this.tracks = this.tracks.filter((t) => !t.dropped);
    this.tracks.forEach((track) => {
      if (matchedTracks.has(track)) return;
      this.markMissing(track, nowMs);
    });
    for (let hi = 0; hi < hands.length; hi++) {
      if (matchedHands.has(hi) || dropped[hi]) continue;
      const raw = hands[hi]!;
      // A new hand never starts right on top of a hand found in this frame (wrists within `dupWristSizes`): that
      // is a stray copy of it (a blurred swipe), not a second hand. A real second hand there is a track already.
      if (pairs.some(([ti, hj]) => wristDistancePx(hands[hj]!, raw, width, height) < TRACKING.matching.dupWristSizes * Math.max(paired[ti]!.stableSizePx, paired[ti]!.sizePx))) continue;
      const size0 = handSizePx(raw, width, height);
      if (!this.plausible(raw, size0, nowMs, width, height)) continue;
      const track: Track = {
        id: this.nextId++,
        sizePx: size0,
        stableSizePx: stableSize(raw, size0, width, height),
        labelVote: labelSign(raw, 0) * Math.max(0.05, raw.handedness.score),
        peak: 0,
        raw,
        seen: 1,
        fastLoss: false,
        last: raw,
        contact: raw,
        contactSmoother: new HandSmoother(
          () => TRACKING.oneEuroContact.image,
          () => TRACKING.oneEuroContact.world,
        ),
        lastSeenMs: nowMs,
        velocity: null,
        smoother: new HandSmoother(
          () => TRACKING.oneEuro.image,
          () => TRACKING.oneEuro.world,
        ),
        missing: false,
        missingSinceMs: 0,
      };
      if (this.opts.smooth) {
        track.last = track.smoother.smooth(raw, nowMs);
        track.contact = track.contactSmoother.smooth(raw, nowMs);
      }
      this.tracks.push(track);
    }
    return this.view(nowMs);
  }

  /**
   * The hands to show at `nowMs` (for example on every screen refresh):
   * hands found as they are, lost hands predicted and fading,
   * and hands gone for longer than the coasting window left out.
   *
   * It changes nothing: only `update` (a detection result) removes a track.
   * Live, the screen runs ahead of the detection results by the detection
   * time (40–100 ms), so a view that removed tracks made hands expire sooner
   * live than in a replay of the same frames (recognition audit, parity).
   */
  view(nowMs: number): TrackedHand[] {
    // A hand with no new result for this long counts as lost even before a frame says so.
    const overdueMs = this.intervalMs * 1.5 + 50;
    const tracks = this.tracks.filter((t) => nowMs - t.lastSeenMs <= this.viewWindowOf(t, nowMs, overdueMs));
    return tracks.map((track) => {
      const window = this.viewWindowOf(track, nowMs, overdueMs);
      const since = Math.max(0, nowMs - track.lastSeenMs);
      const speed = this.speedAt(track, nowMs);
      if (!track.missing && since <= overdueMs) {
        // Still the latest accepted frame; the next one has not arrived yet.
        return { id: track.id, status: 'tracked', hand: track.last, contact: track.contact, opacity: 1, sinceSeenMs: 0, seenAt: track.lastSeenMs, speed, raw: track.raw, age: track.seen };
      }
      // Fade from full opacity when the loss is noticed to zero at the end of the window.
      const fadeStart = track.missing ? track.missingSinceMs : track.lastSeenMs + overdueMs;
      const end = track.lastSeenMs + window;
      const opacity = end > fadeStart ? Math.min(1, Math.max(0, (end - nowMs) / (end - fadeStart))) : 0;
      const predicted = this.predict(track, nowMs);
      return {
        id: track.id,
        status: 'coasting',
        hand: predicted,
        contact: predicted,
        opacity,
        sinceSeenMs: since,
        seenAt: track.lastSeenMs,
        speed,
        raw: track.raw,
        age: track.seen,
      };
    });
  }

  /**
   * The window a track is shown for. A hand whose results are only overdue
   * (no update has said it is lost) gets the long window if it is moving
   * fast now, as `update` will give it when the next result misses it.
   */
  private viewWindowOf(track: Track, nowMs: number, overdueMs: number): number {
    if (track.missing) return this.windowOf(track);
    const overdue = nowMs - track.lastSeenMs > overdueMs;
    return overdue && this.isFast(track, track.lastSeenMs) ? this.fastCoastMs : this.coastMs;
  }

  /** Recent peak speed at `nowMs`, hand sizes per second: decays from the last accepted frame. */
  private speedAt(track: Track, nowMs: number): number {
    const dt = Math.max(0, nowMs - track.lastSeenMs);
    return track.peak * Math.exp(-dt / TRACKING.coasting.peakMs);
  }

  /**
   * The hand was last seen (or is predicted) within half a hand size of the
   * image edge or beyond: it most likely left the camera's view rather than
   * being lost by the tracker.
   */
  private leftView(track: Track): boolean {
    const { width, height } = this.opts.imageSize();
    const size = Math.max(track.sizePx, track.stableSizePx);
    const mx = (0.5 * size) / width;
    const my = (0.5 * size) / height;
    const near = (h: HandFrame) => {
      const c = palmCentre(h);
      return c.x < mx || c.x > 1 - mx || c.y < my || c.y > 1 - my;
    };
    return near(track.last) || near(this.predict(track, track.lastSeenMs + this.fastCoastMs));
  }

  /** Moving fast, and seen long enough to be a real hand (a phantom detection lasts a frame or two). */
  private isFast(track: Track, atMs: number): boolean {
    return track.seen >= TRACKING.coasting.fastMinFrames && this.speedAt(track, atMs) >= TRACKING.coasting.fastSpeed;
  }

  /**
   * A new detection is a plausible hand (TRACKING.plausible): not tiny (at least `minSize` of the image's shorter side, and
   * `minShareOfOther` of a hand already shown: one person's two hands are about the same size), and near the arms.
   * Phantoms in the recordings were 0.03–0.06 of the image (corners, the face), far from the arms.
   */
  private plausible(raw: HandFrame, sizePx: number, nowMs: number, width: number, height: number): boolean {
    const P = TRACKING.plausible;
    const size = sizePx / height;
    if (sizePx < P.minSize * Math.min(width, height) || this.tracks.some((t) => !t.missing && sizePx < P.minShareOfOther * Math.max(t.sizePx, t.stableSizePx))) return false;
    return this.nearArms(raw, size, nowMs, width / height);
  }

  /** When a recent pose result shows the person's hands: near one of them (hand area or wrist). `size`: image heights. */
  private nearArms(raw: HandFrame, size: number, nowMs: number, aspect: number): boolean {
    const P = TRACKING.plausible;
    const pose = this.poses && nowMs - this.poses.t <= P.poseMs ? this.poses.poses : null;
    if (pose?.length) {
      const c = palmCentre(raw);
      const wrist = raw.landmarks[LM.WRIST]!;
      // The hand may have moved since the pose was seen: the reach grows with the pose result's age.
      const reach = Math.max(P.poseMinDistance, (P.poseSizes + (nowMs - this.poses!.t) / P.poseGrowMs) * size);
      let anyHand = false;
      let near = false;
      for (const p of pose) {
        for (const h of p.hands ?? []) {
          if (!h) continue;
          anyHand = true;
          if (Math.hypot((c.x - h.x) * aspect, c.y - h.y) <= reach) near = true;
        }
        for (const w of p.wrists) {
          if (!w) continue;
          anyHand = true;
          if (Math.hypot((wrist.x - w.x) * aspect, wrist.y - w.y) <= reach) near = true;
        }
      }
      if (anyHand && !near) return false;
    }
    return true;
  }

  private accept(track: Track, raw: HandFrame, nowMs: number): void {
    const { width, height } = this.opts.imageSize();
    const gain = handGain(Math.max(track.sizePx, track.stableSizePx), width, height);
    const hand = this.opts.smooth ? track.smoother.smooth(raw, nowMs, gain) : raw;
    track.contact = this.opts.smooth ? track.contactSmoother.smooth(raw, nowMs, gain) : raw;
    const dt = nowMs - track.lastSeenMs;
    track.velocity =
      dt > 0 && dt <= this.opts.maxVelocityGapMs
        ? hand.landmarks.map((p, i) => {
            const q = track.last.landmarks[i] ?? p;
            return { x: (p.x - q.x) / dt, y: (p.y - q.y) / dt, z: (p.z - q.z) / dt };
          })
        : null;
    const size = handSizePx(raw, width, height);
    if (size > 0) track.sizePx = track.sizePx > 0 ? track.sizePx + 0.3 * (size - track.sizePx) : size;
    // Rotation-stable size: an edge-on hand (half its box) keeps about its full size.
    if (size > 0) track.stableSizePx += 0.3 * (stableSize(raw, track.sizePx, width, height) - track.stableSizePx);
    track.labelVote = Math.max(-5, Math.min(5, track.labelVote * 0.9 + labelSign(raw, 0) * Math.max(0.05, raw.handedness.score)));
    // Palm centre speed in hand sizes per second, from the detected (not
    // smoothed) landmarks: smoothing lags most at a wave's turns, where hands
    // are often lost. The hand size (bounding box), unlike the palm length,
    // does not shrink when the hand turns side-on, so a still side-on hand's
    // jitter does not read as fast. The peak decays from the last accepted frame.
    let speed = 0;
    if (dt > 0 && dt <= this.opts.maxVelocityGapMs && track.sizePx > 0) {
      const a = palmCentre(track.raw);
      const b = palmCentre(raw);
      speed = (Math.hypot((b.x - a.x) * width, (b.y - a.y) * height) * 1000) / dt / track.sizePx;
    }
    track.peak = Math.max(speed, this.speedAt(track, nowMs));
    track.raw = raw;
    track.seen++;
    if (track.missing && track.fastLoss) this.recoveredFastCount++;
    track.last = hand;
    track.lastSeenMs = nowMs;
    track.missing = false;
    track.fastLoss = false;
  }

  private markMissing(track: Track, nowMs: number): void {
    if (track.missing) return;
    track.missing = true;
    track.missingSinceMs = nowMs;
    track.fastLoss = this.opts.coastMs === undefined && this.isFast(track, track.lastSeenMs);
    this.lostNow.push(track.last);
  }

  /**
   * The track's landmarks moved along its last velocity to `nowMs`, the
   * velocity decaying (TRACKING.coasting.decayMs) so the hand slows to a stop.
   */
  private predict(track: Track, nowMs: number): HandFrame {
    const v = track.velocity;
    const dt = decayedTravelMs(Math.min(Math.max(0, nowMs - track.lastSeenMs), this.fastCoastMs));
    if (!v || dt === 0) return track.last;
    return {
      ...track.last,
      landmarks: track.last.landmarks.map((p, i) => {
        const vi = v[i] ?? { x: 0, y: 0, z: 0 };
        return { x: p.x + vi.x * dt, y: p.y + vi.y * dt, z: p.z + vi.z * dt };
      }),
    };
  }
}
