/**
 * Several people on camera: grouping hands into people, and the main player
 * (PLAN.md, Gesture system: Several people). Pure.
 *
 * Only one person plays at a time. The hand tracker cannot tell whose hands
 * are whose, so:
 * - **One person unless a second body is confirmed.** Hands are only split
 *   between people while the Pose Landmarker actually sees more than one
 *   body (in a pose result within the last `MULTI_BODY_HOLD_MS`). Otherwise
 *   every hand belongs to the one person on camera, however far apart the
 *   hands are, and that person keeps the same id for the whole session, even
 *   when their hands leave the frame and come back.
 * - With a second body confirmed, each hand goes to the person whose pose
 *   wrist is nearest. People keep their ids between pose results by
 *   position, and a hand keeps its person between pose results. A new hand
 *   between pose results is paired closest first: it joins a person who
 *   shows exactly one hand within arm's reach, or pairs up with another new
 *   hand.
 * Like the rest of Taut, this never uses MediaPipe's left/right label
 * (PLAN.md, Which hand is which).
 */
import { GESTURES } from '../gestures/config';
import { dist, type Pt } from '../tracking/space';

export interface HandObs {
  id: number;
  /** Wrist in camera space. */
  wrist: Pt;
  palm: number;
  /** Bounding box of the hand in camera space (for taps). */
  box: Box;
}

export interface PoseObs {
  /** Left and right wrist (pose landmarks 15 and 16) in camera space; null if not visible. */
  wrists: readonly (Pt | null)[];
  /** Body centre (between the shoulders) in camera space. */
  centre: Pt;
  box: Box;
}

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface Person {
  id: number;
  handIds: number[];
  centre: Pt;
  box: Box;
  /** Last time any of this person's hands (or their pose) was seen. */
  lastSeen: number;
}

const POSE_MATCH = 0.6; // camera-space units: how far a body centre may move between pose results
const WRIST_MATCH_PALMS = 2.5; // a hand's wrist must be this close (palm lengths) to a pose wrist
const ARM_REACH_PALMS = 9; // two hands further apart than this are not one person (no pose)
const FORGET_MS = 1500;
/** A pose result with 2 or more bodies keeps hands split between people this long. */
const MULTI_BODY_HOLD_MS = 2500;

function union(a: Box, b: Box): Box {
  return { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) };
}

/** Best one-to-one pairing for small n (≤ 6 × 6): returns [row, col] pairs within maxCost, maximising pairs then minimising cost. */
export function assign(cost: number[][], maxCost: number): [number, number][] {
  const rows = cost.length;
  const cols = cost[0]?.length ?? 0;
  let best: [number, number][] = [];
  let bestScore = -Infinity;
  const used = new Array<boolean>(cols).fill(false);
  const cur: [number, number][] = [];
  const walk = (r: number, total: number) => {
    if (r === rows) {
      const score = cur.length * 1e6 - total;
      if (score > bestScore) {
        bestScore = score;
        best = [...cur];
      }
      return;
    }
    walk(r + 1, total);
    for (let c = 0; c < cols; c++) {
      const v = cost[r]![c]!;
      if (used[c] || v > maxCost) continue;
      used[c] = true;
      cur.push([r, c]);
      walk(r + 1, total + v);
      cur.pop();
      used[c] = false;
    }
  };
  walk(0, 0);
  return best;
}

export class People {
  private persons: Person[] = [];
  private handPerson = new Map<number, number>();
  private nextId = 1;
  /** Until when a second body counts as confirmed (from the last pose result with 2+ bodies). */
  private multiUntil = -Infinity;
  /** The one person, while only one body is on camera. Kept for the whole session. */
  private solo: Person | null = null;

  get list(): readonly Person[] {
    return this.persons;
  }

  /** True while the pose tracker has recently seen more than one body. */
  multiBody(t: number): boolean {
    return t < this.multiUntil;
  }

  personOf(handId: number): number | null {
    return this.handPerson.get(handId) ?? null;
  }

  reset(): void {
    this.persons = [];
    this.handPerson.clear();
    this.multiUntil = -Infinity;
    this.solo = null;
  }

  /**
   * `poses`: a fresh pose result, or null when there is none for this frame.
   * `prefer`: person to give unclaimed hands to when only 1–2 hands are in view (the main player).
   */
  update(hands: readonly HandObs[], poses: readonly PoseObs[] | null, t: number, prefer: number | null = null): readonly Person[] {
    const present = new Set(hands.map((h) => h.id));
    for (const id of [...this.handPerson.keys()]) if (!present.has(id)) this.handPerson.delete(id);

    if (poses && poses.length >= 2) this.multiUntil = t + MULTI_BODY_HOLD_MS;
    if (!this.multiBody(t)) {
      this.oneBody(hands, prefer, t);
      return this.persons;
    }
    this.solo = null;
    if (poses && poses.length > 0) this.applyPoses(hands, poses, t);
    else this.withoutPose(hands, prefer, t);

    // Refresh each person's hands, centre and box.
    for (const p of this.persons) {
      const mine = hands.filter((h) => this.handPerson.get(h.id) === p.id);
      p.handIds = mine.map((h) => h.id);
      if (mine.length) {
        p.lastSeen = t;
        p.centre = { x: mine.reduce((s, h) => s + h.wrist.x, 0) / mine.length, y: mine.reduce((s, h) => s + h.wrist.y, 0) / mine.length };
        const handsBox = mine.map((h) => h.box).reduce(union);
        p.box = poses ? union(handsBox, p.box) : handsBox;
      }
    }
    this.persons = this.persons.filter((p) => p.handIds.length > 0 || t - p.lastSeen < FORGET_MS);
    return this.persons;
  }

  /** One body on camera: every hand is that person's, and the person keeps one id for the session. */
  private oneBody(hands: readonly HandObs[], prefer: number | null, t: number): void {
    if (!this.solo) {
      // Coming from several people (or the start): keep the main player's id, else whoever was seen last.
      const keep =
        this.persons.find((p) => p.id === prefer) ??
        [...this.persons].sort((a, b) => b.handIds.length - a.handIds.length || b.lastSeen - a.lastSeen)[0];
      this.solo = keep ?? { id: this.nextId++, handIds: [], centre: hands[0]?.wrist ?? { x: 0, y: 0 }, box: hands[0]?.box ?? { x0: 0, y0: 0, x1: 0, y1: 0 }, lastSeen: t };
    }
    const p = this.solo;
    this.persons = [p];
    this.handPerson.clear();
    for (const h of hands) this.handPerson.set(h.id, p.id);
    p.handIds = hands.map((h) => h.id);
    if (hands.length) {
      p.lastSeen = t;
      p.centre = { x: hands.reduce((s, h) => s + h.wrist.x, 0) / hands.length, y: hands.reduce((s, h) => s + h.wrist.y, 0) / hands.length };
      p.box = hands.map((h) => h.box).reduce(union);
    }
  }

  private applyPoses(hands: readonly HandObs[], poses: readonly PoseObs[], t: number): void {
    // Keep person ids. A pose belongs to the person who owns the hands at its wrists (identity follows the hands: an
    // empty person made by an earlier pose cannot take them over); the other poses are matched by body centre.
    const poseOwner = new Array<Person | null>(poses.length).fill(null);
    const taken = new Set<number>();
    poses.forEach((q, qi) => {
      const votes = new Map<number, number>();
      for (const h of hands) {
        const owner = this.handPerson.get(h.id);
        if (owner === undefined || taken.has(owner)) continue;
        if (q.wrists.some((w) => w && dist(h.wrist, w) / Math.max(h.palm, 1e-6) <= WRIST_MATCH_PALMS)) votes.set(owner, (votes.get(owner) ?? 0) + 1);
      }
      const best = [...votes].sort((x, y) => y[1] - x[1])[0];
      const person = best ? this.persons.find((p) => p.id === best[0]) : undefined;
      if (person) {
        poseOwner[qi] = person;
        taken.add(person.id);
      }
    });
    const freePersons = this.persons.filter((p) => !taken.has(p.id));
    const freePoses = poses.map((_, qi) => qi).filter((qi) => !poseOwner[qi]);
    const cost = freePersons.map((p) => freePoses.map((qi) => dist(p.centre, poses[qi]!.centre)));
    const pairs = freePersons.length && freePoses.length ? assign(cost, POSE_MATCH) : [];
    for (const [pi, k] of pairs) poseOwner[freePoses[k]!] = freePersons[pi]!;
    poses.forEach((q, qi) => {
      let p = poseOwner[qi];
      if (!p) {
        p = { id: this.nextId++, handIds: [], centre: q.centre, box: q.box, lastSeen: t };
        this.persons.push(p);
        poseOwner[qi] = p;
      }
      p.centre = q.centre;
      p.box = q.box;
      p.lastSeen = t;
    });
    // Hands to pose wrists: each pose has two wrist slots.
    const slots: { person: Person; wrist: Pt }[] = [];
    poses.forEach((q, qi) => {
      for (const w of q.wrists) if (w) slots.push({ person: poseOwner[qi]!, wrist: w });
    });
    const handCost = hands.map((h) => slots.map((s) => dist(h.wrist, s.wrist) / Math.max(h.palm, 1e-6)));
    const handPairs = assign(handCost, WRIST_MATCH_PALMS);
    const matched = new Set<number>();
    for (const [hi, si] of handPairs) {
      this.handPerson.set(hands[hi]!.id, slots[si]!.person.id);
      matched.add(hi);
    }
    // Hands with no pose wrist nearby keep their person, or are handled as without pose.
    const rest = hands.filter((_, i) => !matched.has(i));
    if (rest.length) this.withoutPose(rest, null, t, hands);
  }

  /** Several bodies confirmed, between pose results (or hands no pose wrist explains). */
  private withoutPose(hands: readonly HandObs[], prefer: number | null, t: number, all: readonly HandObs[] = hands): void {
    const unclaimed = hands.filter((h) => !this.handPerson.has(h.id));
    if (!unclaimed.length) return;
    if (all.length <= 2) {
      // One person: whoever already owns one of these hands, else the preferred person, else the most recent person, else new.
      const owner =
        all.map((h) => this.handPerson.get(h.id)).find((id) => id !== undefined) ??
        (prefer !== null && this.persons.some((p) => p.id === prefer) ? prefer : undefined) ??
        [...this.persons].sort((a, b) => b.lastSeen - a.lastSeen)[0]?.id ??
        this.newPerson(unclaimed[0]!, t).id;
      for (const h of unclaimed) this.handPerson.set(h.id, owner);
      return;
    }
    // Candidate pairs, closest first: (new hand, person with one hand) and (new hand, new hand).
    const pairs: { h: HandObs; person?: number; other?: HandObs; d: number }[] = [];
    for (const h of unclaimed) {
      const palm = Math.max(h.palm, 1e-6);
      for (const p of this.persons) {
        const theirs = all.filter((o) => this.handPerson.get(o.id) === p.id);
        if (theirs.length === 1) pairs.push({ h, person: p.id, d: dist(theirs[0]!.wrist, h.wrist) / palm });
      }
      for (const o of unclaimed) if (o.id > h.id) pairs.push({ h, other: o, d: dist(o.wrist, h.wrist) / palm });
    }
    pairs.sort((a, b) => a.d - b.d);
    const full = new Set<number>();
    for (const c of pairs) {
      if (c.d > ARM_REACH_PALMS || this.handPerson.has(c.h.id)) continue;
      if (c.person !== undefined) {
        if (full.has(c.person)) continue;
        this.handPerson.set(c.h.id, c.person);
        full.add(c.person);
      } else if (c.other && !this.handPerson.has(c.other.id)) {
        const p = this.newPerson(c.h, t);
        this.handPerson.set(c.h.id, p.id);
        this.handPerson.set(c.other.id, p.id);
        full.add(p.id);
      }
    }
    for (const h of unclaimed) if (!this.handPerson.has(h.id)) this.handPerson.set(h.id, this.newPerson(h, t).id);
  }

  private newPerson(h: HandObs, t: number): Person {
    const p: Person = { id: this.nextId++, handIds: [h.id], centre: h.wrist, box: h.box, lastSeen: t };
    this.persons.push(p);
    return p;
  }
}

export type PlayerEvent =
  | { type: 'main'; personId: number }
  | { type: 'released'; personId: number }
  | { type: 'confirm'; personId: number; reason: 'switch' | 'takeover' }
  | { type: 'reset'; personId: number };

/**
 * The main player: the only person whose hands make, pin and pluck strings.
 * - Nobody is main at the start; the first person to pinch becomes main.
 * - With strings there already, the only person in view stands in until somebody pinches (or no string is left).
 * - Switching (tap, click or the Switch player button) clears all strings;
 *   if there are any, the app asks first.
 * - A main player out of view for over 3 s is released (strings kept). The
 *   next person to pinch takes over, which counts as a switch: with strings
 *   on screen the app asks "Switch to this player?"; if nobody answers within
 *   8 s it switches. "Cancel" lets them play the strings that are there.
 *   If the person who pinches is the same person who left, they simply carry
 *   on: never a question.
 */
export class MainPlayer {
  private main: number | null = null;
  /** The last main player (kept after a release): if they come back, no question. */
  private lastMain: number | null = null;
  private lastSeen = 0;
  private released = false;
  /** The main player has not pinched yet: the only one there when strings were. */
  private standIn = false;
  private pending: { personId: number; reason: 'switch' | 'takeover'; since: number } | null = null;

  constructor(private readonly cfg = GESTURES.player) {}

  get id(): number | null {
    return this.main;
  }

  get confirming(): { personId: number; reason: 'switch' | 'takeover' } | null {
    return this.pending ? { personId: this.pending.personId, reason: this.pending.reason } : null;
  }

  /**
   * `pinched`: people who started a pinch this frame. `strings`: number of strings on screen.
   */
  update(persons: readonly Person[], pinched: readonly number[], strings: number, t: number): PlayerEvent[] {
    const events: PlayerEvent[] = [];
    if (this.main !== null) {
      const p = persons.find((x) => x.id === this.main);
      if (p && p.handIds.length > 0) this.lastSeen = t;
      else if (t - this.lastSeen > this.cfg.leaveMs) {
        events.push({ type: 'released', personId: this.main });
        this.main = null;
        this.released = true;
      }
    }
    // Playing without having pinched: whoever pinches first is the player, and with no strings left nobody is.
    if (this.standIn && this.main !== null && !this.pending) {
      if (pinched.includes(this.main)) this.standIn = false;
      else if (strings === 0 || pinched.some((id) => persons.some((p) => p.id === id))) {
        this.main = null;
        this.released = false;
        this.standIn = false;
      }
    }
    if (this.pending && this.pending.reason === 'takeover' && t - this.pending.since > this.cfg.confirmTimeoutMs) {
      events.push(...this.confirm(true, t));
    }
    if (this.main === null && !this.pending) {
      let who = pinched.find((id) => persons.some((p) => p.id === id));
      // Strings are there already (a song, drawn by touch, or the player stepped away) and only one person is: they
      // play at once, without a pinch first, until somebody pinches.
      const only = persons.length === 1 && persons[0]!.handIds.length > 0 ? persons[0]!.id : undefined;
      const stand = who === undefined && strings > 0 && (!this.released || only === this.lastMain);
      if (stand) who = only;
      if (who !== undefined) {
        if (this.released && strings > 0 && who !== this.lastMain) {
          this.pending = { personId: who, reason: 'takeover', since: t };
          events.push({ type: 'confirm', personId: who, reason: 'takeover' });
        } else {
          this.become(who, t);
          this.standIn = stand;
          events.push({ type: 'main', personId: who });
        }
      }
    }
    return events;
  }

  /** Asks to switch to another person (tap, click or button). */
  requestSwitch(personId: number, strings: number, t: number): PlayerEvent[] {
    if (personId === this.main || this.pending) return [];
    if (strings > 0) {
      this.pending = { personId, reason: 'switch', since: t };
      return [{ type: 'confirm', personId, reason: 'switch' }];
    }
    this.become(personId, t);
    return [{ type: 'main', personId }, { type: 'reset', personId }];
  }

  /** Answer to the confirm. */
  confirm(accept: boolean, t: number): PlayerEvent[] {
    const p = this.pending;
    if (!p) return [];
    this.pending = null;
    if (accept) {
      this.become(p.personId, t);
      return [{ type: 'main', personId: p.personId }, { type: 'reset', personId: p.personId }];
    }
    if (p.reason === 'takeover') {
      // Keep the strings and let this person play them.
      this.become(p.personId, t);
      return [{ type: 'main', personId: p.personId }];
    }
    return [];
  }

  reset(): void {
    this.main = null;
    this.lastMain = null;
    this.released = false;
    this.standIn = false;
    this.pending = null;
  }

  private become(personId: number, t: number): void {
    this.main = personId;
    this.lastMain = personId;
    this.lastSeen = t;
    this.released = false;
    this.standIn = false;
  }
}

/** The person nearest a tap (in camera space): inside their box, else within 0.25 units of it. */
export function personAt(persons: readonly Person[], p: Pt): number | null {
  let best: { id: number; d: number } | null = null;
  for (const q of persons) {
    const dx = Math.max(q.box.x0 - p.x, 0, p.x - q.box.x1);
    const dy = Math.max(q.box.y0 - p.y, 0, p.y - q.box.y1);
    const d = Math.hypot(dx, dy);
    if (d <= 0.25 && (!best || d < best.d)) best = { id: q.id, d };
  }
  return best?.id ?? null;
}
