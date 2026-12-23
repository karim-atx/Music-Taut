/**
 * The looper: remembers the notes played (not their sound), repeats them in time, and takes more layers on top.
 * Pure; times are mixer samples. It runs on the audio thread (player.ts), so a loop keeps time however busy the page is.
 *
 * Made for hands that are in the air and cannot reach a button at the right moment:
 * - Recording starts with the first note, not with the button.
 * - The first loop closes by itself when the playing stops (or with the button), and `loopLength` finds the length that
 *   keeps the beat going, so the time it took to reach the button never ends up in the loop.
 * - A layer starts with its first note too, and ends by itself after one round.
 */
import type { BowMessage, NoteMessage } from './protocol';

export const LOOP = {
  /** The first loop closes after this much silence, seconds, or this many beats if that is longer. */
  silence: 2.2,
  silenceBeats: 3,
  shortest: 0.4,
  longest: 30,
  layers: 6,
};

/** Repeated notes sound as strings of their own (layer × this + the string's id), so they never damp what is being played. */
export const LOOP_IDS = 1_000_000;

/** What the player hears about. 'ready': waiting for the first note of a loop or a layer. */
export type LoopState = 'off' | 'ready' | 'recording' | 'playing' | 'layer-ready' | 'layering' | 'paused';

export type LoopNote = NoteMessage | BowMessage | { type: 'bowEnd'; stringId: number };

interface Layer {
  /** Where in the loop its first note is: its held notes (drones) end there, and start again. */
  origin: number;
  notes: { at: number; m: LoopNote }[];
}

/** Notes closer together than this are one strum (seconds). */
const STRUM = 0.06;

/** The usual time between notes, seconds; null with fewer than two. */
export function beatOf(onsets: readonly number[]): number | null {
  const starts = onsets.filter((t, i) => i === 0 || t - onsets[i - 1]! > STRUM);
  if (starts.length < 2) return null;
  const gaps = starts.slice(1).map((t, i) => t - starts[i]!).sort((a, b) => a - b);
  return Math.max(0.15, gaps[Math.floor((gaps.length - 1) / 2)]!);
}

/**
 * How long a loop with these notes is (seconds from its first note), closed at `closed`. The end is one to four beats
 * after the last note: near where it was closed, best on a multiple of four beats, and rather sooner than later.
 */
export function loopLength(onsets: readonly number[], closed: number): number {
  const beat = beatOf(onsets);
  if (beat === null) return Math.max(LOOP.shortest, closed);
  const last = onsets[onsets.length - 1]!;
  let best = Infinity;
  let length = closed;
  for (let k = 1; k <= 4; k++) {
    const end = last + k * beat;
    const beats = Math.round(end / beat);
    const off = Math.min(1, Math.abs(closed - end) / beat);
    const cost = off + (beats % 4 === 0 ? 0 : beats % 2 === 0 ? 0.35 : 0.7) + 0.4 * (k - 1);
    if (cost < best - 1e-9) {
      best = cost;
      length = end;
    }
  }
  return Math.max(LOOP.shortest, length);
}

export class Looper {
  state: LoopState = 'off';
  private layers: Layer[] = [];
  /** The notes being recorded: the first loop's from its start, a layer's by their place in the loop. */
  private take: Layer = { origin: 0, notes: [] };
  private onsets: number[] = [];
  /** When the loop (or its first take) started, the last time it was started. */
  private start = 0;
  private length = 0;
  private layerStart = 0;
  private lastHeard = 0;

  constructor(private readonly rate: number) {}

  get layerCount(): number {
    return this.layers.length;
  }

  /** Seconds; 0 until the first loop is closed. */
  get seconds(): number {
    return this.length / this.rate;
  }

  /** Where in the loop it is, seconds. */
  position(now: number): number {
    return this.length > 0 && this.state !== 'paused' ? ((now - this.start) % this.length) / this.rate : 0;
  }

  /** The one button: record, close the loop, add a layer; or take that back while no note has come. */
  press(now: number): void {
    if (this.state === 'off') this.state = 'ready';
    else if (this.state === 'ready') this.state = 'off';
    else if (this.state === 'recording') this.close(now);
    else if (this.state === 'playing' && this.layers.length < LOOP.layers) this.state = 'layer-ready';
    else if (this.state === 'layer-ready') this.state = 'playing';
    else if (this.state === 'layering') this.keepLayer();
    else if (this.state === 'paused') {
      this.state = 'playing';
      this.start = now;
    }
  }

  /** Takes back the newest layer (the one being played, if any). Without layers the loop is over. */
  undo(): void {
    if (this.state === 'layer-ready' || this.state === 'layering') this.state = 'playing';
    else {
      this.layers.pop();
      if (this.layers.length === 0) this.clear();
    }
  }

  clear(): void {
    this.state = 'off';
    this.layers = [];
    this.length = 0;
  }

  /** The page is hidden, or nobody is playing: the loop waits; a first take that was not closed is dropped. */
  pause(): void {
    if (this.layers.length === 0) this.clear();
    else this.state = 'paused';
  }

  /** The player played this just now. */
  heard(m: LoopNote, now: number): void {
    const starts = m.type === 'pluck' || m.type === 'bow';
    if (this.state === 'ready' && starts) {
      this.state = 'recording';
      this.start = now;
      this.take = { origin: 0, notes: [] };
      this.onsets = [];
    } else if (this.state === 'layer-ready' && starts) {
      this.state = 'layering';
      this.layerStart = now;
      this.take = { origin: (now - this.start) % this.length, notes: [] };
    }
    const first = this.state === 'recording';
    if (!first && this.state !== 'layering') return;
    const at = first ? now - this.start : (now - this.start) % this.length;
    // A moving bow sends many messages: only its start is a beat.
    const bowing = m.type === 'bow' && this.take.notes.some((n) => n.m.type === 'bow' && n.m.stringId === m.stringId);
    if (first && starts && !bowing) this.onsets.push(at / this.rate);
    this.take.notes.push({ at, m });
    this.lastHeard = now;
  }

  /** `sounding`: a drone or a bow is still being played, so it is not silent. */
  tick(now: number, sounding: boolean): void {
    if (this.state === 'recording') {
      const t = (now - this.start) / this.rate;
      if (sounding) this.lastHeard = now;
      const beat = beatOf(this.onsets);
      const quiet = (now - this.lastHeard) / this.rate;
      if (t >= LOOP.longest || (beat !== null && quiet > Math.max(LOOP.silence, LOOP.silenceBeats * beat))) this.close(now, sounding);
    } else if (this.state === 'layering' && now - this.layerStart >= this.length) this.keepLayer();
  }

  /** Closes the first loop. Closed in time, it goes on in time; closed late, it starts again from the top. */
  private close(now: number, sounding = false): void {
    const t = (now - this.start) / this.rate;
    const length = sounding ? t : Math.min(LOOP.longest, loopLength(this.onsets, t));
    this.length = Math.max(1, Math.round(length * this.rate));
    // Closed before the last notes' beat was over: they stay, the loop ends after them.
    this.take.notes = this.take.notes.filter((n) => n.at < this.length);
    this.layers = [this.take];
    if (t > length + 0.5 * (beatOf(this.onsets) ?? 0)) this.start = now;
    this.state = 'playing';
  }

  private keepLayer(): void {
    this.take.notes.sort((a, b) => a.at - b.at);
    this.layers.push(this.take);
    this.state = 'playing';
  }

  /** What the layers play from `from` up to (not including) `to`, soonest first. `ends`: a layer begins again, so its held notes stop. */
  due(from: number, to: number): { at: number; layer: number; m: LoopNote | null }[] {
    if (this.length === 0 || this.state === 'paused' || this.state === 'off') return [];
    const out: { at: number; layer: number; m: LoopNote | null }[] = [];
    this.layers.forEach((l, layer) => {
      const add = (at: number, m: LoopNote | null) => {
        // The first time at or after `from`.
        let t = this.start + at + Math.max(0, Math.ceil((from - this.start - at) / this.length)) * this.length;
        for (; t < to; t += this.length) out.push({ at: t, layer, m });
      };
      add(l.origin, null);
      for (const n of l.notes) add(n.at, n.m);
    });
    return out.sort((a, b) => a.at - b.at);
  }
}
