/**
 * The decision log (dev tools, recognition audit): while playing live, every
 * frame's decisions are saved with the landmark recording, so a session can
 * be replayed offline and checked decision by decision. Pure: no DOM.
 *
 * Per frame (saved on the recording's frame as `decision`), for each hand:
 * its id and tracking status, the classifier's input features, each
 * finger's probability, the temporal decision (held finger, pending finger,
 * pinch count, pointing, orientation) and whether it belongs to the main
 * player; then the string events (made, re-noted, pinned, cancelled,
 * removed, instrument changed) and plucks of that frame. The raw landmarks,
 * poses, camera image size and screen size are already on the frame.
 *
 * The recording's `decisionLog` holds what else can change a decision: the
 * settings in force at the start, and every player action (Clear all,
 * switching player, calibration, the instrument picker, fixing a string's
 * instrument) with the frame it followed. "Wrong instrument?" labels (what
 * the player meant) are kept there too, as extra labelled data.
 *
 * `replayDecisions` runs a logged recording through a fresh PlayPipeline
 * (the same code the app runs live) and `compareDecisions` checks that every
 * decision matches. Any mismatch is a bug: live and replay must agree.
 */
import type { StyleId } from '../model/styles';
import { FINGERS, type Finger, type InstrumentId } from '../model/instruments';
import type { EngineOutput } from '../gestures/engine';
import { PlayPipeline, type PlayAction } from '../gestures/pipeline';
import type { PinchOptions } from '../gestures/pinch';
import type { TrackedHand } from '../tracking/coasting';
import type { ScreenInfo } from '../tracking/space';
import type { LandmarkFrame } from '../tracking/types';
import type { LandmarkRecording } from './recordingFormat';

export interface HandDecision {
  id: number;
  status: 'tracked' | 'coasting';
  main: boolean;
  /** The classifier's input (tracked frames, 'model' detector), rounded to 5 decimals. */
  features?: number[];
  /** Each finger's pinch probability (index, middle, ring, pinky), rounded to 5 decimals. */
  scores: number[];
  finger: Finger | null;
  pending: Finger | null;
  serial: number;
  pointing: boolean;
  orientation: 'palm' | 'side' | 'back';
}

export type StringDecision =
  /** `style`: only when it is not Single (logs from before the styles have none). */
  | { type: 'created'; id: number; instrument: InstrumentId; fingers: [Finger, Finger]; hands: [number | null, number | null]; chosenBy: string; style?: StyleId }
  /** `maxLengthPalms`: the longest it was while live; pinned well under it means it was let go too soon (Round 3). */
  | { type: 'pinned'; id: number; instrument: InstrumentId; note: number; lengthPalms?: number; maxLengthPalms?: number }
  /** An end of the live string slipped (why), was re-grabbed (by which hand, after how long) or pinned after its grace (Round 3). */
  | { type: 'end'; id: number; end: 'a' | 'b'; what: 'slip' | 'regrab' | 'pinned'; why?: string; hand?: number; sameHand?: boolean; afterMs?: number; lengthPalms: number }
  | { type: 'note'; id: number; note: number }
  | { type: 'cancelled'; id: number }
  | { type: 'removed'; id: number; reason: string }
  | { type: 'instrument'; id: number; instrument: InstrumentId; from: InstrumentId }
  | { type: 'style'; id: number; style: StyleId; from: StyleId }
  | { type: 'edited'; id: number; what: 'move' | 'retune'; note: number }
  | { type: 'muted'; id: number }
  | { type: 'undone'; what: string; changed: number[] }
  | { type: 'no-instrument'; fingers: [Finger, Finger] };

export interface FrameDecision {
  hands: HandDecision[];
  strings: StringDecision[];
  plucks: { id: number; strength: number }[];
  /** Main player events (confirm, reset, released, …), by type. */
  player: string[];
}

export interface LoggedAction {
  /** Pipeline time of the action, ms from the start of the log. */
  t: number;
  /** Index of the last frame processed before the action (-1: before the first frame). */
  afterFrame: number;
  action: PlayAction;
}

/** "Wrong instrument?": the last string, and what the player meant. */
export interface WrongInstrumentLabel {
  t: number;
  stringId: number;
  made: InstrumentId;
  intended: InstrumentId;
  fingers: [Finger, Finger];
}

export interface DecisionLogInfo {
  version: 1;
  /** Detector settings at the start (for reading the log later). */
  settings: Record<string, unknown>;
  actions: LoggedAction[];
  wrongInstrument: WrongInstrumentLabel[];
}

const r5 = (v: number) => Math.round(v * 1e5) / 1e5;

/** The decisions of one frame, from the pipeline after `frame()`. */
export function decisionOf(p: PlayPipeline, out: EngineOutput, tracked: readonly TrackedHand[] = p.tracked): FrameDecision {
  const status = new Map(tracked.map((h) => [h.id, h.status]));
  const hands: HandDecision[] = out.hands.map((h) => {
    const st = status.get(h.id) ?? 'tracked';
    const f = st === 'tracked' ? p.engine.pinchFeatures(h.id) : null;
    const d: HandDecision = {
      id: h.id,
      status: st,
      main: h.main,
      scores: FINGERS.map((x) => r5(h.pinch.scores[x])),
      finger: h.pinch.finger,
      pending: h.pinch.pending?.finger ?? null,
      serial: h.pinch.serial,
      pointing: h.pinch.pointing,
      orientation: h.pinch.orientation,
    };
    if (f) d.features = Array.from(f, r5);
    return d;
  });
  return {
    hands,
    strings: stringDecisions(out.strings),
    plucks: out.plucks.map((x) => ({ id: x.string.id, strength: r5(x.strength) })),
    player: out.player.map((e) => e.type),
  };
}

export function stringDecisions(events: EngineOutput['strings']): StringDecision[] {
  return events.map((e): StringDecision => {
    switch (e.type) {
      case 'created':
        return { type: 'created', id: e.string.id, instrument: e.string.instrument, fingers: [...e.string.fingers], hands: [e.string.aHand, e.string.bHand], chosenBy: e.string.chosenBy, ...(e.string.style !== 'single' ? { style: e.string.style } : {}) };
      case 'pinned':
        return { type: 'pinned', id: e.string.id, instrument: e.string.instrument, note: e.string.note, lengthPalms: r5(e.string.lengthPalms), maxLengthPalms: r5(e.string.maxLengthPalms) };
      case 'end': {
        const base = { type: 'end' as const, id: e.string.id, end: e.end, what: e.what, lengthPalms: r5(e.string.lengthPalms) };
        if (e.what === 'slip') return { ...base, why: e.why };
        if (e.what === 'regrab') return { ...base, hand: e.hand, sameHand: e.sameHand, afterMs: Math.round(e.afterMs) };
        return base;
      }
      case 'note':
        return { type: 'note', id: e.string.id, note: e.string.note };
      case 'cancelled':
        return { type: 'cancelled', id: e.id };
      case 'removed':
        return { type: 'removed', id: e.id, reason: e.reason };
      case 'instrument':
        return { type: 'instrument', id: e.string.id, instrument: e.string.instrument, from: e.from };
      case 'style':
        return { type: 'style', id: e.string.id, style: e.string.style, from: e.from };
      case 'edited':
        return { type: 'edited', id: e.string.id, what: e.what, note: e.string.note };
      case 'muted':
        return { type: 'muted', id: e.string.id };
      case 'undone':
        return { type: 'undone', what: e.what, changed: [...e.changed] };
      case 'no-instrument':
        return { type: 'no-instrument', fingers: [...e.fingers] };
    }
  });
}

/**
 * Replays a logged recording through a fresh pipeline; returns its decisions
 * per frame (null for frames with none logged, unless `every`).
 * `pinch`: another classifier (comparing models offline); `onFrame` sees the
 * pipeline after each frame.
 */
export function replayDecisions(
  rec: LandmarkRecording,
  opts: { pinch?: PinchOptions; every?: boolean; onFrame?: (i: number, p: PlayPipeline, out: EngineOutput) => void } = {},
): (FrameDecision | null)[] {
  const log = rec.decisionLog;
  let size = { width: rec.source.width, height: rec.source.height };
  let screen: ScreenInfo | null = null;
  const p = new PlayPipeline(() => size, opts.pinch ?? {});
  const actions = [...(log?.actions ?? [])];
  const applyUpTo = (index: number) => {
    while (actions.length && actions[0]!.afterFrame <= index) {
      const a = actions.shift()!;
      p.act(a.action, a.t);
    }
  };
  applyUpTo(-1);
  return rec.frames.map((f: LandmarkFrame, i) => {
    if (f.size) size = { ...f.size };
    if (f.screen !== undefined) screen = f.screen ? { ...f.screen } : null;
    const out = p.frame({ t: f.t, hands: f.hands, poses: f.poses ?? null, size, mirrored: rec.source.mirrored, screen });
    const d = f.decision || opts.every ? decisionOf(p, out) : null;
    opts.onFrame?.(i, p, out);
    applyUpTo(i);
    return d;
  });
}

export interface Mismatch {
  frame: number;
  t: number;
  what: string;
  live: unknown;
  replay: unknown;
}

/** Continuous values (features, probabilities, strengths) may differ by this much after rounding to 5 decimals. */
const TOL = 2e-5;

/**
 * Every decision of the log against a replay. Discrete decisions (status,
 * fingers, counts, string events) must match exactly; features and
 * probabilities within rounding.
 */
export function compareDecisions(rec: LandmarkRecording, replay: readonly (FrameDecision | null)[]): Mismatch[] {
  const out: Mismatch[] = [];
  rec.frames.forEach((f, i) => {
    const live = f.decision;
    const rep = replay[i];
    if (!live) return;
    const bad = (what: string, a: unknown, b: unknown) => out.push({ frame: i, t: f.t, what, live: a, replay: b });
    if (!rep) return bad('frame', live, null);
    if (live.hands.length !== rep.hands.length) bad('hands', live.hands.map((h) => h.id), rep.hands.map((h) => h.id));
    live.hands.forEach((a, k) => {
      const b = rep.hands[k];
      if (!b) return;
      for (const key of ['id', 'status', 'main', 'finger', 'pending', 'serial', 'pointing', 'orientation'] as const) {
        if (a[key] !== b[key]) bad(`hand ${a.id} ${key}`, a[key], b[key]);
      }
      if (a.scores.some((v, j) => Math.abs(v - (b.scores[j] ?? NaN)) > TOL)) bad(`hand ${a.id} scores`, a.scores, b.scores);
      const fa = a.features ?? [];
      const fb = b.features ?? [];
      if (fa.length !== fb.length || fa.some((v, j) => Math.abs(v - fb[j]!) > TOL)) {
        const j = fa.findIndex((v, k2) => !(Math.abs(v - (fb[k2] ?? NaN)) <= TOL));
        bad(`hand ${a.id} features${j >= 0 ? ` [${j}]` : ''}`, j >= 0 ? fa[j] : fa.length, j >= 0 ? fb[j] : fb.length);
      }
    });
    if (JSON.stringify(live.strings) !== JSON.stringify(rep.strings)) bad('strings', live.strings, rep.strings);
    if (live.plucks.length !== rep.plucks.length || live.plucks.some((x, k) => x.id !== rep.plucks[k]!.id || Math.abs(x.strength - rep.plucks[k]!.strength) > TOL)) {
      bad('plucks', live.plucks, rep.plucks);
    }
    if (live.player.join() !== rep.player.join()) bad('player', live.player, rep.player);
  });
  return out;
}

/** A short report of a parity check. */
export function parityReport(rec: LandmarkRecording, mismatches: readonly Mismatch[]): string {
  const logged = rec.frames.filter((f) => f.decision).length;
  if (!mismatches.length) return `Parity OK: ${logged} logged frames, every decision matches.`;
  const kinds = new Map<string, number>();
  for (const m of mismatches) {
    const k = m.what.replace(/hand \d+ /, 'hand ').replace(/ \[\d+\]/, '');
    kinds.set(k, (kinds.get(k) ?? 0) + 1);
  }
  const first = mismatches[0]!;
  return (
    `Parity FAILED: ${mismatches.length} mismatches in ${logged} logged frames (${[...kinds].map(([k, n]) => `${k} ${n}`).join(', ')}). ` +
    `First at frame ${first.frame} (t ${first.t.toFixed(1)} ms): ${first.what}: live ${JSON.stringify(first.live)}, replay ${JSON.stringify(first.replay)}`
  );
}
