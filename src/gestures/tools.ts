/**
 * Hand tools: one-hand gestures on strings already on screen (PLAN.md, One-hand tools). Pure.
 *
 * - **Mute:** an open palm brought to a ringing string and rested on it (not one that happened to be there already).
 * - **Grab:** an open hand near a string closes into a fist and holds it: the string moves with the fist, and drops
 *   when it opens. Carried or thrown out of the picture, it is deleted.
 * - **Re-tune:** one hand pinches at a string's end and moves it, once 300 ms have passed in which the other hand
 *   could have started a new string.
 *
 * They must never happen by accident, so every rule is strict: only the player's tracked hands, slow, clearly shaped,
 * for a moment, right at a string that was not just made or just plucked by that hand; nothing while a string is
 * being made, and no mute or grab while any hand pinches. Making a new string always wins: if the other hand joins
 * after all, the string being re-tuned goes back as it was. Pinches and plucks are only read here, never changed.
 */
import type { StringBoard, StringEvent, TautString } from '../model/strings';
import { dist, type Pt } from '../tracking/space';
import { FINGERS, type Finger } from '../model/instruments';
import { LM, type HandFrame } from '../tracking/types';
import { TIP, isFist } from './pinch';
import { nearest } from './touch';

export const TOOLS = {
  /** Open hand: every fingertip at least this × its knuckle's distance from the wrist (straight fingers read 1.7–1.9). */
  openReach: 1.6,
  /** A string this young is still being made: hands are at its ends. */
  settleMs: 800,
  mute: {
    /** The palm's centre within this of the string, palm lengths. */
    nearPalms: 0.35,
    /** Resting this long, moving less than `stillPalms` in all. */
    holdMs: 600,
    stillPalms: 0.2,
    /** The hand came to the string on purpose: it was this far from it, palm lengths, less than `fromMs` before resting … */
    fromPalms: 0.8,
    fromMs: 1000,
    /** Not a hand that plucked it this recently: it is still playing. */
    afterPluckMs: 900,
  },
  grab: {
    nearPalms: 0.5,
    /** The hand was open this recently. */
    openWithinMs: 600,
    /** The fist has been held this long … */
    holdMs: 400,
    /** … moving less than this since it closed. */
    stillPalms: 0.4,
    /** Not a fist for this long: it let go. */
    openMs: 150,
    /** The hand gone for this long: it let go too, or (near the edge, or moving out) took the string with it. */
    lostMs: 400,
    edgePalms: 0.6,
    /** Speed outwards that counts as thrown, palm lengths per second. */
    throwSpeed: 3,
  },
  retune: {
    /** The pinch starts within this of the end, palm lengths. */
    nearPalms: 0.35,
    /** Time for the other hand to join and make a new string. */
    waitMs: 300,
    /** Nothing changes until the pinch has moved this far: a pinch that just happens there does nothing. */
    slackPalms: 0.5,
  },
};

export interface ToolHand {
  id: number;
  hand: HandFrame;
  /** Seen this frame (not coasting). */
  tracked: boolean;
  /** Palm centre and pinch point, camera space. */
  centre: Pt;
  point: Pt;
  palm: number;
  finger: Finger | null;
  /** A pinch is building up. */
  pending: boolean;
  pinchSerial: number;
  pinchSince: number | null;
  /** The held pinch is still closed this frame. */
  closed: boolean;
}

export interface Area {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export type ToolUse = { tool: 'mute' | 'grab' | 'retune'; stringId: number; handId: number };

/** Every finger straight out: an open palm. */
export function isOpenPalm(hand: HandFrame, reach = TOOLS.openReach): boolean {
  const w = hand.worldLandmarks;
  const wrist = w[LM.WRIST]!;
  const d = (i: number) => Math.hypot(w[i]!.x - wrist.x, w[i]!.y - wrist.y, w[i]!.z - wrist.z);
  return FINGERS.every((f) => d(TIP[f]) > d(TIP[f] - 3) * reach);
}

interface Seen {
  t: number;
  centre: Pt;
}

interface HandMemory {
  recent: Seen[];
  /** Resting open on this string since. */
  rest: { id: number; since: number; at: Pt; done: boolean } | null;
  /** Last seen open, and near which string. */
  open: { t: number; id: number | null };
  fist: { since: number; at: Pt; id: number | null } | null;
  grab: { id: number; lastFist: number; lastSeen: number; at: Pt } | null;
  pinch: { serial: number; t: number; id: number; end: 'a' | 'b'; at: Pt; held: boolean; last: Pt; dead: boolean } | null;
  serial: number;
}

export class HandTools {
  enabled = false;
  private hands = new Map<number, HandMemory>();
  /** When each string was last plucked, by which hand (null: touch); gone once it was muted. */
  private rings = new Map<number, { t: number; hand: number | null }>();
  /** Tools used on the last frame (tests, the audit). */
  used: ToolUse[] = [];

  constructor(private readonly cfg = TOOLS) {}

  reset(): void {
    this.hands.clear();
    this.rings.clear();
    this.used = [];
  }

  /** Off: whatever a hand holds is put down. */
  setEnabled(on: boolean, board: StringBoard, t: number): StringEvent[] {
    this.enabled = on;
    const out: StringEvent[] = [];
    if (!on) for (const id of this.hands.keys()) out.push(...board.drop(holder(id), t));
    if (!on) this.hands.clear();
    return out;
  }

  plucked(stringId: number, hand: number | null, t: number): void {
    this.rings.set(stringId, { t, hand });
  }

  /** The hand that plucked it is still going over it (the rest of its swipe). */
  brushed(stringId: number, hand: number, t: number): void {
    const ring = this.rings.get(stringId);
    if (ring?.hand === hand) ring.t = t;
  }

  muted(stringId: number): void {
    this.rings.delete(stringId);
  }

  /** `strings`: the pinned strings as they are on screen; `ringsFor`: how long a string can still be heard, ms. */
  update(hands: readonly ToolHand[], board: StringBoard, area: Area, ringsFor: (s: TautString) => number, t: number): StringEvent[] {
    this.used = [];
    if (!this.enabled) return [];
    const out: StringEvent[] = [];
    const strings = board.strings.filter((s) => s.state === 'pinned' && s.pinnedAt !== null && t - s.pinnedAt >= this.cfg.settleMs);
    const byId = new Map(hands.map((h) => [h.id, h]));
    const pinching = hands.some((h) => h.finger !== null || h.pending);
    const busy = board.live !== null;

    for (const [id, m] of [...this.hands]) {
      if (byId.get(id)?.tracked) continue;
      this.lost(id, m, board, area, t, !byId.has(id), out);
      if (!byId.has(id) && !m.grab) this.hands.delete(id);
    }

    for (const h of hands) {
      if (!h.tracked || !(h.palm > 0)) continue;
      const m = this.memory(h.id);
      m.recent.push({ t, centre: h.centre });
      while (m.recent.length > 1 && m.recent[0]!.t < t - 2000) m.recent.shift();
      const fist = isFist(h.hand);
      this.retune(h, m, hands, board, strings, busy, t, out);
      if (m.grab) {
        this.carry(h, m, fist, board, area, t, out);
        continue;
      }
      if (busy || pinching) {
        m.rest = null;
        m.fist = null;
        m.open = { t: -Infinity, id: null };
        continue;
      }
      const open = !fist && isOpenPalm(h.hand);
      this.mute(h, m, open, strings, ringsFor, board, t, out);
      this.grab(h, m, open, fist, strings, board, t);
    }
    return out;
  }

  private memory(id: number): HandMemory {
    let m = this.hands.get(id);
    if (!m) {
      m = { recent: [], rest: null, open: { t: -Infinity, id: null }, fist: null, grab: null, pinch: null, serial: -1 };
      this.hands.set(id, m);
    }
    return m;
  }

  /** The string whose line passes nearest `p`, within `palms` palm lengths. */
  private near(p: Pt, strings: readonly TautString[], palm: number, palms: number): TautString | null {
    let best: TautString | null = null;
    let d = palms * palm;
    for (const s of strings) {
      const n = nearest(p, s.a, s.b).d;
      if (n <= d) {
        d = n;
        best = s;
      }
    }
    return best;
  }

  private mute(h: ToolHand, m: HandMemory, open: boolean, strings: readonly TautString[], ringsFor: (s: TautString) => number, board: StringBoard, t: number, out: StringEvent[]): void {
    const cfg = this.cfg.mute;
    const s = open ? this.near(h.centre, strings, h.palm, cfg.nearPalms) : null;
    if (!s) {
      m.rest = null;
      return;
    }
    if (!m.rest || m.rest.id !== s.id || dist(m.rest.at, h.centre) > cfg.stillPalms * h.palm) m.rest = { id: s.id, since: t, at: h.centre, done: false };
    const ring = this.rings.get(s.id);
    if (m.rest.done || !ring || t - ring.t > ringsFor(s) || t - m.rest.since < cfg.holdMs) return;
    if (ring.hand === h.id && t - ring.t < cfg.afterPluckMs) return;
    // It was already lying there when the string was plucked, or only drifted: not meant.
    const { since } = m.rest;
    if (since < ring.t || !m.recent.some((r) => r.t <= since && r.t >= since - cfg.fromMs && nearest(r.centre, s.a, s.b).d >= cfg.fromPalms * h.palm)) return;
    m.rest.done = true;
    this.rings.delete(s.id);
    this.used.push({ tool: 'mute', stringId: s.id, handId: h.id });
    out.push(...board.mute(s.id));
  }

  private grab(h: ToolHand, m: HandMemory, open: boolean, fist: boolean, strings: readonly TautString[], board: StringBoard, t: number): void {
    const cfg = this.cfg.grab;
    if (open) m.open = { t, id: this.near(h.centre, strings, h.palm, cfg.nearPalms)?.id ?? null };
    if (!fist) {
      m.fist = null;
      return;
    }
    // A fist counts only if the hand was open a moment ago at this same string.
    m.fist ??= { since: t, at: h.centre, id: t - m.open.t <= cfg.openWithinMs ? m.open.id : null };
    if (m.fist.id === null) return;
    const near = this.near(h.centre, strings, h.palm, cfg.nearPalms);
    if (near?.id !== m.fist.id || dist(m.fist.at, h.centre) > cfg.stillPalms * h.palm) {
      m.fist.id = null;
      return;
    }
    if (t - m.fist.since < cfg.holdMs || !board.grab(holder(h.id), near.id, 'whole', h.centre)) return;
    m.grab = { id: near.id, lastFist: t, lastSeen: t, at: h.centre };
    m.rest = null;
    this.used.push({ tool: 'grab', stringId: near.id, handId: h.id });
  }

  private carry(h: ToolHand, m: HandMemory, fist: boolean, board: StringBoard, area: Area, t: number, out: StringEvent[]): void {
    const g = m.grab!;
    g.lastSeen = t;
    if (!board.held(g.id)) {
      // Deleted or undone meanwhile.
      this.endGrab(m);
      return;
    }
    if (fist) {
      g.lastFist = t;
      g.at = h.centre;
      out.push(...board.drag(holder(h.id), h.centre));
      if (outside(h.centre, area) > 0) this.finish(h.id, m, board, t, true, out);
    } else if (t - g.lastFist >= this.cfg.grab.openMs) {
      // Dropped where the fist was, or thrown: let go while moving fast out of the picture.
      this.finish(h.id, m, board, t, this.leaving(m, h.palm, area), out);
    }
  }

  /** A hand out of sight: what it held is thrown away if it went out of the picture, else put down. */
  private lost(id: number, m: HandMemory, board: StringBoard, area: Area, t: number, gone: boolean, out: StringEvent[]): void {
    m.rest = null;
    m.fist = null;
    // A coasting hand keeps the pinch it holds.
    if (m.pinch && gone) {
      if (m.pinch.held) out.push(...board.drop(holder(id), t));
      m.pinch = null;
    }
    const g = m.grab;
    if (!g || t - g.lastSeen < this.cfg.grab.lostMs) return;
    const s = board.strings.find((x) => x.id === g.id);
    const palm = s?.palm ?? 0.15;
    this.finish(id, m, board, t, outside(g.at, area) > -this.cfg.grab.edgePalms * palm || this.leaving(m, palm, area), out);
  }

  private finish(id: number, m: HandMemory, board: StringBoard, t: number, remove: boolean, out: StringEvent[]): void {
    out.push(...board.drop(holder(id), t, remove));
    this.endGrab(m);
  }

  private endGrab(m: HandMemory): void {
    m.grab = null;
    m.fist = null;
    m.open = { t: -Infinity, id: null };
  }

  /** Moving fast on a path that leaves the picture within a third of a second. */
  private leaving(m: HandMemory, palm: number, area: Area): boolean {
    const b = m.recent.at(-1);
    const a = m.recent.find((r) => r.t >= (b?.t ?? 0) - 200);
    if (!a || !b || b.t - a.t < 30) return false;
    const v = { x: ((b.centre.x - a.centre.x) / (b.t - a.t)) * 1000, y: ((b.centre.y - a.centre.y) / (b.t - a.t)) * 1000 };
    if (Math.hypot(v.x, v.y) < this.cfg.grab.throwSpeed * palm) return false;
    return outside({ x: b.centre.x + v.x / 3, y: b.centre.y + v.y / 3 }, area) > 0;
  }

  private retune(h: ToolHand, m: HandMemory, hands: readonly ToolHand[], board: StringBoard, strings: readonly TautString[], busy: boolean, t: number, out: StringEvent[]): void {
    const cfg = this.cfg.retune;
    const p = m.pinch;
    if (p) {
      // The other hand joined after all, and a new string is being made: put this one back.
      if (busy) {
        if (p.held) board.cancelGrab(holder(h.id));
        m.pinch = null;
        return;
      }
      if (h.finger === null || h.pinchSerial !== p.serial) {
        // It stays where the fingers were last closed.
        if (p.held) {
          out.push(...board.drag(holder(h.id), p.last));
          out.push(...board.drop(holder(h.id), t));
        }
        m.pinch = null;
        return;
      }
      if (h.closed) p.last = h.point;
      if (p.held) {
        out.push(...board.drag(holder(h.id), h.point));
        return;
      }
      if (p.dead) return;
      const other = hands.some((x) => x.id !== h.id && (x.finger !== null || x.pending));
      if (other && t - p.t <= cfg.waitMs) p.dead = true;
      if (p.dead || other || t - p.t < cfg.waitMs || dist(p.at, h.point) < cfg.slackPalms * h.palm) return;
      if (!board.grab(holder(h.id), p.id, p.end, h.point)) {
        p.dead = true;
        return;
      }
      p.held = true;
      this.used.push({ tool: 'retune', stringId: p.id, handId: h.id });
      return;
    }
    const fresh = h.finger !== null && h.pinchSerial !== m.serial;
    m.serial = h.pinchSerial;
    if (!fresh || busy || m.grab || hands.some((x) => x.id !== h.id && x.finger !== null)) return;
    let best: { id: number; end: 'a' | 'b'; d: number } | null = null;
    for (const s of strings)
      for (const end of ['a', 'b'] as const) {
        const d = dist(h.point, s[end]);
        if (d <= cfg.nearPalms * h.palm && (!best || d < best.d)) best = { id: s.id, end, d };
      }
    if (best) m.pinch = { serial: h.pinchSerial, t: h.pinchSince ?? t, id: best.id, end: best.end, at: h.point, held: false, last: h.point, dead: false };
  }
}

const holder = (hand: number) => `hand ${hand}`;

/** How far outside the area (positive), or inside its nearest edge (negative). */
function outside(p: Pt, r: Area): number {
  return Math.max(r.x0 - p.x, p.x - r.x1, r.y0 - p.y, p.y - r.y1);
}
