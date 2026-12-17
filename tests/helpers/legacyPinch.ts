/**
 * The Phase 1a pinch detector, kept unchanged for comparison with the new one
 * (tests/unit/pinchCompare and the Round 2 measurements). Not used by the app.
 * Fixed world-distance thresholds: on below 2.0 cm, off above 3.2 cm,
 * +0.5 cm for ring and pinky, 120 ms stability.
 */
import { FINGERS, type Finger } from '../../src/model/instruments';
import type { HandStatus } from '../../src/tracking/coasting';
import { LM, type HandFrame, type Point3 } from '../../src/tracking/types';
const LEGACY = { onM: 0.02, offM: 0.032, weakFingerExtraM: 0.005, stableMs: 120 };

export const TIP: Record<Finger, number> = { index: LM.INDEX_TIP, middle: LM.MIDDLE_TIP, ring: LM.RING_TIP, pinky: LM.PINKY_TIP };

const d3 = (a: Point3 | undefined, b: Point3 | undefined) => (a && b ? Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) : Infinity);

/** Thumb-tip to fingertip distance in metres. */
export function pinchDistance(hand: HandFrame, f: Finger): number {
  return d3(hand.worldLandmarks[LM.THUMB_TIP], hand.worldLandmarks[TIP[f]]);
}

/** Fist: every fingertip folded in towards the wrist, with no finger touching the thumb tip. */
export function isFist(hand: HandFrame): boolean {
  const w = hand.worldLandmarks[LM.WRIST];
  const mcp: Record<Finger, number> = { index: LM.INDEX_MCP, middle: LM.MIDDLE_MCP, ring: LM.RING_MCP, pinky: LM.PINKY_MCP };
  return FINGERS.every((f) => {
    const tip = d3(hand.worldLandmarks[TIP[f]], w);
    const knuckle = d3(hand.worldLandmarks[mcp[f]], w);
    return tip < knuckle * 1.15 && pinchDistance(hand, f) > LEGACY.onM;
  });
}

export interface PinchState {
  /** The single finger pinching the thumb (stable), or null. */
  finger: Finger | null;
  /** When the current pinch started (became stable), in ms. */
  since: number | null;
  /** Increases with every new pinch, so a pinch can be used only once. */
  serial: number;
  /** Fingers touching right now (before the 120 ms check). */
  touching: readonly Finger[];
}

/** Pinch state of one hand. */
export class LegacyHandPinch {
  private readonly touching = new Set<Finger>();
  private candidate = '';
  private candidateSince = 0;
  private stable: Finger[] = [];
  private finger: Finger | null = null;
  private since: number | null = null;
  private serial = 0;

  constructor(private readonly cfg = LEGACY) {}

  update(hand: HandFrame, status: HandStatus, t: number): PinchState {
    if (status === 'tracked') {
      for (const f of FINGERS) {
        const extra = f === 'ring' || f === 'pinky' ? this.cfg.weakFingerExtraM : 0;
        const d = pinchDistance(hand, f);
        if (this.touching.has(f)) {
          if (d > this.cfg.offM + extra) this.touching.delete(f);
        } else if (d < this.cfg.onM + extra) this.touching.add(f);
      }
      const key = FINGERS.filter((f) => this.touching.has(f)).join('+');
      if (key !== this.candidate) {
        this.candidate = key;
        this.candidateSince = t;
      }
      if (t - this.candidateSince >= this.cfg.stableMs) this.stable = key ? (key.split('+') as Finger[]) : [];
      this.apply(t);
    }
    // Coasting: nothing changes; a held pinch stays held, and nothing new starts.
    return this.state;
  }

  private apply(t: number): void {
    let next: Finger | null = null;
    if (this.stable.length === 1) next = this.stable[0]!;
    else if (this.stable.length > 1 && this.finger && this.stable.includes(this.finger)) next = this.finger;
    if (next !== this.finger) {
      this.finger = next;
      this.since = next ? t : null;
      if (next) this.serial++;
    }
  }

  get state(): PinchState {
    return { finger: this.finger, since: this.since, serial: this.serial, touching: [...this.touching] };
  }
}

/** Pinch states for all hands, keyed by the hand's track id. A hand that is gone is dropped (its pinch released). */
export class LegacyPinchTracker {
  private hands = new Map<number, LegacyHandPinch>();

  update(hands: readonly { id: number; hand: HandFrame; status: HandStatus }[], t: number): Map<number, PinchState> {
    const out = new Map<number, PinchState>();
    const seen = new Set<number>();
    for (const h of hands) {
      seen.add(h.id);
      let p = this.hands.get(h.id);
      if (!p) {
        p = new LegacyHandPinch();
        this.hands.set(h.id, p);
      }
      out.set(h.id, p.update(h.hand, h.status, t));
    }
    for (const id of [...this.hands.keys()]) if (!seen.has(id)) this.hands.delete(id);
    return out;
  }

  reset(): void {
    this.hands.clear();
  }
}

/** Where a pinch holds the string: the midpoint of the thumb tip and the pinching fingertip (image coordinates). */
export function pinchPoint(hand: HandFrame, f: Finger): { x: number; y: number } {
  const a = hand.landmarks[LM.THUMB_TIP]!;
  const b = hand.landmarks[TIP[f]]!;
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}
