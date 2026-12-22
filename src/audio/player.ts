/**
 * Plays the page's messages on the mixer: a flick becomes the notes of the
 * string's playing style (playStyles.ts), all scheduled to the sample. Pure:
 * the AudioWorklet runs it, and unit tests run it in Node.
 *
 * Drone: a flick starts it, the next flick stops it (no other gesture is
 * needed, and it can never pile up). The hand usually swings back over the
 * string after a flick, so within `DRONE.settle` of starting, another flick
 * only accents the note, and within `DRONE.settle` of stopping it is ignored.
 */
import { Mixer, type PluckParams } from './dsp';
import { styleNotes } from './playStyles';
import type { NoteMessage, ToWorklet } from './protocol';
import { TICK, VOICING } from './voicing';

export const DRONE = {
  /** Seconds in which the hand's swing back does not toggle the drone. */
  settle: 0.6,
  /** Fade when a flick stops it, ms. */
  fadeMs: 700,
};

const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);
const midiOf = (freq: number) => 69 + 12 * Math.log2(freq / 440);

export class Player {
  readonly mixer: Mixer;
  /** When each string's drone was started and stopped by a flick (mixer samples). */
  private droneStart = new Map<number, number>();
  private droneStop = new Map<number, number>();

  constructor(sampleRate: number) {
    this.mixer = new Mixer(sampleRate);
  }

  handle(m: ToWorklet): void {
    if (m.type === 'pluck') this.pluck(m);
    else if (m.type === 'stop') this.stop(m.fadeMs, m.stringId);
    else if (m.type === 'master') this.mixer.master = m.gain;
  }

  /** Strings whose drone is sounding. */
  droning(): number[] {
    return this.mixer.sustained();
  }

  render(left: Float32Array, right: Float32Array): void {
    this.mixer.render(left, right);
  }

  private stop(fadeMs: number, stringId?: number): void {
    this.mixer.stop(fadeMs, stringId);
    if (stringId === undefined) {
      this.droneStart.clear();
      this.droneStop.clear();
    } else {
      this.droneStart.delete(stringId);
      this.droneStop.delete(stringId);
    }
  }

  private pluck(m: NoteMessage): void {
    const id = m.stringId;
    const base: PluckParams = {
      freq: m.freq,
      strength: m.strength,
      position: m.position,
      direction: m.direction,
      pan: m.pan,
      voicing: VOICING[m.instrument],
    };
    if (id !== undefined) base.stringId = id;
    if (m.kind === 'tick') {
      this.mixer.pluck({ ...base, t60: TICK.t60, level: TICK.gain });
      return;
    }
    // Without a string there is nothing that could stop a drone later: play one note.
    let style = m.style ?? 'single';
    if (style === 'drone' && id === undefined) style = 'single';
    const accent = style === 'drone' && this.drone(id!);
    if (accent === null) return;
    // A new flick replaces what the string still had to play.
    if (id !== undefined) this.mixer.cancel(id);
    const midi = m.midi ?? Math.round(midiOf(m.freq));
    for (const n of styleNotes(style, { midi, instrument: m.instrument, direction: m.direction, strength: m.strength })) {
      if (accent && n.voice === 'drone') continue;
      this.mixer.pluck(
        {
          ...base,
          freq: m.freq * (hz(n.midi) / hz(midi)),
          direction: n.direction,
          level: n.level,
          voice: n.voice,
          damps: n.damps && !accent,
          pan: Math.max(-1, Math.min(1, m.pan + n.spread)),
        },
        n.at,
      );
    }
  }

  /** What a flick does to a string's drone: false = start it, true = only accent it, null = nothing to play. */
  private drone(id: number): boolean | null {
    const now = this.mixer.time;
    const settle = DRONE.settle * this.mixer.sampleRate;
    if (this.mixer.sustained().includes(id)) {
      if (now - (this.droneStart.get(id) ?? -Infinity) < settle) return true;
      this.stop(DRONE.fadeMs, id);
      this.droneStop.set(id, now);
      return null;
    }
    if (now - (this.droneStop.get(id) ?? -Infinity) < settle) return null;
    this.droneStart.set(id, now);
    return false;
  }
}
