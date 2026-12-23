/**
 * Small tips while playing with the camera, when Taut cannot see what it needs: too dark, only one hand in view, or a
 * hand cut off at the edge. Pure. They are rare on purpose: a problem must last, each tip shows for a few seconds, at
 * most twice a visit and minutes apart, and none about hands once there are strings to play (one hand is enough then).
 */
import { TIP } from '../gestures/pinch';
import type { HandFrame } from '../tracking/types';

export type PlayTip = 'dark' | 'edge' | 'one-hand';

export const TIPS = {
  /** Mean brightness of the picture (0..1) under which hands are hard to find. */
  dark: 0.12,
  /** How long the problem must last first, ms. */
  after: { dark: 4000, edge: 3000, 'one-hand': 8000 } satisfies Record<PlayTip, number>,
  /** A hand that flickers in or out for less than this does not start the wait again. */
  gapMs: 500,
  minShowMs: 2000,
  maxShowMs: 7000,
  /** Before any other tip, before the same one again, and how often each may show. */
  restMs: 30_000,
  repeatMs: 180_000,
  times: 2,
};
const ORDER: readonly PlayTip[] = ['dark', 'edge', 'one-hand'];

/**
 * Two fingertips or more past the left, right or top edge, where they are only guessed. Not the bottom edge: that is
 * where resting hands go.
 */
export function cutOffAtEdge(hand: HandFrame): boolean {
  const tips = Object.values(TIP).map((i) => hand.landmarks[i]!);
  return tips.filter((p) => p.x < 0 || p.x > 1 || p.y < 0).length >= 2;
}

export interface TipInput {
  /** Brightness of the picture, or null when not measured. */
  luma: number | null;
  hands: readonly HandFrame[];
  /** Strings there are, or one being pulled out. */
  strings: number;
  /** Something else is being said or done (another hint, a panel, a recording). */
  quiet: boolean;
}

export class PlayTips {
  private readonly from = new Map<PlayTip, { since: number; last: number }>();
  private readonly shows = new Map<PlayTip, { times: number; last: number }>();
  private now: { tip: PlayTip; since: number } | null = null;
  private lastEnd = -Infinity;

  /** Every hand result. The tip to show, or null. */
  update(t: number, s: TipInput): PlayTip | null {
    const wrong: Record<PlayTip, boolean> = {
      dark: s.luma !== null && s.luma < TIPS.dark && s.hands.length < 2,
      edge: s.strings === 0 && s.hands.some(cutOffAtEdge),
      'one-hand': s.strings === 0 && s.hands.length === 1,
    };
    for (const tip of ORDER) {
      const f = this.from.get(tip);
      if (wrong[tip]) this.from.set(tip, { since: f?.since ?? t, last: t });
      else if (f && t - f.last > TIPS.gapMs) this.from.delete(tip);
    }
    if (this.now) {
      const shown = t - this.now.since;
      if (s.quiet || shown >= TIPS.maxShowMs || (shown >= TIPS.minShowMs && !this.from.has(this.now.tip))) {
        this.now = null;
        this.lastEnd = t;
      }
    } else if (!s.quiet && t - this.lastEnd >= TIPS.restMs) {
      const tip = ORDER.find((x) => {
        const f = this.from.get(x);
        const before = this.shows.get(x);
        return f && t - f.since >= TIPS.after[x] && (!before || (before.times < TIPS.times && t - before.last >= TIPS.repeatMs));
      });
      if (tip) {
        this.now = { tip, since: t };
        this.shows.set(tip, { times: (this.shows.get(tip)?.times ?? 0) + 1, last: t });
      }
    }
    return this.now?.tip ?? null;
  }

  /** Play starts or stops: nothing is wrong yet. What was already said still counts. */
  reset(): void {
    this.from.clear();
    this.now = null;
  }
}
