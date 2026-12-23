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
import type { PluckParams } from './dsp';
import { MAX_VOICES, Mixer } from './mixer';
import { styleNotes } from './playStyles';
import type { BowMessage, NoteMessage, ToWorklet } from './protocol';
import { sympathetic } from './sympathy';
import { TICK, VOICING } from './voicing';

export const DRONE = {
  /** Seconds in which the hand's swing back does not toggle the drone. */
  settle: 0.6,
  /** Fade when a flick stops it, ms. */
  fadeMs: 700,
};

export const BOW = {
  /** Without news of the bow for this long it lifts by itself: a lost message never leaves a note hanging. */
  lostMs: 500,
  /** The bow leaving the string, ms. */
  fadeMs: 220,
};

/** Strings ringing along: level against the plucked note, and how slowly they answer (ms). */
const RING = { level: 0.1, attackMs: 70 };

const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);
const midiOf = (freq: number) => 69 + 12 * Math.log2(freq / 440);

export class Player {
  readonly mixer: Mixer;
  /** When each string's drone was started and stopped by a flick (mixer samples). */
  private droneStart = new Map<number, number>();
  private droneStop = new Map<number, number>();
  /** Last news of each bow (mixer samples). */
  private bowSeen = new Map<number, number>();

  constructor(sampleRate: number) {
    this.mixer = new Mixer(sampleRate);
  }

  handle(m: ToWorklet): void {
    if (m.type === 'pluck') this.pluck(m);
    else if (m.type === 'stop') this.stop(m.fadeMs, m.stringId);
    else if (m.type === 'bow') this.bow(m);
    else if (m.type === 'bowEnd') this.bowEnd(m.stringId);
    else if (m.type === 'light') this.mixer.light = m.on;
    else if (m.type === 'master') this.mixer.master = m.gain;
  }

  /** Strings whose drone is sounding. */
  droning(): number[] {
    return this.mixer.sustained('drone');
  }

  render(left: Float32Array, right: Float32Array): void {
    for (const [id, seen] of this.bowSeen) if (this.mixer.time - seen > (BOW.lostMs / 1000) * this.mixer.sampleRate) this.bowEnd(id);
    this.mixer.render(left, right);
  }

  private bow(m: BowMessage): void {
    const speed = Math.min(1, Math.max(0, m.speed));
    const bow = this.mixer.bow(m.stringId);
    this.bowSeen.set(m.stringId, this.mixer.time);
    if (bow) return bow.setSpeed(speed);
    this.mixer.cancel(m.stringId);
    this.mixer.pluck({ freq: m.freq, strength: speed, position: 0.1, direction: 1, pan: m.pan, voicing: VOICING[m.instrument], stringId: m.stringId, voice: 'bow', damps: true });
  }

  private bowEnd(stringId: number): void {
    this.bowSeen.delete(stringId);
    this.mixer.bow(stringId)?.fade(Math.round((BOW.fadeMs / 1000) * this.mixer.sampleRate));
  }

  private stop(fadeMs: number, stringId?: number): void {
    this.mixer.stop(fadeMs, stringId);
    if (stringId === undefined) {
      this.droneStart.clear();
      this.droneStop.clear();
      this.bowSeen.clear();
    } else {
      this.droneStart.delete(stringId);
      this.droneStop.delete(stringId);
      this.bowSeen.delete(stringId);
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
    if (m.others && !accent) this.ringAlong(m, midi, m.others);
  }

  /** Other strings an octave or a fifth away answer quietly, unless the sound is already busy. */
  private ringAlong(m: NoteMessage, midi: number, others: NonNullable<NoteMessage['others']>): void {
    if (this.mixer.light || this.mixer.active > MAX_VOICES - 6) return;
    for (const o of sympathetic({ stringId: m.stringId, midi }, others)) {
      this.mixer.pluck({
        freq: hz(o.midi) * o.partial,
        strength: m.strength,
        position: 0.5,
        direction: 1,
        pan: o.pan,
        voicing: VOICING[o.instrument],
        stringId: o.stringId,
        voice: 'pure',
        level: RING.level,
        attackMs: RING.attackMs,
      });
    }
  }

  /** What a flick does to a string's drone: false = start it, true = only accent it, null = nothing to play. */
  private drone(id: number): boolean | null {
    const now = this.mixer.time;
    const settle = DRONE.settle * this.mixer.sampleRate;
    if (this.mixer.sustained('drone').includes(id)) {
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
