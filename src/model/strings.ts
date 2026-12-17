/**
 * Strings (PLAN.md, Gesture system: String lifecycle). Pure.
 *
 * 1. Arm: both hands start a pinch within 300 ms of each other. The finger
 *    pair picks the instrument; a pair with no instrument (e.g. ring + pinky)
 *    makes no string.
 * 2. Stretch: the live string follows both pinch points; its note follows the
 *    length (in palm lengths) with hysteresis.
 * 3. Pin: each end freezes where its hand lets go. When both hands have let
 *    go, the string keeps its instrument and note. If a holding hand is out of
 *    view for over 0.5 s while stretching, the string is cancelled.
 * 4. Limit: up to 6 strings. Pinning a 7th removes the oldest with a fade, so
 *    play is never blocked.
 *
 * Two ways to choose the instrument (recognition audit; the user compares
 * them before choosing the default):
 * - 'fingers' (default): the finger pair picks it (instruments.ts).
 * - 'picker': the instrument comes from the on-screen palette
 *   (`setPicker`), and any single-finger pinch on both hands makes a string
 *   (the guide asks for index fingers, the most reliable; a misread finger
 *   then never changes the instrument).
 * A string's instrument can also be changed after it is made (`setInstrument`),
 * to fix a misread.
 *
 * Positions are in camera space (tracking/space.ts), so strings stay put
 * relative to the camera image when the screen or the phone rotates.
 */
import { GESTURES } from '../gestures/config';
import { instrumentForPair, type Finger, type InstrumentId } from './instruments';
import { PitchTracker } from './pitch';
import { dist, type Pt } from '../tracking/space';

export interface StringHand {
  /** Hand track id. */
  id: number;
  /** Pinching finger (stable), or null. */
  finger: Finger | null;
  /** When the current pinch started. */
  pinchSince: number | null;
  /** Changes with each new pinch. */
  pinchSerial: number;
  /** Pinch point in camera space (only meaningful while pinching). */
  point: Pt;
  /** Palm length in camera space. */
  palm: number;
}

export type StringState = 'live' | 'pinned' | 'removing';

export interface TautString {
  id: number;
  instrument: InstrumentId;
  /** The fingers that made it (hand A's, hand B's), as read when it was made. */
  fingers: [Finger, Finger];
  /** How the instrument was chosen: by the finger pair, the palette, or changed afterwards by the player. */
  chosenBy: 'fingers' | 'picker' | 'fixed';
  a: Pt;
  b: Pt;
  /** Hand still holding each end (null once that end is pinned). */
  aHand: number | null;
  bHand: number | null;
  /** MIDI note. */
  note: number;
  state: StringState;
  createdAt: number;
  pinnedAt: number | null;
  removedAt: number | null;
  /** Length in palm lengths when it was pinned (or now, while live). */
  lengthPalms: number;
}

export type StringEvent =
  | { type: 'created'; string: TautString }
  | { type: 'note'; string: TautString }
  | { type: 'pinned'; string: TautString }
  | { type: 'cancelled'; id: number }
  | { type: 'removed'; id: number; reason: 'limit' | 'clear' }
  | { type: 'instrument'; string: TautString; from: InstrumentId }
  | { type: 'no-instrument'; fingers: [Finger, Finger] };

export class StringBoard {
  private list: TautString[] = [];
  private nextId = 1;
  private pitch: PitchTracker | null = null;
  private palm: number | null = null;
  /** Pinch serials already used to make a string (a pinch makes at most one). */
  private used = new Set<string>();
  /** When each holding hand was last seen. */
  private seen = new Map<number, number>();
  /** The instrument picker mode: the palette's instrument for every string, or null (the finger pair decides). */
  private picked: InstrumentId | null = null;

  /** Instrument picker mode: every new string is this instrument; null goes back to finger pairs. */
  setPicker(instrument: InstrumentId | null): void {
    this.picked = instrument;
  }

  get picker(): InstrumentId | null {
    return this.picked;
  }

  /** Changes a string's instrument (fixing a misread). Returns the event, or null if there is no such string. */
  setInstrument(id: number, instrument: InstrumentId): StringEvent | null {
    const s = this.list.find((x) => x.id === id && x.state !== 'removing');
    if (!s || s.instrument === instrument) return null;
    const from = s.instrument;
    s.instrument = instrument;
    s.chosenBy = 'fixed';
    return { type: 'instrument', string: s, from };
  }

  constructor(private readonly cfg = GESTURES.string) {}

  get strings(): readonly TautString[] {
    return this.list;
  }

  /** The string being stretched, if any. */
  get live(): TautString | null {
    return this.list.find((s) => s.state === 'live') ?? null;
  }

  /** Strings that count towards the limit (pinned, not fading out). */
  get pinnedCount(): number {
    return this.list.filter((s) => s.state === 'pinned').length;
  }

  /** Feed the main player's hands (only those in view) for one frame. */
  update(hands: readonly StringHand[], t: number): StringEvent[] {
    const events: StringEvent[] = [];
    for (const h of hands) this.seen.set(h.id, t);
    // Forget faded-out strings.
    this.list = this.list.filter((s) => s.state !== 'removing' || t - (s.removedAt ?? t) < this.cfg.removeFadeMs);

    const live = this.live;
    if (live) this.stretch(live, hands, t, events);
    else this.tryArm(hands, t, events);
    return events;
  }

  private tryArm(hands: readonly StringHand[], t: number, events: StringEvent[]): void {
    const pinching = hands.filter((h) => h.finger && h.pinchSince !== null && !this.used.has(`${h.id}:${h.pinchSerial}`));
    if (pinching.length < 2) return;
    // The two most recent pinches.
    const [h1, h2] = [...pinching].sort((x, y) => y.pinchSince! - x.pinchSince!) as [StringHand, StringHand];
    if (Math.abs(h1.pinchSince! - h2.pinchSince!) > this.cfg.armWindowMs) return;
    this.used.add(`${h1.id}:${h1.pinchSerial}`);
    this.used.add(`${h2.id}:${h2.pinchSerial}`);
    const id = this.picked ?? instrumentForPair(h1.finger!, h2.finger!);
    if (!id) {
      events.push({ type: 'no-instrument', fingers: [h1.finger!, h2.finger!] });
      return;
    }
    // Hand A is whichever is further left in camera space.
    const [ha, hb] = h1.point.x <= h2.point.x ? [h1, h2] : [h2, h1];
    this.pitch = new PitchTracker(id);
    this.palm = (ha.palm + hb.palm) / 2;
    const lengthPalms = dist(ha.point, hb.point) / this.palm;
    const s: TautString = {
      id: this.nextId++,
      instrument: id,
      fingers: [ha.finger!, hb.finger!],
      chosenBy: this.picked ? 'picker' : 'fingers',
      a: { ...ha.point },
      b: { ...hb.point },
      aHand: ha.id,
      bHand: hb.id,
      note: this.pitch.update(lengthPalms),
      state: 'live',
      createdAt: t,
      pinnedAt: null,
      removedAt: null,
      lengthPalms,
    };
    this.list.push(s);
    events.push({ type: 'created', string: s });
  }

  private stretch(s: TautString, hands: readonly StringHand[], t: number, events: StringEvent[]): void {
    const byId = new Map(hands.map((h) => [h.id, h]));
    for (const end of ['a', 'b'] as const) {
      const handId = end === 'a' ? s.aHand : s.bHand;
      if (handId === null) continue;
      const h = byId.get(handId);
      if (!h) {
        // Out of view: cancel after 0.5 s.
        if (t - (this.seen.get(handId) ?? t) > this.cfg.cancelAfterMs) {
          this.list = this.list.filter((x) => x !== s);
          this.pitch = null;
          events.push({ type: 'cancelled', id: s.id });
          return;
        }
        continue;
      }
      if (h.finger) {
        s[end] = { ...h.point };
      } else if (end === 'a') s.aHand = null;
      else s.bHand = null;
    }
    // Palm length: average of the hands in view, smoothed.
    const palms = [s.aHand, s.bHand, ...hands.map((h) => h.id)]
      .map((id) => (id === null ? undefined : byId.get(id)?.palm))
      .filter((p): p is number => p !== undefined && p > 0);
    if (palms.length) {
      const p = palms.reduce((x, y) => x + y, 0) / palms.length;
      this.palm = this.palm === null ? p : this.palm + 0.3 * (p - this.palm);
    }
    if (this.palm && this.pitch) {
      s.lengthPalms = dist(s.a, s.b) / this.palm;
      const note = this.pitch.update(s.lengthPalms);
      if (note !== s.note) {
        s.note = note;
        events.push({ type: 'note', string: s });
      }
    }
    if (s.aHand === null && s.bHand === null) this.pin(s, t, events);
  }

  private pin(s: TautString, t: number, events: StringEvent[]): void {
    const pinned = this.list.filter((x) => x.state === 'pinned').sort((x, y) => (x.pinnedAt ?? 0) - (y.pinnedAt ?? 0));
    if (pinned.length >= this.cfg.maxStrings) {
      const oldest = pinned[0]!;
      oldest.state = 'removing';
      oldest.removedAt = t;
      events.push({ type: 'removed', id: oldest.id, reason: 'limit' });
    }
    s.state = 'pinned';
    s.pinnedAt = t;
    this.pitch = null;
    events.push({ type: 'pinned', string: s });
  }

  /** Can the string be plucked at time t? (pinned and settled) */
  pluckable(s: TautString, t: number): boolean {
    return s.state === 'pinned' && s.pinnedAt !== null && t - s.pinnedAt >= this.cfg.settleMs;
  }

  /** Removes every string with a fade. */
  clear(t: number): StringEvent[] {
    const events: StringEvent[] = [];
    for (const s of this.list) {
      if (s.state === 'removing') continue;
      s.state = 'removing';
      s.removedAt = t;
      s.aHand = null;
      s.bHand = null;
      events.push({ type: 'removed', id: s.id, reason: 'clear' });
    }
    this.pitch = null;
    return events;
  }

  /**
   * Starts over: no strings at all (none fading) and string ids from 1, so a
   * decision log (which starts with a reset) replays with the same ids. The
   * instrument picker is kept: it is a setting, logged when a log starts.
   */
  reset(): void {
    this.list = [];
    this.nextId = 1;
    this.resetHands();
  }

  /** Forgets which pinches were used (after a player switch, pinch states start over). */
  resetHands(): void {
    this.used.clear();
    this.seen.clear();
  }
}
