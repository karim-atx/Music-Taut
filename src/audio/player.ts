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
import { DRONE, styleNotes } from './playStyles';
import { LOOP_IDS, Looper, type LoopNote } from './looper';
import type { BowMessage, LoopInfo, NoteMessage, ToWorklet } from './protocol';
import { sympathetic } from './sympathy';
import { TICK, VOICING } from './voicing';

export { DRONE };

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
  private readonly looper: Looper;
  /** A string played by the loop (its own id), for the picture. */
  onLooped: (m: NoteMessage) => void = () => {};

  constructor(sampleRate: number) {
    this.mixer = new Mixer(sampleRate);
    this.looper = new Looper(sampleRate);
  }

  get loop(): LoopInfo {
    const l = this.looper;
    return { state: l.state, layers: l.layerCount, seconds: l.seconds, at: l.position(this.mixer.time) };
  }

  handle(m: ToWorklet): void {
    if (m.type === 'pluck' || m.type === 'bow' || m.type === 'bowEnd') {
      if (m.type !== 'pluck' || !m.kind || m.kind === 'note') this.looper.heard(m, this.mixer.time);
      this.note(m);
    } else if (m.type === 'stop') this.stop(m.fadeMs, m.stringId, m.keepLoop);
    else if (m.type === 'loop') this.loopDo(m.do);
    else if (m.type === 'space') this.mixer.space = m.space;
    else if (m.type === 'light') this.mixer.light = m.on;
  }

  private note(m: LoopNote, delay = 0): void {
    if (m.type === 'pluck') this.pluck(m, delay);
    else if (m.type === 'bow') this.bow(m);
    else this.bowEnd(m.stringId);
  }

  private loopDo(what: 'press' | 'undo' | 'clear'): void {
    if (what === 'press') this.looper.press(this.mixer.time);
    else {
      const before = this.looper.layerCount;
      if (what === 'undo') this.looper.undo();
      else this.looper.clear();
      // What the layers taken away are still sounding goes with them.
      for (let i = this.looper.layerCount; i < before; i++) this.silence(120, (id) => Math.floor(id / LOOP_IDS) === i + 1);
    }
  }

  /** The loop's notes in the next `n` samples, each at its exact sample. */
  private playLoop(n: number): void {
    const now = this.mixer.time;
    this.looper.tick(now, this.mixer.sustained('drone').some((id) => id < LOOP_IDS) || this.mixer.sustained('bow').some((id) => id < LOOP_IDS));
    for (const { at, layer, m } of this.looper.due(now, now + n)) {
      const base = LOOP_IDS * (layer + 1);
      if (!m) {
        // The layer begins again: what it held (a drone, a bow) ends, as it did not hold it yet the first time.
        for (const id of [...this.mixer.sustained('drone'), ...this.mixer.sustained('bow')]) if (Math.floor(id / LOOP_IDS) === layer + 1) this.stop(DRONE.fadeMs, id);
        continue;
      }
      if (m.type !== 'pluck') {
        this.note({ ...m, stringId: base + m.stringId });
        continue;
      }
      // Strings that ring along are left out: with several layers it would only be crowded.
      const { others: _others, ...own } = m;
      this.note(own.stringId === undefined ? own : { ...own, stringId: base + own.stringId }, (at - now) / this.mixer.sampleRate);
      this.onLooped(m);
    }
  }

  /** Strings whose drone is sounding (the player's own, not a loop's). */
  droning(): number[] {
    return this.mixer.sustained('drone').filter((id) => id < LOOP_IDS);
  }

  render(left: Float32Array, right: Float32Array): void {
    for (const [id, seen] of this.bowSeen) if (this.mixer.time - seen > (BOW.lostMs / 1000) * this.mixer.sampleRate) this.bowEnd(id);
    this.playLoop(left.length);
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

  private stop(fadeMs: number, stringId?: number, keepLoop = false): void {
    if (stringId !== undefined) return this.silence(fadeMs, (id) => id === stringId);
    if (keepLoop) return this.silence(fadeMs, (id) => id < LOOP_IDS);
    this.looper.pause();
    this.silence(fadeMs, () => true);
  }

  /** Fades these strings' sound, and forgets what they still had to play. */
  private silence(fadeMs: number, which: (id: number) => boolean): void {
    this.mixer.stop(fadeMs, which);
    for (const map of [this.droneStart, this.droneStop, this.bowSeen]) for (const id of [...map.keys()]) if (which(id)) map.delete(id);
  }

  /** `delay`: seconds from now (a loop's notes, to the sample). */
  private pluck(m: NoteMessage, delay = 0): void {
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
    for (const n of styleNotes(style, { midi, instrument: m.instrument, direction: m.direction, strength: m.strength, ...(m.scale ? { scale: m.scale } : {}) })) {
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
        n.at + delay,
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
