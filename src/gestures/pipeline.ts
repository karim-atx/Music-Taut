/**
 * The per-frame play pipeline (PLAN.md, Frame pipeline steps 2–5): hand
 * persistence (identity, bad frames, smoothing, coasting), then the play
 * engine. Pure: no DOM, camera, canvas or audio.
 *
 * Live play, the replayer and the offline tests all run this same object, so
 * a recorded session replays to exactly the same decisions (recognition
 * audit, live/replay parity). Everything that can change a decision goes
 * through it, with its time:
 * - each detection result (`frame`): the hands, the camera image size, the
 *   screen (which part of a string is visible, for plucking) and poses;
 * - player actions (`act`): Clear all, switching player, answering the
 *   switch question, a new calibration, the instrument picker, the playing
 *   style, fixing a string's instrument.
 * The decision log (dev/decisionLog.ts) records exactly these inputs.
 */
import type { InstrumentId } from '../model/instruments';
import type { PlayerEvent } from '../model/players';
import type { StringEvent, StringPart, TautString } from '../model/strings';
import type { ScaleId } from '../model/scales';
import type { StyleId } from '../model/styles';
import { HandPersistence, type TrackedHand } from '../tracking/coasting';
import { viewTransform, type ViewTransform } from '../tracking/coords';
import { canvasToSpace, visibleInSpace, type Pt, type ScreenInfo } from '../tracking/space';
import type { HandFrame, PoseFrame } from '../tracking/types';
import type { PinchCalibration } from './calibration';
import { PlayEngine, type EngineOutput } from './engine';
import type { PinchOptions } from './pinch';

export interface FrameInput {
  t: number;
  hands: readonly HandFrame[];
  poses: readonly PoseFrame[] | null;
  /** Camera image size, pixels. */
  size: { width: number; height: number };
  mirrored: boolean;
  /** The screen the image is shown on (null: every string fully visible). */
  screen: ScreenInfo | null;
}

/** Everything the player can do that changes what the engine decides. */
export type PlayAction =
  /** `keepLive`: leave a string still being stretched (Guided play at a new task). */
  | { type: 'clear'; keepLive?: boolean }
  | { type: 'switch'; personId: number }
  | { type: 'confirm'; accept: boolean }
  | { type: 'calibration'; calibration: PinchCalibration | null }
  | { type: 'picker'; instrument: InstrumentId | null }
  /** The style every new string gets. */
  | { type: 'style'; style: StyleId }
  /** The scale new and re-tuned strings take their notes from, and an instrument's octave shift for new strings. */
  | { type: 'scale'; scale: ScaleId }
  | { type: 'octave'; instrument: InstrumentId; octave: number }
  | { type: 'set-instrument'; stringId: number; instrument: InstrumentId }
  | { type: 'set-style'; stringId: number; style: StyleId }
  /** Moving a string, or one end of it, by touch or mouse (camera space). */
  | { type: 'grab'; stringId: number; part: StringPart; at: Pt }
  | { type: 'drag'; at: Pt }
  | { type: 'drop'; remove?: boolean }
  | { type: 'delete'; stringId: number }
  | { type: 'mute'; stringId: number }
  | { type: 'undo' }
  /** The hand tools (tools.ts) on or off. */
  | { type: 'tools'; on: boolean }
  /** A string drawn by touch or mouse, and one plucked that way (camera space). */
  | { type: 'make'; a: Pt; b: Pt; palm: number; instrument: InstrumentId }
  /** The strings of a song, instead of the ones on screen (StringBoard.arrange). */
  | { type: 'arrange'; strings: { a: Pt; b: Pt; note: number }[]; palm: number; instrument: InstrumentId; scale: ScaleId }
  | { type: 'pluck'; stringId: number; strength: number; position: number; direction: 1 | -1 };

/** Who holds a string moved by touch or mouse (StringBoard.grab); hands have their own names (tools.ts). */
const TOUCH_HOLDER = 'touch';

export interface ActionResult {
  strings: StringEvent[];
  player: PlayerEvent[];
  /** The string a 'pluck' action sounded. */
  plucked?: TautString;
}

/** The part of the picture on screen, camera space. */
function visibleArea(size: { width: number; height: number }, view: ViewTransform, screen: ScreenInfo): { x0: number; y0: number; x1: number; y1: number } {
  const a = canvasToSpace({ x: Math.max(0, view.offsetX), y: Math.max(0, view.offsetY) }, size, view);
  const b = canvasToSpace({ x: Math.min(screen.width, view.offsetX + view.drawWidth), y: Math.min(screen.height, view.offsetY + view.drawHeight) }, size, view);
  return { x0: Math.min(a.x, b.x), y0: a.y, x1: Math.max(a.x, b.x), y1: b.y };
}

export class PlayPipeline {
  readonly persistence: HandPersistence;
  readonly engine: PlayEngine;
  /** Hands after persistence on the last frame. */
  tracked: TrackedHand[] = [];

  /** `pinch`: another classifier or pinch settings (offline comparisons only); default: the app's. */
  constructor(imageSize: () => { width: number; height: number }, pinch: PinchOptions = {}) {
    this.persistence = new HandPersistence({ imageSize });
    this.engine = new PlayEngine(pinch);
  }

  frame(input: FrameInput): EngineOutput {
    this.tracked = this.persistence.update(input.hands, input.t, input.poses);
    const { size, screen } = input;
    const view = screen ? viewTransform({ ...size, mirrored: input.mirrored }, screen.width, screen.height) : null;
    return this.engine.update({
      t: input.t,
      hands: this.tracked,
      size,
      mirrored: input.mirrored,
      poses: input.poses,
      ...(view && screen ? { visible: (s) => visibleInSpace(s, size, view, screen), area: visibleArea(size, view, screen) } : {}),
    });
  }

  act(a: PlayAction, t: number): ActionResult {
    const board = this.engine.board;
    const strings = (events: StringEvent[]): ActionResult => ({ strings: events, player: [] });
    switch (a.type) {
      case 'clear':
        return { strings: this.engine.clear(t, a.keepLive === true), player: [] };
      case 'switch':
        return this.engine.requestSwitch(a.personId, t);
      case 'confirm':
        return this.engine.confirm(a.accept, t);
      case 'calibration':
        this.engine.setCalibration(a.calibration);
        return { strings: [], player: [] };
      case 'picker':
        this.engine.setPicker(a.instrument);
        return { strings: [], player: [] };
      case 'style':
        this.engine.board.setStyle(a.style);
        return { strings: [], player: [] };
      case 'scale':
        board.scale = a.scale;
        return strings([]);
      case 'octave':
        board.setOctave(a.instrument, a.octave);
        return strings([]);
      case 'set-instrument': {
        const e = this.engine.board.setInstrument(a.stringId, a.instrument);
        return { strings: e ? [e] : [], player: [] };
      }
      case 'set-style': {
        const e = this.engine.board.setStringStyle(a.stringId, a.style);
        return { strings: e ? [e] : [], player: [] };
      }
      case 'grab':
        board.grab(TOUCH_HOLDER, a.stringId, a.part, a.at);
        return strings([]);
      case 'drag':
        return strings(board.drag(TOUCH_HOLDER, a.at));
      case 'drop':
        return strings(board.drop(TOUCH_HOLDER, t, a.remove === true));
      case 'delete':
        return strings(board.remove(a.stringId, t));
      case 'mute':
        this.engine.tools.muted(a.stringId);
        return strings(board.mute(a.stringId));
      case 'undo':
        return strings(board.undo(t));
      case 'tools':
        return strings(this.engine.tools.setEnabled(a.on, board, t));
      case 'make':
        return strings(board.add(a.a, a.b, a.palm, a.instrument, t));
      case 'arrange':
        this.engine.board.dropLive(t);
        return strings(board.arrange(a.strings, a.palm, a.instrument, a.scale, t));
      case 'pluck': {
        const s = board.strings.find((x) => x.id === a.stringId);
        if (!s || !board.pluckable(s, t)) return strings([]);
        this.engine.tools.plucked(s.id, null, t);
        return { strings: [], player: [], plucked: s };
      }
    }
  }

  /** Hands start over (another camera, or none); the pinned strings stay. */
  resetHands(t: number): void {
    this.persistence.reset();
    this.engine.resetHands(t);
    this.tracked = [];
  }

  reset(): void {
    this.persistence.reset();
    this.engine.reset();
    this.tracked = [];
  }
}
