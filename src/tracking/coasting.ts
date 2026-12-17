/**
 * Hand persistence: identity, bad-frame rejection, smoothing and coasting.
 * Pure logic: no DOM, camera or canvas.
 *
 * For each detection result:
 * 1. Hands are matched to the hands already on screen by wrist position
 *    (PLAN.md, Frame pipeline, step 2), never by MediaPipe's left/right label.
 *    The assignment with the smallest total distance wins, so two hands
 *    cannot swap identity just because MediaPipe listed them the other way.
 * 2. Each matched hand is checked (frameCheck.ts). A bad frame is not shown
 *    and not fed to the filter; the hand coasts instead.
 * 3. Good frames are smoothed with the One Euro filter (oneEuro.ts).
 * 4. A hand that is lost (or whose frame was rejected) keeps being shown for
 *    a short time ("coasting"), moved along its last velocity and fading out.
 *    The window is 5 processed frames or 300 ms, whichever is longer, capped
 *    at 450 ms (config.ts).
 *
 * Contract for gestures (Phase 1), see `canStartGesture` and `holdsGesture`:
 * - A coasting hand is uncertain: no new pinch may start from it. It may
 *   pluck along its predicted path (a fast swipe often loses tracking for a
 *   frame or two); pluck.ts silences the crossing back if the prediction
 *   overshot.
 * - An existing pinch is not released while the hand coasts; only when the
 *   hand is really gone (removed from the list).
 */
import { TRACKING, coastWindowMs } from './config';
import { FrameChecker } from './frameCheck';
import { HandSmoother } from './oneEuro';
import { LM, type HandFrame, type Point3 } from './types';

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
}

export interface PersistenceOptions {
  /** Fixed coasting window in ms. Omit to use config.ts (5 frames or 300 ms, max 450 ms). */
  coastMs?: number;
  /** Largest wrist move between two frames that still counts as the same hand (normalised image units). */
  maxMatchDistance: number;
  /** Velocities are only trusted between accepted frames closer than this, in ms. */
  maxVelocityGapMs: number;
  /** Reject bad frames (frameCheck.ts). */
  reject: boolean;
  /** Smooth landmarks with the One Euro filter. */
  smooth: boolean;
  /** Camera image size in pixels, for the jump check. */
  imageSize: () => { width: number; height: number };
}

export const DEFAULT_PERSISTENCE: PersistenceOptions = {
  maxMatchDistance: 0.3,
  maxVelocityGapMs: 450,
  reject: true,
  smooth: true,
  imageSize: () => ({ width: 1280, height: 720 }),
};

/** A new pinch may only start from a hand detected (and accepted) in this frame. */
export function canStartGesture(h: TrackedHand): boolean {
  return h.status === 'tracked';
}

/** An existing pinch is held while the hand is tracked or coasting; it ends only when the hand is gone. */
export function holdsGesture(h: TrackedHand | undefined): boolean {
  return h !== undefined;
}

interface Track {
  id: number;
  /** Last accepted (smoothed) hand. */
  last: HandFrame;
  /** Last accepted hand, lightly smoothed. */
  contact: HandFrame;
  contactSmoother: HandSmoother;
  lastSeenMs: number;
  /** Image-space velocity per landmark, in normalised units per ms. */
  velocity: Point3[] | null;
  checker: FrameChecker;
  smoother: HandSmoother;
  /** True if the last update rejected or missed this hand. */
  missing: boolean;
  /** When the hand was found missing (or rejected), in ms. */
  missingSinceMs: number;
}

function wristDistance(a: HandFrame, b: HandFrame): number {
  const p = a.landmarks[LM.WRIST];
  const q = b.landmarks[LM.WRIST];
  if (!p || !q) return Infinity;
  return Math.hypot(p.x - q.x, p.y - q.y);
}

/** All one-to-one pairings of tracks and hands (small n: at most 2 hands). */
function bestAssignment(cost: number[][], maxCost: number): [number, number][] {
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
      if (used.has(h) || c > maxCost) continue;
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
  private rejected = 0;
  private lostNow: HandFrame[] = [];

  constructor(options: Partial<PersistenceOptions> = {}) {
    this.opts = { ...DEFAULT_PERSISTENCE, ...options };
  }

  reset(): void {
    this.tracks = [];
    this.lastUpdateMs = null;
    this.intervalMs = 33;
    this.rejected = 0;
    this.lostNow = [];
  }

  /** Frames rejected as bad since the last reset (one per hand per frame). */
  get rejectedFrames(): number {
    return this.rejected;
  }

  /** Hands that were tracked before the last update and are missing (or rejected) now. */
  get justLost(): readonly HandFrame[] {
    return this.lostNow;
  }

  /** Current coasting window in ms. */
  get coastMs(): number {
    return this.opts.coastMs ?? coastWindowMs(this.intervalMs);
  }

  /**
   * Feeds one detection result (all hands MediaPipe found in a camera frame)
   * taken at `nowMs`. Returns the hands to show at that moment.
   */
  update(hands: readonly HandFrame[], nowMs: number): TrackedHand[] {
    if (this.lastUpdateMs !== null) {
      const dt = nowMs - this.lastUpdateMs;
      if (dt > 0 && dt < 1000) this.intervalMs += 0.2 * (dt - this.intervalMs);
    }
    this.lastUpdateMs = nowMs;

    // A hand lost for longer than the coasting window is gone for good.
    this.tracks = this.tracks.filter((t) => nowMs - t.lastSeenMs <= this.coastMs);

    const cost = this.tracks.map((t) => hands.map((h) => wristDistance(this.predict(t, nowMs), h)));
    const pairs = bestAssignment(cost, this.opts.maxMatchDistance);
    const matchedTracks = new Set<number>();
    const matchedHands = new Set<number>();
    this.lostNow = [];

    for (const [ti, hi] of pairs) {
      matchedTracks.add(ti);
      matchedHands.add(hi);
      const track = this.tracks[ti]!;
      const raw = hands[hi]!;
      if (this.opts.reject && !track.checker.check(raw, nowMs).ok) {
        this.rejected++;
        this.markMissing(track, nowMs);
        continue;
      }
      this.accept(track, raw, nowMs);
    }
    this.tracks.forEach((track, ti) => {
      if (!matchedTracks.has(ti)) this.markMissing(track, nowMs);
    });
    hands.forEach((raw, hi) => {
      if (matchedHands.has(hi)) return;
      const track: Track = {
        id: this.nextId++,
        last: raw,
        contact: raw,
        contactSmoother: new HandSmoother(
          () => TRACKING.oneEuroContact.image,
          () => TRACKING.oneEuroContact.world,
        ),
        lastSeenMs: nowMs,
        velocity: null,
        checker: new FrameChecker(this.opts.imageSize),
        smoother: new HandSmoother(
          () => TRACKING.oneEuro.image,
          () => TRACKING.oneEuro.world,
        ),
        missing: false,
        missingSinceMs: 0,
      };
      if (this.opts.reject) track.checker.check(raw, nowMs);
      if (this.opts.smooth) {
        track.last = track.smoother.smooth(raw, nowMs);
        track.contact = track.contactSmoother.smooth(raw, nowMs);
      }
      this.tracks.push(track);
    });
    return this.view(nowMs);
  }

  /**
   * The hands to show at `nowMs` (for example on every screen refresh):
   * accepted hands as they are, lost or rejected hands predicted and fading,
   * and hands gone for longer than the coasting window left out.
   *
   * It changes nothing: only `update` (a detection result) removes a track.
   * Live, the screen runs ahead of the detection results by the detection
   * time (40–100 ms), so a view that removed tracks made hands expire sooner
   * live than in a replay of the same frames (recognition audit, parity).
   */
  view(nowMs: number): TrackedHand[] {
    const window = this.coastMs;
    const tracks = this.tracks.filter((t) => nowMs - t.lastSeenMs <= window);
    // A hand with no new result for this long counts as lost even before a frame says so.
    const overdueMs = this.intervalMs * 1.5 + 50;
    return tracks.map((track) => {
      const since = Math.max(0, nowMs - track.lastSeenMs);
      if (!track.missing && since <= overdueMs) {
        // Still the latest accepted frame; the next one has not arrived yet.
        return { id: track.id, status: 'tracked', hand: track.last, contact: track.contact, opacity: 1, sinceSeenMs: 0 };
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
      };
    });
  }

  private accept(track: Track, raw: HandFrame, nowMs: number): void {
    const hand = this.opts.smooth ? track.smoother.smooth(raw, nowMs) : raw;
    track.contact = this.opts.smooth ? track.contactSmoother.smooth(raw, nowMs) : raw;
    const dt = nowMs - track.lastSeenMs;
    track.velocity =
      dt > 0 && dt <= this.opts.maxVelocityGapMs
        ? hand.landmarks.map((p, i) => {
            const q = track.last.landmarks[i] ?? p;
            return { x: (p.x - q.x) / dt, y: (p.y - q.y) / dt, z: (p.z - q.z) / dt };
          })
        : null;
    track.last = hand;
    track.lastSeenMs = nowMs;
    track.missing = false;
  }

  private markMissing(track: Track, nowMs: number): void {
    if (track.missing) return;
    track.missing = true;
    track.missingSinceMs = nowMs;
    this.lostNow.push(track.last);
  }

  /** The track's landmarks moved along its last velocity to `nowMs`. */
  private predict(track: Track, nowMs: number): HandFrame {
    const v = track.velocity;
    const dt = Math.min(Math.max(0, nowMs - track.lastSeenMs), this.coastMs);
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
