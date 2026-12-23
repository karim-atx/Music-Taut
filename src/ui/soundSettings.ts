/**
 * Scale, octaves and volume: what the player chose, remembered on this device, and passed on to the play engine and
 * the sound. The settings panel reads `scale`, `octave(id)` and `volume`, and calls the `set…` functions; everything
 * else happens here. Choices are for new strings (and strings re-tuned afterwards); strings on screen keep their note.
 *
 * Every localStorage call is wrapped: blocked storage just means the defaults each time.
 */
import { DEFAULT_VOLUME } from '../audio/engine';
import { DEFAULT_SPACE, isSpaceId, type SpaceId } from '../audio/spaces';
import type { PlayAction } from '../gestures/pipeline';
import { INSTRUMENTS, type InstrumentId } from '../model/instruments';
import { clampOctave } from '../model/pitch';
import { DEFAULT_SCALE, isScaleId, type ScaleId } from '../model/scales';

const KEY = { scale: 'taut.scale', octaves: 'taut.octaves', volume: 'taut.volume', space: 'taut.space' };

function read(key: string): unknown {
  try {
    return JSON.parse(window.localStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Not stored: it still applies until the page is closed.
  }
}

export interface SoundSettingsHost {
  /** What the string board has now (a replay may have changed it). */
  board: { readonly scale: ScaleId; octave(id: InstrumentId): number };
  /** Through the app's one door for player actions, so decision logs have it. */
  act(a: PlayAction, now?: number): void;
  volume(v: number): void;
  space(s: SpaceId): void;
}

export class SoundSettings {
  private chosen: ScaleId;
  private shifts: Partial<Record<InstrumentId, number>> = {};
  private loud: number;
  private room: SpaceId;

  constructor(private readonly host: SoundSettingsHost) {
    const scale = read(KEY.scale);
    this.chosen = isScaleId(scale) ? scale : DEFAULT_SCALE;
    const saved = read(KEY.octaves) as Record<string, unknown> | null;
    for (const { id } of INSTRUMENTS) {
      const v = saved?.[id];
      if (typeof v === 'number') this.shifts[id] = clampOctave(id, v);
    }
    const space = read(KEY.space);
    this.room = isSpaceId(space) ? space : DEFAULT_SPACE;
    const v = read(KEY.volume);
    this.loud = typeof v === 'number' && v >= 0 && v <= 1 ? v : DEFAULT_VOLUME;
  }

  get scale(): ScaleId {
    return this.chosen;
  }

  setScale(scale: ScaleId): void {
    this.chosen = scale;
    write(KEY.scale, scale);
    this.apply();
  }

  /** Whole octaves up (+) or down (−); the limits are Instrument.octaves. */
  octave(id: InstrumentId): number {
    return this.shifts[id] ?? 0;
  }

  setOctave(id: InstrumentId, octave: number): void {
    this.shifts[id] = clampOctave(id, octave);
    write(KEY.octaves, this.shifts);
    this.apply();
  }

  /** What the strings sound in. */
  get space(): SpaceId {
    return this.room;
  }

  setSpace(space: SpaceId): void {
    this.room = space;
    write(KEY.space, space);
    this.host.space(space);
  }

  /** 0 (silent) … 1. */
  get volume(): number {
    return this.loud;
  }

  setVolume(volume: number): void {
    this.loud = Math.max(0, Math.min(1, volume));
    write(KEY.volume, this.loud);
    this.host.volume(this.loud);
  }

  /** Puts the player's own scale and octaves on the board (at start, and after a replay or a guided test). */
  apply(now?: number): void {
    this.put(this.chosen, (id) => this.octave(id), now);
  }

  /** The standard scale and octaves (guided tests ask for notes of these). */
  standard(now?: number): void {
    this.put(DEFAULT_SCALE, () => 0, now);
  }

  private put(scale: ScaleId, octave: (id: InstrumentId) => number, now?: number): void {
    const { board, act } = this.host;
    if (board.scale !== scale) act({ type: 'scale', scale }, now);
    for (const { id } of INSTRUMENTS) if (board.octave(id) !== octave(id)) act({ type: 'octave', instrument: id, octave: octave(id) }, now);
  }
}
