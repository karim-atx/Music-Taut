/**
 * Strings (PLAN.md, Gesture system: String lifecycle). Pure.
 *
 * 1. Arm: both hands hold a pinch, the first started at most 1.5 s before the
 *    second (`armWindowMs`), the hands are of a similar size and at least a
 *    palm length apart (a phantom copy of a hand never makes a string). The
 *    finger pair picks the instrument; a pair with no instrument (e.g. ring +
 *    pinky) makes no string.
 * 2. Stretch: the live string follows both pinch points; its note follows the
 *    length (in palm lengths) with hysteresis.
 * 3. Slip and re-grab (Round 3; QA round 2): when an end's pinch ends, or its
 *    hand is lost, the end stops where the fingers were last closed and slips.
 *    A pinch by the same hand, or by another of the player's hands near the
 *    end, picks it up again: the same string goes on. A slipping end waits up
 *    to `slipHeldMs` while the other end is held; once no end is held, the
 *    ends pin `finalReleaseMs` after a release by opening, or `regrabMs`
 *    after the last hand was lost.
 * 4. Pin: when both ends have pinned, the string keeps its instrument and
 *    note. If both holding hands are out of view for `bothGoneMs`, it pins at
 *    its last steady length (each end where its fingers were last closed),
 *    or is dropped if it was barely held or pulled (not meant).
 * 5. Limit: up to 6 strings. Pinning a 7th removes the oldest with a fade, so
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
 * 6. Edit (Phase 1b): a pinned string can be held and moved (`grab`, `drag`,
 *    `drop`): the whole string, or one end, which re-tunes it with the same
 *    length-to-note rule and hysteresis as making it. Touch, the mouse and
 *    the hand tools all use this. `remove` deletes one string.
 *
 * 7. Undo: every change to the pinned strings (made, deleted, cleared, moved,
 *    re-tuned, another instrument or style) keeps how they were before, the
 *    last `UNDO_STEPS` of them; `undo` goes back one. A string that the limit
 *    removed comes back with the undo of the string that pushed it out.
 *
 * Positions are in camera space (tracking/space.ts), so strings stay put
 * relative to the camera image when the screen or the phone rotates.
 */
import { GESTURES } from '../gestures/config';
import { instrumentForPair, type Finger, type InstrumentId } from './instruments';
import { PitchTracker, clampOctave } from './pitch';
import { DEFAULT_SCALE, type ScaleId } from './scales';
import { SONG_STRINGS } from './songs';
import { DEFAULT_STYLE, type StyleId } from './styles';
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
  /** The held pinch's gap is still closed this frame (PinchState.closed): the end may pin here. Default true. */
  closed?: boolean;
  /** The fingers are opening: the pinch is about to end. */
  opening?: boolean;
}

/** One end of the live string: its recent positions while held, and its slip. */
interface EndTrack {
  history: { t: number; p: Pt; closed: boolean }[];
  /** The hand that held it (while slipping, for a re-grab by the same hand). */
  hand: number;
  /** The pinch serial it was held with. */
  serial: number;
}

export type StringState = 'live' | 'pinned' | 'removing';

export interface TautString {
  id: number;
  instrument: InstrumentId;
  /** Playing style (styles.ts): the one chosen on screen when it was made, or changed since. */
  style: StyleId;
  /** The fingers that made it (hand A's, hand B's), as read when it was made. */
  fingers: [Finger, Finger];
  /** How the instrument was chosen: by the finger pair, the palette, drawn by touch, or changed afterwards by the player. */
  chosenBy: 'fingers' | 'picker' | 'fixed' | 'touch';
  a: Pt;
  b: Pt;
  /** Hand still holding each end (null once that end slips or is pinned). */
  aHand: number | null;
  bHand: number | null;
  /** When each end started slipping (its pinch ended or its hand was lost), or null: it can still be re-grabbed. */
  aSlip: number | null;
  bSlip: number | null;
  /** While slipping: when that end will pin unless it is re-grabbed (for the countdown ring). */
  aPinAt: number | null;
  bPinAt: number | null;
  /** MIDI note; a half (63.5) is a quarter tone. */
  note: number;
  /** The scale its note was chosen from (for its name and its chords). */
  scale: ScaleId;
  /** Octaves its instrument was moved by when it was made. */
  octave: number;
  state: StringState;
  createdAt: number;
  pinnedAt: number | null;
  removedAt: number | null;
  /** Length in palm lengths when it was pinned (or now, while live). */
  lengthPalms: number;
  /** The palm length (camera space) its length is measured in, from when it was made. */
  palm: number;
  /** The longest it was while live (palm lengths): a string pinned much shorter than this let go too soon (Round 3). */
  maxLengthPalms: number;
}

export type StringEvent =
  | { type: 'created'; string: TautString }
  | { type: 'note'; string: TautString }
  | { type: 'pinned'; string: TautString }
  | { type: 'cancelled'; id: number }
  /** An end of the live string: started slipping (why), was re-grabbed (by which hand), or pinned after its grace. */
  | { type: 'end'; string: TautString; end: 'a' | 'b'; what: 'slip'; why: 'released' | 'lost' }
  | { type: 'end'; string: TautString; end: 'a' | 'b'; what: 'regrab'; hand: number; sameHand: boolean; afterMs: number }
  | { type: 'end'; string: TautString; end: 'a' | 'b'; what: 'pinned' }
  | { type: 'removed'; id: number; reason: 'limit' | 'clear' | 'delete' | 'undo' }
  /** One change taken back; `changed`: the strings that are there again or different (their old sound should stop). */
  | { type: 'undone'; what: UndoKind; changed: number[] }
  /** Put down after being moved, or after an end was dragged to re-tune it. */
  | { type: 'edited'; string: TautString; what: 'move' | 'retune' }
  /** Its sound stops; the string stays. */
  | { type: 'muted'; string: TautString }
  | { type: 'instrument'; string: TautString; from: InstrumentId }
  | { type: 'style'; string: TautString; from: StyleId }
  | { type: 'no-instrument'; fingers: [Finger, Finger] };

export type UndoKind = 'make' | 'delete' | 'clear' | 'move' | 'retune' | 'instrument' | 'style';

/** How many changes can be taken back. */
export const UNDO_STEPS = 50;

/** What of a string is held: all of it, or one end. */
export type StringPart = 'whole' | 'a' | 'b';

/** A string being moved. */
interface Grab {
  id: number;
  part: StringPart;
  /** Where it was taken hold of, and where its ends were then. */
  from: Pt;
  a: Pt;
  b: Pt;
  note: number;
  scale: ScaleId;
  lengthPalms: number;
  pitch: PitchTracker;
  moved: boolean;
  /** The pinned strings before it was taken hold of (for undo). */
  before: TautString[];
}

/** Re-tuning never makes a string shorter than this (palm lengths). */
export const MIN_EDIT_PALMS = 0.5;

export class StringBoard {
  private list: TautString[] = [];
  private nextId = 1;
  private pitch: PitchTracker | null = null;
  private palm: number | null = null;
  /** Pinch serials already used to make a string (a pinch makes at most one). */
  private used = new Set<string>();
  /** The live string's ends. */
  private ends: Record<'a' | 'b', EndTrack | null> = { a: null, b: null };
  /** Since when no end of the live string is held, and how the last one let go (QA round 2: the final release). */
  private noneHeld: { since: number; why: 'released' | 'lost' } | null = null;
  /** The instrument picker mode: the palette's instrument for every string, or null (the finger pair decides). */
  private picked: InstrumentId | null = null;

  /** Instrument picker mode: every new string is this instrument; null goes back to finger pairs. */
  setPicker(instrument: InstrumentId | null): void {
    this.picked = instrument;
  }

  get picker(): InstrumentId | null {
    return this.picked;
  }

  /** The style chosen on screen: every new string gets it. */
  private styleNow: StyleId = DEFAULT_STYLE;

  setStyle(style: StyleId): void {
    this.styleNow = style;
  }

  get style(): StyleId {
    return this.styleNow;
  }

  /** The scale chosen in the settings: new strings take their notes from it, and so does a string that is re-tuned. */
  scale: ScaleId = DEFAULT_SCALE;

  /** Octave shifts chosen in the settings, for new strings. */
  private shifts: Partial<Record<InstrumentId, number>> = {};

  octave(id: InstrumentId): number {
    return this.shifts[id] ?? 0;
  }

  /** Moves an instrument's 2 octaves up or down (kept within Instrument.octaves). */
  setOctave(id: InstrumentId, octave: number): void {
    this.shifts[id] = clampOctave(id, octave);
  }

  /** Length to note for a new string of this instrument. */
  tracker(id: InstrumentId, octave = this.octave(id)): PitchTracker {
    return new PitchTracker(id, this.scale, octave);
  }

  /** Changes a string's style. Returns the event, or null if nothing changed. */
  setStringStyle(id: number, style: StyleId): StringEvent | null {
    const s = this.list.find((x) => x.id === id && x.state !== 'removing');
    if (!s || s.style === style) return null;
    if (s.state === 'pinned') this.remember('style');
    const from = s.style;
    s.style = style;
    return { type: 'style', string: s, from };
  }

  /** Changes a string's instrument (fixing a misread). Returns the event, or null if there is no such string. */
  setInstrument(id: number, instrument: InstrumentId): StringEvent | null {
    const s = this.list.find((x) => x.id === id && x.state !== 'removing');
    if (!s || s.instrument === instrument) return null;
    if (s.state === 'pinned') this.remember('instrument');
    const from = s.instrument;
    s.instrument = instrument;
    s.chosenBy = 'fixed';
    return { type: 'instrument', string: s, from };
  }

  constructor(private readonly cfg = GESTURES.string) {}

  /** Strings being moved, by who holds them ('touch', or a hand). */
  private grabs = new Map<string, Grab>();
  /** Strings just put down ignore plucks until this time (the hand that moved them is right there). */
  private quiet = new Map<number, number>();
  /** When the hands let go of a string they made, by its id: its fingers are clear of it `settleMs` later. */
  private openedAt = new Map<number, number>();

  /** What can be undone, oldest first: the change, and the pinned strings before it. */
  private history: { what: UndoKind; before: TautString[] }[] = [];

  private snapshot(): TautString[] {
    const held = new Map([...this.grabs.values()].map((g) => [g.id, g]));
    return this.list
      .filter((s) => s.state === 'pinned')
      .map((s) => {
        const g = held.get(s.id);
        return structuredClone(g ? { ...s, a: g.a, b: g.b, note: g.note, scale: g.scale, lengthPalms: g.lengthPalms } : s);
      });
  }

  private remember(what: UndoKind, before = this.snapshot()): void {
    this.history.push({ what, before });
    if (this.history.length > UNDO_STEPS) this.history.shift();
  }

  get canUndo(): boolean {
    return this.history.length > 0;
  }

  /** Nothing before this can be undone (another player took over). */
  forgetHistory(): void {
    this.history = [];
  }

  /** Takes back the last change to the pinned strings. A string being stretched is left alone. */
  undo(t: number): StringEvent[] {
    // Something is being moved right now: that move is what gets undone.
    if (this.grabs.size) {
      const held = [...this.grabs.values()].filter((g) => g.moved);
      for (const holder of [...this.grabs.keys()]) this.cancelGrab(holder);
      if (held.length) return [{ type: 'undone', what: held[0]!.part === 'whole' ? 'move' : 'retune', changed: held.map((g) => g.id) }];
    }
    const h = this.history.pop();
    if (!h) return [];
    const events: StringEvent[] = [];
    const changed: number[] = [];
    for (const s of this.list) {
      if (s.state !== 'pinned' || h.before.some((x) => x.id === s.id)) continue;
      this.fade(s, t);
      events.push({ type: 'removed', id: s.id, reason: 'undo' });
    }
    for (const was of h.before) {
      const now = this.list.find((x) => x.id === was.id);
      if (now && JSON.stringify(now) === JSON.stringify(was)) continue;
      if (now) Object.assign(now, structuredClone(was));
      else this.list.push(structuredClone(was));
      this.quiet.set(was.id, t + this.cfg.settleMs);
      changed.push(was.id);
    }
    events.push({ type: 'undone', what: h.what, changed });
    return events;
  }

  private pinnedString(id: number): TautString | null {
    return this.list.find((s) => s.id === id && s.state === 'pinned') ?? null;
  }

  /** Is somebody moving this string? */
  held(id: number): boolean {
    return [...this.grabs.values()].some((g) => g.id === id);
  }

  /** Takes hold of a pinned string, or of one of its ends, at `at`. False if it is gone or already held. */
  grab(holder: string, id: number, part: StringPart, at: Pt): boolean {
    const s = this.pinnedString(id);
    if (!s || this.held(id) || this.grabs.has(holder)) return false;
    this.grabs.set(holder, { id, part, from: { ...at }, a: { ...s.a }, b: { ...s.b }, note: s.note, scale: s.scale, lengthPalms: s.lengthPalms, pitch: this.tracker(s.instrument, s.octave).resume(s.note), moved: false, before: this.snapshot() });
    return true;
  }

  /** The holder moved to `at`: the string follows; dragging an end changes its length and its note. */
  drag(holder: string, at: Pt): StringEvent[] {
    const g = this.grabs.get(holder);
    const s = g && this.pinnedString(g.id);
    if (!g || !s) return [];
    const dx = at.x - g.from.x;
    const dy = at.y - g.from.y;
    if (dx !== 0 || dy !== 0) g.moved = true;
    if (g.part === 'whole') {
      s.a = { x: g.a.x + dx, y: g.a.y + dy };
      s.b = { x: g.b.x + dx, y: g.b.y + dy };
      return [];
    }
    const fixed = g.part === 'a' ? g.b : g.a;
    const end = { x: g[g.part].x + dx, y: g[g.part].y + dy };
    const min = MIN_EDIT_PALMS * s.palm;
    const len = dist(end, fixed);
    if (len < min) {
      // Never shorter than this: it stops there, on the side it came from.
      const from = len > 1e-6 ? end : g[g.part];
      const d = dist(from, fixed) || 1;
      end.x = fixed.x + ((from.x - fixed.x) / d) * min;
      end.y = fixed.y + ((from.y - fixed.y) / d) * min;
    }
    s[g.part] = end;
    if (!(s.palm > 0)) return [];
    s.lengthPalms = dist(s.a, s.b) / s.palm;
    const note = g.pitch.update(s.lengthPalms);
    if (note === s.note) return [];
    s.note = note;
    s.scale = this.scale;
    return [{ type: 'note', string: s }];
  }

  /** Lets go of it: it stays where it is, or is deleted (`remove`). */
  drop(holder: string, t: number, remove = false): StringEvent[] {
    const g = this.grabs.get(holder);
    if (!g) return [];
    const before = this.snapshot();
    this.grabs.delete(holder);
    const s = this.pinnedString(g.id);
    if (!s) return [];
    if (remove) return this.remove(s.id, t, before);
    if (g.moved) this.remember(g.part === 'whole' ? 'move' : 'retune', before);
    this.quiet.set(s.id, t + this.cfg.settleMs);
    return g.moved ? [{ type: 'edited', string: s, what: g.part === 'whole' ? 'move' : 'retune' }] : [];
  }

  /** Puts a held string back as it was when it was taken hold of. */
  cancelGrab(holder: string): void {
    const g = this.grabs.get(holder);
    this.grabs.delete(holder);
    const s = g && this.pinnedString(g.id);
    if (!g || !s) return;
    s.a = g.a;
    s.b = g.b;
    s.note = g.note;
    s.scale = g.scale;
    s.lengthPalms = g.lengthPalms;
  }

  /** Deletes one pinned string, with the fade. */
  remove(id: number, t: number, before = this.snapshot()): StringEvent[] {
    const s = this.pinnedString(id);
    if (!s) return [];
    this.remember('delete', before);
    this.fade(s, t);
    return [{ type: 'removed', id, reason: 'delete' }];
  }

  private fade(s: TautString, t: number): void {
    s.state = 'removing';
    s.removedAt = t;
    for (const [holder, g] of this.grabs) if (g.id === s.id) this.grabs.delete(holder);
  }

  /** Stops a string's sound. */
  mute(id: number): StringEvent[] {
    const s = this.pinnedString(id);
    return s ? [{ type: 'muted', string: s }] : [];
  }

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
    this.expire(t);

    const live = this.live;
    if (live) this.stretch(live, hands, t, events);
    else this.tryArm(hands, t, events);
    return events;
  }

  /** Forgets strings that have faded out (each frame; by itself when there is no hand tracking). */
  expire(t: number): void {
    this.list = this.list.filter((s) => s.state !== 'removing' || t - (s.removedAt ?? t) < this.cfg.removeFadeMs);
    // (An undone string comes back long after its hands let go.)
    for (const id of [...this.openedAt.keys()]) if (!this.list.some((s) => s.id === id)) this.openedAt.delete(id);
  }

  private tryArm(hands: readonly StringHand[], t: number, events: StringEvent[]): void {
    const pinching = hands.filter((h) => h.finger && h.pinchSince !== null && !this.used.has(`${h.id}:${h.pinchSerial}`));
    if (pinching.length < 2) return;
    // The two most recent pinches.
    const [h1, h2] = [...pinching].sort((x, y) => y.pinchSince! - x.pinchSince!) as [StringHand, StringHand];
    if (Math.abs(h1.pinchSince! - h2.pinchSince!) > this.cfg.armWindowMs) return;
    // Phantom guard: hands of a similar size, a palm length or more apart.
    const small = Math.min(h1.palm, h2.palm);
    const big = Math.max(h1.palm, h2.palm);
    if (!(big > 0) || small / big < this.cfg.armMinPalmRatio) return;
    if (dist(h1.point, h2.point) < this.cfg.armMinApartPalms * ((h1.palm + h2.palm) / 2)) return;
    this.used.add(`${h1.id}:${h1.pinchSerial}`);
    this.used.add(`${h2.id}:${h2.pinchSerial}`);
    const id = this.picked ?? instrumentForPair(h1.finger!, h2.finger!);
    if (!id) {
      events.push({ type: 'no-instrument', fingers: [h1.finger!, h2.finger!] });
      return;
    }
    // Hand A is whichever is further left in camera space.
    const [ha, hb] = h1.point.x <= h2.point.x ? [h1, h2] : [h2, h1];
    this.pitch = this.tracker(id);
    this.palm = (ha.palm + hb.palm) / 2;
    const lengthPalms = dist(ha.point, hb.point) / this.palm;
    const s: TautString = {
      id: this.nextId++,
      instrument: id,
      style: this.styleNow,
      fingers: [ha.finger!, hb.finger!],
      chosenBy: this.picked ? 'picker' : 'fingers',
      a: { ...ha.point },
      b: { ...hb.point },
      aHand: ha.id,
      bHand: hb.id,
      aSlip: null,
      bSlip: null,
      aPinAt: null,
      bPinAt: null,
      note: this.pitch.update(lengthPalms),
      scale: this.scale,
      octave: this.octave(id),
      state: 'live',
      createdAt: t,
      pinnedAt: null,
      removedAt: null,
      lengthPalms,
      palm: this.palm,
      maxLengthPalms: lengthPalms,
    };
    this.list.push(s);
    this.ends = {
      a: { history: [{ t, p: { ...ha.point }, closed: true }], hand: ha.id, serial: ha.pinchSerial },
      b: { history: [{ t, p: { ...hb.point }, closed: true }], hand: hb.id, serial: hb.pinchSerial },
    };
    events.push({ type: 'created', string: s });
  }

  /** Where an end pins when its pinch ends at `t`: the last closed frame in the recent history, else `pinRewindMs` before. */
  private pinPoint(e: EndTrack, t: number): Pt {
    const h = e.history.filter((x) => x.t >= t - this.cfg.pinHistoryMs);
    const closed = [...h].reverse().find((x) => x.closed);
    if (closed) return { ...closed.p };
    const before = [...e.history].reverse().find((x) => x.t <= t - this.cfg.pinRewindMs) ?? e.history[0];
    return before ? { ...before.p } : { x: 0, y: 0 };
  }

  private stretch(s: TautString, hands: readonly StringHand[], t: number, events: StringEvent[]): void {
    const byId = new Map(hands.map((h) => [h.id, h]));
    const holders = new Set([s.aHand, s.bHand].filter((x): x is number => x !== null));
    // Pass 1: held ends follow their pinch; an end whose pinch ended (or whose hand is lost) starts slipping.
    let lastWhy: 'released' | 'lost' | null = null;
    for (const end of ['a', 'b'] as const) {
      const e = this.ends[end];
      const handId = end === 'a' ? s.aHand : s.bHand;
      if (!e || handId === null) continue;
      const h = byId.get(handId);
      if (h && h.finger) {
        // Held: the end follows the pinch point; while the fingers are opening it stays where they last held it.
        s[end] = h.opening ? this.pinPoint(e, t) : { ...h.point };
        e.history.push({ t, p: { ...h.point }, closed: h.closed ?? true });
        while (e.history.length > 1 && e.history[0]!.t < t - this.cfg.pinHistoryMs - 200) e.history.shift();
        continue;
      }
      // The pinch ended (hand in view, not pinching) or the hand is lost: the end slips from where it was last closed.
      s[end] = this.pinPoint(e, t);
      if (end === 'a') {
        s.aHand = null;
        s.aSlip = t;
      } else {
        s.bHand = null;
        s.bSlip = t;
      }
      lastWhy = h ? 'released' : 'lost';
      events.push({ type: 'end', string: s, end, what: 'slip', why: lastWhy });
    }
    if (s.aHand === null && s.bHand === null) this.noneHeld ??= { since: t, why: lastWhy ?? 'released' };
    else this.noneHeld = null;

    // Both hands gone too soon, or before the string was pulled out: it was not meant, so it is dropped, not pinned.
    const { a, b } = this.ends;
    if (this.noneHeld && a && b && !byId.has(a.hand) && !byId.has(b.hand) && t > this.noneHeld.since + this.cfg.bothGoneMs) {
      const length = this.palm ? dist(s.a, s.b) / this.palm : 0;
      if (this.noneHeld.since - s.createdAt < this.cfg.bothGoneMinHeldMs || length < this.cfg.bothGoneMinPalms) {
        this.forgetLive();
        events.push({ type: 'cancelled', id: s.id });
        return;
      }
    }

    // Pass 2: slipping ends are re-grabbed, or pin when their time is up.
    const palm = this.palm ?? 0;
    for (const end of ['a', 'b'] as const) {
      const e = this.ends[end];
      const slip = end === 'a' ? s.aSlip : s.bSlip;
      if (!e || slip === null) continue;
      const otherHeld = (end === 'a' ? s.bHand : s.aHand) !== null;
      // Both hands out of view: the string pins at its last steady length after `bothGoneMs` (PLAN.md), unless a hand
      // comes back first.
      const bothGone = !!this.ends.a && !!this.ends.b && !byId.has(this.ends.a.hand) && !byId.has(this.ends.b.hand);
      const pinAt = otherHeld
        ? slip + this.cfg.slipHeldMs
        : bothGone
          ? this.noneHeld!.since + this.cfg.bothGoneMs
          : this.noneHeld!.since + (this.noneHeld!.why === 'released' ? this.cfg.finalReleaseMs : this.cfg.regrabMs);
      const shown = pinAt;
      if (end === 'a') s.aPinAt = shown;
      else s.bPinAt = shown;
      // A pinch by the same hand, or another of the player's hands near the end, picks it up again. The end's own
      // hand first; never a much smaller hand (a phantom copy; QA round 2, gestures F13).
      const candidates = hands.filter((h) => {
        if (!h.finger || holders.has(h.id) || this.used.has(`${h.id}:${h.pinchSerial}`)) return false;
        if (h.id === e.hand && h.pinchSerial === e.serial) return false; // the pinch that just ended (a coasting hand keeps it)
        if (palm > 0 && h.palm < this.cfg.armMinPalmRatio * palm) return false;
        const r = (h.id === e.hand ? this.cfg.regrabSamePalms : this.cfg.regrabPalms) * palm;
        return dist(h.point, s[end]) <= r;
      });
      const grab = candidates.find((h) => h.id === e.hand) ?? candidates.sort((x, y) => dist(x.point, s[end]) - dist(y.point, s[end]))[0];
      if (grab && t <= pinAt) {
        this.used.add(`${grab.id}:${grab.pinchSerial}`);
        if (end === 'a') {
          s.aHand = grab.id;
          s.aSlip = null;
          s.aPinAt = null;
        } else {
          s.bHand = grab.id;
          s.bSlip = null;
          s.bPinAt = null;
        }
        holders.add(grab.id);
        this.noneHeld = null;
        this.ends[end] = { history: [{ t, p: { ...grab.point }, closed: grab.closed ?? true }], hand: grab.id, serial: grab.pinchSerial };
        s[end] = { ...grab.point };
        events.push({ type: 'end', string: s, end, what: 'regrab', hand: grab.id, sameHand: grab.id === e.hand, afterMs: t - slip });
        continue;
      }
      if (t > pinAt) {
        if (end === 'a') {
          s.aSlip = null;
          s.aPinAt = null;
        } else {
          s.bSlip = null;
          s.bPinAt = null;
        }
        this.ends[end] = null;
        events.push({ type: 'end', string: s, end, what: 'pinned' });
      }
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
      s.palm = this.palm;
      s.maxLengthPalms = Math.max(s.maxLengthPalms, s.lengthPalms);
      const note = this.pitch.update(s.lengthPalms);
      if (note !== s.note) {
        s.note = note;
        events.push({ type: 'note', string: s });
      }
    }
    if (s.aHand === null && s.bHand === null && s.aSlip === null && s.bSlip === null) this.pin(s, t, events);
  }

  /** A string drawn by touch or mouse: pinned at once. `palm`: the length its pitch is measured in (camera space). */
  add(a: Pt, b: Pt, palm: number, instrument: InstrumentId, t: number): StringEvent[] {
    const lengthPalms = dist(a, b) / palm;
    const s: TautString = {
      id: this.nextId++,
      instrument,
      style: this.styleNow,
      fingers: ['index', 'index'],
      chosenBy: 'touch',
      a: { ...a },
      b: { ...b },
      aHand: null,
      bHand: null,
      aSlip: null,
      bSlip: null,
      aPinAt: null,
      bPinAt: null,
      note: this.tracker(instrument).update(lengthPalms),
      scale: this.scale,
      octave: this.octave(instrument),
      state: 'live',
      createdAt: t,
      pinnedAt: null,
      removedAt: null,
      lengthPalms,
      palm,
      maxLengthPalms: lengthPalms,
    };
    const events: StringEvent[] = [{ type: 'created', string: s }];
    this.remember('make');
    this.settle(s, t, events);
    this.list.push(s);
    return events;
  }

  /** Clears the board and sets up these strings (a song's: model/songs.ts), all as one step for undo. Returns their events; ids in order. */
  arrange(strings: readonly { a: Pt; b: Pt; note: number }[], palm: number, instrument: InstrumentId, scale: ScaleId, t: number): StringEvent[] {
    const before = this.snapshot();
    const events = this.clear(t);
    // One step, not two.
    if (before.length) this.history.pop();
    this.remember('make', before);
    for (const { a, b, note } of strings.slice(0, SONG_STRINGS)) {
      const lengthPalms = dist(a, b) / palm;
      const s: TautString = {
        id: this.nextId++, instrument, style: DEFAULT_STYLE, fingers: ['index', 'index'], chosenBy: 'touch', a: { ...a }, b: { ...b },
        aHand: null, bHand: null, aSlip: null, bSlip: null, aPinAt: null, bPinAt: null,
        note, scale, octave: 0, state: 'pinned', createdAt: t, pinnedAt: t, removedAt: null, lengthPalms, palm, maxLengthPalms: lengthPalms,
      };
      this.list.push(s);
      events.push({ type: 'pinned', string: s });
    }
    return events;
  }

  private pin(s: TautString, t: number, events: StringEvent[]): void {
    this.remember('make');
    const letGo = this.noneHeld?.since ?? t;
    this.settle(s, t, events);
    // The fingers opened a while ago: the wait before it can be played counts from then.
    this.openedAt.set(s.id, Math.min(t, letGo));
    this.pitch = null;
    this.ends = { a: null, b: null };
    this.noneHeld = null;
  }

  /** The string is pinned; over the limit, the oldest goes. */
  private settle(s: TautString, t: number, events: StringEvent[]): void {
    const pinned = this.list.filter((x) => x.state === 'pinned').sort((x, y) => (x.pinnedAt ?? 0) - (y.pinnedAt ?? 0));
    if (pinned.length >= this.cfg.maxStrings) {
      const oldest = pinned[0]!;
      this.fade(oldest, t);
      events.push({ type: 'removed', id: oldest.id, reason: 'limit' });
    }
    s.state = 'pinned';
    s.pinnedAt = t;
    events.push({ type: 'pinned', string: s });
  }

  /** Forgets the string being stretched, if any (no fade, nothing pinned). */
  private forgetLive(): void {
    this.list = this.list.filter((x) => x.state !== 'live');
    this.pitch = null;
    this.ends = { a: null, b: null };
    this.noneHeld = null;
  }

  /** Can the string be plucked at time t? (pinned and settled) */
  pluckable(s: TautString, t: number): boolean {
    return s.state === 'pinned' && s.pinnedAt !== null && t - (this.openedAt.get(s.id) ?? s.pinnedAt) >= this.cfg.settleMs && t >= (this.quiet.get(s.id) ?? -Infinity);
  }

  /** Removes every string with a fade (`keepLive`: all but a string still being stretched). */
  clear(t: number, keepLive = false): StringEvent[] {
    if (this.pinnedCount) this.remember('clear');
    const events: StringEvent[] = [];
    for (const s of this.list) {
      if (s.state === 'removing' || (keepLive && s.state === 'live')) continue;
      const wasLive = s.state === 'live';
      this.fade(s, t);
      s.aHand = null;
      s.bHand = null;
      s.aSlip = null;
      s.bSlip = null;
      s.aPinAt = null;
      s.bPinAt = null;
      if (wasLive) {
        this.pitch = null;
        this.ends = { a: null, b: null };
        this.noneHeld = null;
      }
      events.push({ type: 'removed', id: s.id, reason: 'clear' });
    }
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
    this.grabs.clear();
    this.history = [];
    this.quiet.clear();
    this.openedAt.clear();
    this.ends = { a: null, b: null };
    this.noneHeld = null;
    this.resetHands();
  }

  /** Swaps left and right: a mirrored camera gave way to one that is not (or back), and strings stay where they are on screen. */
  flip(): void {
    const all = [...this.list, ...this.history.flatMap((h) => h.before)];
    for (const s of all) {
      s.a = { x: -s.a.x, y: s.a.y };
      s.b = { x: -s.b.x, y: s.b.y };
    }
  }

  /** The hands are gone for good (the camera stopped or changed): a string being stretched fades, the others stay. */
  dropLive(t: number): void {
    const s = this.live;
    if (s) this.fade(s, t);
    this.pitch = null;
    this.ends = { a: null, b: null };
    this.noneHeld = null;
    for (const holder of [...this.grabs.keys()]) this.drop(holder, t);
    this.resetHands();
  }

  /** Forgets which pinches were used (after a player switch, pinch states start over). */
  resetHands(): void {
    this.used.clear();
  }
}
