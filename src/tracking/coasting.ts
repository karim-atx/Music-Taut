/**
 * Hand persistence ("coasting"). Pure logic: no DOM, camera or canvas.
 *
 * MediaPipe sometimes loses a hand for a frame or two: when it is close to the
 * camera, partly out of frame, or moving fast. Instead of dropping it at once,
 * a lost hand keeps being shown for up to `coastMs`, moved along its last
 * velocity and fading out. If it is detected again in that time, it picks up
 * where it left off with the same id.
 *
 * Contract for gestures (Phase 1), see `canStartGesture` and `holdsGesture`:
 * - A coasting hand is uncertain: no new pinch or pluck may start from it.
 * - An existing pinch is not released while the hand coasts; only when the
 *   hand is really gone (removed from the list after `coastMs`).
 *
 * Hands are matched between frames by wrist position (PLAN.md, Frame pipeline,
 * step 2), never by MediaPipe's left/right label.
 */
import { LM, type HandFrame, type Point3 } from './types';

export type HandStatus = 'tracked' | 'coasting';

export interface TrackedHand {
  /** Stable id for as long as the hand is tracked or coasting. */
  id: number;
  status: HandStatus;
  /** Landmarks to show now: detected, or predicted while coasting. */
  hand: HandFrame;
  /** 1 while tracked; falls linearly to 0 over the coasting window. */
  opacity: number;
  /** Time since the hand was last detected, in ms (0 while tracked). */
  sinceSeenMs: number;
}

export interface CoastingOptions {
  /** How long a lost hand keeps being shown, in ms. */
  coastMs: number;
  /** Largest wrist move between two frames that still counts as the same hand (normalised image units). */
  maxMatchDistance: number;
  /** Velocities are only trusted between detections closer than this, in ms. */
  maxVelocityGapMs: number;
}

export const DEFAULT_COASTING: CoastingOptions = {
  coastMs: 200,
  maxMatchDistance: 0.3,
  maxVelocityGapMs: 250,
};

/** A new pinch or pluck may only start from a hand detected in this frame. */
export function canStartGesture(h: TrackedHand): boolean {
  return h.status === 'tracked';
}

/** An existing pinch is held while the hand is tracked or coasting; it ends only when the hand is gone. */
export function holdsGesture(h: TrackedHand | undefined): boolean {
  return h !== undefined;
}

interface Track {
  id: number;
  last: HandFrame;
  lastSeenMs: number;
  /** Image-space velocity per landmark, in normalised units per ms. */
  velocity: Point3[] | null;
}

function wristDistance(a: HandFrame, b: HandFrame): number {
  const p = a.landmarks[LM.WRIST];
  const q = b.landmarks[LM.WRIST];
  if (!p || !q) return Infinity;
  return Math.hypot(p.x - q.x, p.y - q.y);
}

export class HandPersistence {
  private tracks: Track[] = [];
  private nextId = 1;
  private readonly opts: CoastingOptions;

  constructor(options: Partial<CoastingOptions> = {}) {
    this.opts = { ...DEFAULT_COASTING, ...options };
  }

  reset(): void {
    this.tracks = [];
  }

  /**
   * Feeds one detection result (all hands MediaPipe found in a camera frame)
   * taken at `nowMs`. Returns the hands to show at that moment.
   */
  update(hands: readonly HandFrame[], nowMs: number): TrackedHand[] {
    // A hand lost for longer than the coasting window is gone for good.
    this.tracks = this.tracks.filter((t) => nowMs - t.lastSeenMs <= this.opts.coastMs);
    // Greedy matching: closest wrist pairs first.
    const pairs: { t: number; h: number; d: number }[] = [];
    this.tracks.forEach((track, t) =>
      hands.forEach((hand, h) => {
        const d = wristDistance(this.predict(track, nowMs), hand);
        if (d <= this.opts.maxMatchDistance) pairs.push({ t, h, d });
      }),
    );
    pairs.sort((a, b) => a.d - b.d);
    const usedTracks = new Set<number>();
    const usedHands = new Set<number>();
    for (const { t, h } of pairs) {
      if (usedTracks.has(t) || usedHands.has(h)) continue;
      usedTracks.add(t);
      usedHands.add(h);
      const track = this.tracks[t]!;
      const hand = hands[h]!;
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
    }
    hands.forEach((hand, h) => {
      if (!usedHands.has(h)) this.tracks.push({ id: this.nextId++, last: hand, lastSeenMs: nowMs, velocity: null });
    });
    return this.view(nowMs);
  }

  /**
   * The hands to show at `nowMs` (for example on every screen refresh):
   * detected hands as they are, lost hands predicted and fading, and hands
   * lost for longer than `coastMs` removed.
   */
  view(nowMs: number): TrackedHand[] {
    this.tracks = this.tracks.filter((t) => nowMs - t.lastSeenMs <= this.opts.coastMs);
    return this.tracks.map((track) => {
      const since = Math.max(0, nowMs - track.lastSeenMs);
      if (since === 0) {
        return { id: track.id, status: 'tracked', hand: track.last, opacity: 1, sinceSeenMs: 0 };
      }
      return {
        id: track.id,
        status: 'coasting',
        hand: this.predict(track, nowMs),
        opacity: Math.max(0, 1 - since / this.opts.coastMs),
        sinceSeenMs: since,
      };
    });
  }

  /** The track's landmarks moved along its last velocity to `nowMs`. */
  private predict(track: Track, nowMs: number): HandFrame {
    const v = track.velocity;
    const dt = Math.min(Math.max(0, nowMs - track.lastSeenMs), this.opts.coastMs);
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
