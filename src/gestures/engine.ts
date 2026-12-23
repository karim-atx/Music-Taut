/**
 * The play engine: turns tracked hands into string, pluck and player events
 * (PLAN.md, Frame pipeline steps 4–5). Pure: no DOM, camera, canvas or audio.
 * The app feeds it every detection result (live or replayed) and acts on
 * what comes out (sound, drawing, messages).
 *
 * Per frame:
 * 1. Pinch state for every hand (pinch.ts).
 * 2. Hands grouped into people; the main player chosen (model/players.ts).
 * 3. Only the main player's hands make, pin (model/strings.ts), edit (hand
 *    tools, when on: tools.ts) and pluck (pluck.ts) strings.
 * 4. Skeleton colours (model/handColour.ts).
 */
import { HandColours, colourTargets, type ColourKey, type ColourMix, type ColourTarget } from '../model/handColour';
import { FINGERS, type Finger, type InstrumentId } from '../model/instruments';
import { MainPlayer, People, type HandObs, type Person, type PlayerEvent, type PoseObs } from '../model/players';
import { StringBoard, type StringEvent, type StringHand, type TautString } from '../model/strings';
import type { TrackedHand } from '../tracking/coasting';
import { dist, toSpace, type Pt } from '../tracking/space';
import { FINGERTIPS, LM, type HandFrame } from '../tracking/types';
import type { PoseFrame } from '../tracking/workerProtocol';
import { PinchTracker, TIP, isFist, pinchPoint, type PinchOptions, type PinchState } from './pinch';
import type { PinchCalibration } from './calibration';
import { BowDetector, type BowEvent } from './bow';
import { PluckDetector, type Pluck, type PluckHand } from './pluck';
import { HandTools, type Area } from './tools';

export interface EngineInput {
  t: number;
  /** Hands from HandPersistence (tracked and coasting). */
  hands: readonly TrackedHand[];
  /** Camera image size (for camera space). */
  size: { width: number; height: number };
  /** The image is shown mirrored (for stereo pan: left on screen = left in the mix). */
  mirrored: boolean;
  /** A fresh pose result (normalised image coordinates), or null. */
  poses: readonly PoseFrame[] | null;
  /**
   * The part of a string that is on screen, in camera space (strings pushed
   * off-screen by a rotation are clipped to the edge). Defaults to the whole string.
   */
  visible?: (s: TautString) => [Pt, Pt] | null;
  /** The part of the picture on screen, camera space (a string carried past it is deleted). Default: all of it. */
  area?: Area;
}

export interface HandView {
  id: number;
  personId: number | null;
  main: boolean;
  pinch: PinchState;
  colour: ColourMix;
  tag: string | null;
  /** Colour of the tag (the target colour). */
  tagKey: ColourKey;
  /** Pinch point in normalised image coordinates (for placing the tag). */
  tagAt: { x: number; y: number } | null;
}

export interface EngineOutput {
  strings: StringEvent[];
  plucks: (Pluck & { string: TautString; pan: number })[];
  /** Bows moving on violin strings, and bows lifted (bow.ts). */
  bows: (BowEvent & { string: TautString | null; pan: number })[];
  player: PlayerEvent[];
  hands: HandView[];
}

export function palmLength(hand: HandFrame, size: { width: number; height: number }): number {
  return dist(toSpace(hand.landmarks[LM.WRIST]!, size), toSpace(hand.landmarks[LM.MIDDLE_MCP]!, size));
}

/** Palm centre in image coordinates: the mean of the wrist and the four knuckles. */
export function palmCentre(hand: HandFrame): { x: number; y: number } {
  const ids: number[] = [LM.WRIST, LM.INDEX_MCP, LM.MIDDLE_MCP, LM.RING_MCP, LM.PINKY_MCP];
  return {
    x: ids.reduce((s, i) => s + hand.landmarks[i]!.x, 0) / ids.length,
    y: ids.reduce((s, i) => s + hand.landmarks[i]!.y, 0) / ids.length,
  };
}

function toPose(p: PoseFrame, size: { width: number; height: number }): PoseObs {
  const a = toSpace({ x: p.box.x0, y: p.box.y0 }, size);
  const b = toSpace({ x: p.box.x1, y: p.box.y1 }, size);
  return {
    wrists: p.wrists.map((w) => (w ? toSpace(w, size) : null)),
    centre: toSpace(p.centre, size),
    box: { x0: a.x, y0: a.y, x1: b.x, y1: b.y },
  };
}

/** How long a plucked string can still be heard, ms: a Drone until it is muted, the others a few seconds. */
const RINGS_FOR = (s: TautString): number => (s.style === 'drone' ? Infinity : 5000);

export class PlayEngine {
  readonly board = new StringBoard();
  readonly people = new People();
  readonly player = new MainPlayer();
  private readonly pinches: PinchTracker;

  /** `pinch`: another classifier or settings (offline comparisons); default: the app's. */
  constructor(pinch: PinchOptions = {}) {
    this.pinches = new PinchTracker(pinch);
  }

  /**
   * Instrument picker mode: every new string is this instrument, and the index
   * starts by the distance rule (GESTURES.pinch.distance); null goes back to
   * finger pairs, read by the classifier.
   */
  setPicker(instrument: InstrumentId | null): void {
    this.board.setPicker(instrument);
    this.pinches.setPicker(instrument !== null);
  }

  /** The picker-mode distance start's self-calibration (dev view, decision log). */
  get selfCalibration() {
    return this.pinches.selfCal.state;
  }

  /** A personal pinch calibration (calibration.ts), or null for the trained levels. */
  setCalibration(c: PinchCalibration | null): void {
    this.pinches.setCalibration(c);
  }
  /** One-hand gestures on strings (mute, grab, re-tune); off unless switched on. */
  readonly tools = new HandTools();
  private readonly plucker = new PluckDetector();
  private readonly bower = new BowDetector();
  private readonly colours = new HandColours();
  private lastSerial = new Map<number, number>();
  private lastPoseT = -Infinity;
  private poseFresh = false;

  /** Per-finger signals of one hand's pinch detector (dev view). */
  pinchSignals(handId: number) {
    return this.pinches.get(handId)?.signals ?? {};
  }

  /** The classifier's input features of one hand on its last tracked frame (decision log), or null. */
  pinchFeatures(handId: number): Float64Array | null {
    return this.pinches.get(handId)?.lastFeatures ?? null;
  }

  /** People on camera right now. */
  get persons(): readonly Person[] {
    return this.people.list;
  }

  /**
   * Whether a pose result is due: 5 a second while more than 2 hands are in
   * view (whose hands are whose), every 0.5 s while fewer than 2 are found
   * (someone may be too far away: zoom.ts), and otherwise once a second (to
   * notice a second person).
   */
  wantsPose(t: number, handsInView: number, cfg = { fps: 5, searchMs: 500, censusMs: 1000 }): boolean {
    const every = handsInView > 2 ? 1000 / cfg.fps : handsInView < 2 ? cfg.searchMs : cfg.censusMs;
    return t - this.lastPoseT >= every;
  }

  /** True while the pose tracker has recently seen more than one body. */
  multiBody(t: number): boolean {
    return this.people.multiBody(t);
  }

  update(input: EngineInput): EngineOutput {
    const { t, size } = input;
    const out: EngineOutput = { strings: [], plucks: [], bows: [], player: [], hands: [] };
    if (input.poses) {
      this.lastPoseT = t;
      this.poseFresh = true;
    }

    // 1. Pinches for every hand in view.
    const pinch = this.pinches.update(
      input.hands.map((h) => ({ id: h.id, hand: h.hand, contact: h.contact, status: h.status })),
      t,
      size.width / size.height,
      !this.people.multiBody(t),
    );

    // 2. People and the main player.
    const obs: HandObs[] = input.hands.map((h) => {
      const pts = h.hand.landmarks.map((p) => toSpace(p, size));
      return {
        id: h.id,
        wrist: pts[LM.WRIST]!,
        palm: palmLength(h.hand, size),
        box: {
          x0: Math.min(...pts.map((p) => p.x)),
          y0: Math.min(...pts.map((p) => p.y)),
          x1: Math.max(...pts.map((p) => p.x)),
          y1: Math.max(...pts.map((p) => p.y)),
        },
      };
    });
    const poses = input.poses && this.poseFresh ? input.poses.map((p) => toPose(p, size)) : null;
    this.poseFresh = false;
    const persons = this.people.update(obs, poses, t, this.player.id);
    const pinchedPeople: number[] = [];
    for (const h of input.hands) {
      const p = pinch.get(h.id)!;
      const before = this.lastSerial.get(h.id);
      if (p.finger && p.serial !== before) {
        const who = this.people.personOf(h.id);
        if (who !== null) pinchedPeople.push(who);
      }
      this.lastSerial.set(h.id, p.serial);
    }
    const stringsOnScreen = this.board.strings.filter((s) => s.state !== 'removing').length;
    out.player = this.player.update(persons, pinchedPeople, stringsOnScreen, t);
    for (const e of out.player) if (e.type === 'reset') out.strings.push(...this.resetAll(t));

    const mainId = this.player.confirming ? null : this.player.id;
    const isMain = (id: number) => mainId !== null && this.people.personOf(id) === mainId;
    const mainHands = input.hands.filter((h) => isMain(h.id));
    // Only the main player's hands teach the self-calibration (from the next frame; QA round 2, gestures F9).
    this.pinches.learnFrom = mainId === null ? null : new Set(mainHands.map((h) => h.id));

    // 3. Strings and plucks: the main player only.
    const stringHands: StringHand[] = mainHands.map((h) => {
      const p = pinch.get(h.id)!;
      return {
        id: h.id,
        finger: p.finger,
        pinchSince: p.since,
        pinchSerial: p.serial,
        point: p.finger ? toSpace(pinchPoint(h.hand, p.finger), size) : toSpace(h.hand.landmarks[LM.WRIST]!, size),
        palm: palmLength(h.hand, size),
        // A coasting hand's point is predicted, not seen: never a place to pin (QA round 2, gestures F14).
        closed: p.closed && h.status === 'tracked',
      };
    });
    out.strings.push(...this.board.update(stringHands, t));

    if (this.tools.enabled) {
      const half = { x: size.width / Math.min(size.width, size.height) / 2, y: size.height / Math.min(size.width, size.height) / 2 };
      const toolHands = mainHands.map((h, i) => {
        const p = pinch.get(h.id)!;
        const sh = stringHands[i]!;
        return { id: h.id, hand: h.hand, tracked: h.status === 'tracked', centre: toSpace(palmCentre(h.hand), size), point: sh.point, palm: sh.palm, finger: p.finger, pending: p.pending !== null, pinchSerial: p.serial, pinchSince: p.since, closed: sh.closed ?? true };
      });
      out.strings.push(...this.tools.update(toolHands, this.board, input.area ?? { x0: -half.x, y0: -half.y, x1: half.x, y1: half.y }, RINGS_FOR, t));
    }

    const pluckHands: PluckHand[] = mainHands.map((h) => {
      const p = pinch.get(h.id)!;
      return {
        id: h.id,
        points: [...FINGERTIPS.map((i) => toSpace(h.hand.landmarks[i]!, size)), toSpace(palmCentre(h.hand), size)],
        palm: palmLength(h.hand, size),
        // A coasting hand keeps plucking along its predicted path; a pinch or a fist never plucks.
        blocked: p.finger !== null || isFist(h.hand),
        pointing: p.pointing,
        predicted: h.status !== 'tracked',
      };
    });
    const byId = new Map(this.board.strings.map((s) => [s.id, s]));
    const geometry = this.board.strings.map((s) => {
      const seg = input.visible ? input.visible(s) : ([s.a, s.b] as [Pt, Pt]);
      return { id: s.id, a: seg?.[0] ?? s.a, b: seg?.[1] ?? s.b, pluckable: seg !== null && this.board.pluckable(s, t) };
    });
    const panAt = (stringId: number, position: number) => {
      const g = geometry.find((x) => x.id === stringId)!;
      const x = g.a.x + (g.b.x - g.a.x) * position;
      return Math.max(-1, Math.min(1, (input.mirrored ? -x : x) / 0.9));
    };
    const plucks = this.plucker.update(pluckHands, geometry, t);
    // Bowing: only a violin string that plays single notes.
    const bowable = geometry.filter((g) => byId.get(g.id)!.instrument === 'violin' && byId.get(g.id)!.style === 'single');
    for (const e of this.bower.update(pluckHands, bowable, t)) {
      out.bows.push({ ...e, string: byId.get(e.stringId) ?? null, pan: e.type === 'move' ? panAt(e.stringId, e.position) : 0 });
    }
    for (const p of plucks) {
      if (!this.bower.plucks(p)) continue;
      const s = byId.get(p.stringId)!;
      const pan = panAt(s.id, p.position);
      out.plucks.push({ ...p, string: s, pan });
      this.tools.plucked(s.id, p.handId, t);
    }

    // 4. Skeleton colours.
    const live = this.board.live;
    const targets: Map<number, ColourTarget> = colourTargets(
      // Before anyone is the main player, everyone's hands preview colours (anyone may pinch first).
      input.hands.map((h) => ({ id: h.id, finger: pinch.get(h.id)!.finger, main: mainId === null || isMain(h.id) })),
      live ? { instrument: live.instrument, handIds: [live.aHand, live.bHand].filter((x): x is number => x !== null) } : null,
      this.board.picker,
    );
    this.colours.update(targets, t);

    for (const h of input.hands) {
      const p = pinch.get(h.id)!;
      const target = targets.get(h.id)!;
      out.hands.push({
        id: h.id,
        personId: this.people.personOf(h.id),
        main: isMain(h.id),
        pinch: p,
        colour: this.colours.mix(h.id, t),
        tag: target.tag,
        tagKey: target.key,
        tagAt: p.finger ? pinchPoint(h.hand, p.finger) : null,
      });
    }
    return out;
  }

  /** Colour mixes change with time (fades), so the renderer asks again each screen frame. */
  colourAt(handId: number, t: number): ColourMix {
    return this.colours.mix(handId, t);
  }

  requestSwitch(personId: number, t: number): { player: PlayerEvent[]; strings: StringEvent[] } {
    const player = this.player.requestSwitch(personId, this.board.strings.filter((s) => s.state !== 'removing').length, t);
    const strings = player.some((e) => e.type === 'reset') ? this.resetAll(t) : [];
    return { player, strings };
  }

  confirm(accept: boolean, t: number): { player: PlayerEvent[]; strings: StringEvent[] } {
    const player = this.player.confirm(accept, t);
    const strings = player.some((e) => e.type === 'reset') ? this.resetAll(t) : [];
    return { player, strings };
  }

  /** Clear all strings (the Clear all button); `keepLive` leaves a string still being stretched. */
  clear(t: number, keepLive = false): StringEvent[] {
    return this.board.clear(t, keepLive);
  }

  /** Everything back to the start (new camera session or replay). */
  reset(): void {
    this.board.reset();
    this.forgetHands();
  }

  /** Another camera, or none: hands and people start over; the pinned strings stay. */
  resetHands(t: number): void {
    this.board.dropLive(t);
    this.forgetHands();
  }

  private forgetHands(): void {
    this.people.reset();
    this.player.reset();
    this.pinches.reset();
    this.plucker.reset();
    this.bower.reset();
    this.tools.reset();
    this.colours.reset();
    this.board.resetHands();
    this.lastSerial.clear();
  }

  private resetAll(t: number): StringEvent[] {
    const events = this.board.clear(t);
    // The strings were the other player's: Undo never brings them back.
    this.board.forgetHistory();
    this.pinches.reset();
    // A new player: their own touching distance is learnt afresh.
    this.pinches.selfCal.reset();
    this.pinches.learnFrom = null;
    this.plucker.reset();
    this.bower.reset();
    this.tools.reset();
    this.board.resetHands();
    this.lastSerial.clear();
    return events;
  }
}

/** Landmark indices of the fingers in a pinch (thumb + finger), for filling their rings. */
export function pinchTips(finger: Finger | null): number[] {
  return finger ? [LM.THUMB_TIP, TIP[finger]] : [];
}

export { FINGERS };
