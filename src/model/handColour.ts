/**
 * Hand skeleton colour (PLAN.md, Visuals: Hand tracking overlay). Pure.
 *
 * The skeleton's colour shows which instrument you are about to make:
 * - not pinching: the default skeleton colour;
 * - one hand pinching: that hand previews the instrument its finger makes
 *   with the same finger (index → guitar, middle → violin, ring → harp,
 *   pinky → oud);
 * - both hands pinching: both show the pair's instrument (index + middle →
 *   bass on both), matching the live string; a pair with no instrument stays
 *   default and shows a "No instrument" tag;
 * - while a string is stretched, the hands still holding it keep its colour;
 * - after release, the colour fades back to the default;
 * - other people's hands are grey and never take instrument colours.
 *
 * Every change fades over 150 ms from whatever is showing at that moment.
 * Targets come from the stable pinch state (with its hysteresis and 120 ms
 * check), so the colour cannot flicker at the pinch threshold.
 */
import { instrumentForPair, instrumentForSingleFinger, type Finger, type InstrumentId } from './instruments';

export type ColourKey = 'default' | 'grey' | InstrumentId;

export const COLOUR_FADE_MS = 150;

/** A colour as weights over keys (so a fade can start from the middle of another fade). */
export type ColourMix = Partial<Record<ColourKey, number>>;

export class HandColour {
  private from: ColourMix;
  private to: ColourKey;
  private since: number;

  constructor(initial: ColourKey = 'default', t = 0) {
    this.from = { [initial]: 1 };
    this.to = initial;
    this.since = t - COLOUR_FADE_MS;
  }

  get target(): ColourKey {
    return this.to;
  }

  /** Sets the colour to fade to. Repeating the current target changes nothing. */
  set(target: ColourKey, t: number): void {
    if (target === this.to) return;
    this.from = this.mix(t);
    this.to = target;
    this.since = t;
  }

  /** The colour at time t, as weights that add up to 1. */
  mix(t: number): ColourMix {
    const k = Math.min(1, Math.max(0, (t - this.since) / COLOUR_FADE_MS));
    const out: ColourMix = {};
    for (const [key, w] of Object.entries(this.from) as [ColourKey, number][]) out[key] = (out[key] ?? 0) + w * (1 - k);
    out[this.to] = (out[this.to] ?? 0) + k;
    for (const key of Object.keys(out) as ColourKey[]) if ((out[key] ?? 0) < 1e-6) delete out[key];
    return out;
  }
}

export interface ColourHandInput {
  id: number;
  /** Stable pinching finger, or null. */
  finger: Finger | null;
  /** True for the main player's hands; others are grey. */
  main: boolean;
}

export interface ColourTarget {
  key: ColourKey;
  /** Tag text near the pinching hand: the instrument name, "No instrument", or null for no tag. */
  tag: string | null;
}

const NAMES: Record<InstrumentId, string> = { guitar: 'Guitar', violin: 'Violin', harp: 'Harp', oud: 'Oud', bass: 'Bass', sitar: 'Sitar' };

/**
 * What colour each hand should be now.
 * `liveString`: the string being stretched (its instrument and the hands still holding it).
 * `picked`: the instrument picker's choice (null in finger-pair mode). With it, a pinching hand previews the
 * instrument the string will have, whatever the finger (Round 3, QA-2 F6: the preview showed the finger's
 * instrument, which the picker then overrode).
 */
export function colourTargets(
  hands: readonly ColourHandInput[],
  liveString: { instrument: InstrumentId; handIds: readonly number[] } | null,
  picked: InstrumentId | null = null,
): Map<number, ColourTarget> {
  const out = new Map<number, ColourTarget>();
  const main = hands.filter((h) => h.main);
  for (const h of hands) if (!h.main) out.set(h.id, { key: 'grey', tag: null });

  if (liveString) {
    for (const h of main) {
      const holding = liveString.handIds.includes(h.id);
      out.set(h.id, holding ? { key: liveString.instrument, tag: NAMES[liveString.instrument] } : { key: 'default', tag: null });
    }
    return out;
  }
  const pinching = main.filter((h) => h.finger);
  if (pinching.length >= 2) {
    const [a, b] = pinching as [ColourHandInput, ColourHandInput];
    const pair = picked ?? instrumentForPair(a.finger!, b.finger!);
    for (const h of main) {
      if (h === a || h === b) out.set(h.id, pair ? { key: pair, tag: NAMES[pair] } : { key: 'default', tag: 'No instrument' });
      else out.set(h.id, { key: 'default', tag: null });
    }
    return out;
  }
  for (const h of main) {
    if (h.finger) {
      const id = picked ?? instrumentForSingleFinger(h.finger);
      out.set(h.id, { key: id, tag: NAMES[id] });
    } else out.set(h.id, { key: 'default', tag: null });
  }
  return out;
}

/** Keeps one HandColour per hand id. */
export class HandColours {
  private map = new Map<number, HandColour>();

  update(targets: Map<number, ColourTarget>, t: number): void {
    for (const [id, target] of targets) {
      let c = this.map.get(id);
      if (!c) {
        // A new hand starts at its target colour (grey hands should not flash default first).
        c = new HandColour(target.key === 'grey' ? 'grey' : 'default', t);
        this.map.set(id, c);
      }
      c.set(target.key, t);
    }
    for (const id of [...this.map.keys()]) if (!targets.has(id)) this.map.delete(id);
  }

  mix(id: number, t: number): ColourMix {
    return this.map.get(id)?.mix(t) ?? { default: 1 };
  }

  reset(): void {
    this.map.clear();
  }
}
