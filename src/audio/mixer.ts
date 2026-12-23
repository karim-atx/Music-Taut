/**
 * Everything after the single strings (dsp.ts): the voice cap, notes waiting
 * for their time, one wooden body per instrument, a small room and the
 * limiter. Pure TypeScript: runs in the AudioWorklet, in the landing page's
 * offline renders and in Node tests.
 */
import { KsVoice, SustainVoice, type PluckParams, type Voice } from './dsp';
import { Echo, SPACE, type SpaceId } from './spaces';
import { MASTER, type Mode, type Voicing } from './voicing';

/** Samples worked on at a time. */
const BLOCK = 128;

/** RBJ band-pass biquads (0 dB peak gain each) added together: the resonances of a wooden body. */
class Body {
  private readonly co: Float64Array;
  private readonly st: Float64Array;
  private readonly count: number;
  /** Samples since the last input that could still be ringing. */
  quiet = Infinity;

  constructor(modes: readonly Mode[], sr: number) {
    this.count = modes.length;
    this.co = new Float64Array(3 * modes.length);
    this.st = new Float64Array(2 * modes.length);
    modes.forEach((m, i) => {
      const w = (2 * Math.PI * Math.min(m.freq, sr * 0.45)) / sr;
      const alpha = Math.sin(w) / (2 * m.q);
      this.co[3 * i] = (m.gain * alpha) / (1 + alpha);
      this.co[3 * i + 1] = (-2 * Math.cos(w)) / (1 + alpha);
      this.co[3 * i + 2] = (1 - alpha) / (1 + alpha);
    });
  }

  /** Replaces the string signal in `x` by what the body adds. */
  run(x: Float32Array, wood: Float32Array, n: number): void {
    wood.fill(0, 0, n);
    for (let m = 0; m < this.count; m++) {
      const b = this.co[3 * m]!;
      const a1 = this.co[3 * m + 1]!;
      const a2 = this.co[3 * m + 2]!;
      let s1 = this.st[2 * m]!;
      let s2 = this.st[2 * m + 1]!;
      for (let i = 0; i < n; i++) {
        const v = x[i]!;
        // Transposed form; b1 is 0 and b2 is −b.
        const y = b * v + s1;
        s1 = s2 - a1 * y;
        s2 = -b * v - a2 * y;
        wood[i]! += y;
      }
      this.st[2 * m] = s1;
      this.st[2 * m + 1] = s2;
    }
  }
}

/** Room delays, ms: no common factors, so echoes never line up, and long enough together that no single one rings. */
const ROOM_MS = [19.3, 23.9, 28.7, 34.1, 39.7, 45.1, 51.7, 58.3];

/**
 * A small wooden room: eight delay lines feeding each other (a feedback delay
 * network), darker with every trip, about 0.6 s long. Quiet: it only takes the
 * dryness off. Stops working once its tail is gone. With longer lines and a
 * longer tail it is a hall (spaces.ts).
 */
export class Room {
  private readonly lines: Float32Array[];
  private readonly at = new Int32Array(ROOM_MS.length);
  private readonly lp = new Float64Array(ROOM_MS.length);
  private readonly g: Float64Array;
  private readonly k: number;
  private readonly pre: Float32Array;
  private preAt = 0;
  private hp = 0;
  private readonly hpK: number;
  private quiet = Infinity;
  private readonly tail: number;

  constructor(sr: number, seconds = 0.6, size = 1, preMs = 8) {
    this.lines = ROOM_MS.map((x) => new Float32Array(Math.round(((x * size) / 1000) * sr)));
    this.g = Float64Array.from(this.lines, (l) => 10 ** ((-3 * l.length) / sr / seconds));
    this.k = 1 - Math.exp((-2 * Math.PI * 4500) / sr);
    this.hpK = 1 - Math.exp((-2 * Math.PI * 180) / sr);
    this.pre = new Float32Array(Math.round((preMs / 1000) * sr));
    this.tail = Math.round(2.5 * seconds * sr);
  }

  /** Adds the room's answer to `send` into the stereo pair. */
  run(send: Float32Array, left: Float32Array, right: Float32Array, n: number): void {
    let peak = 0;
    for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(send[i]!));
    if (peak > 1e-6) this.quiet = 0;
    else if (this.quiet > this.tail) return;
    this.quiet += n;
    const { lines, at, lp, g, k, pre } = this;
    const count = lines.length;
    for (let i = 0; i < n; i++) {
      // Low notes stay out of the room: they would only make it muddy.
      const s = send[i]!;
      this.hp += this.hpK * (s - this.hp);
      const x = pre[this.preAt]!;
      pre[this.preAt] = s - this.hp;
      this.preAt = this.preAt + 1 === pre.length ? 0 : this.preAt + 1;
      let sum = 0;
      let l = 0;
      let r = 0;
      for (let j = 0; j < count; j++) {
        const v = lp[j]! + k * (lines[j]![at[j]!]! - lp[j]!);
        lp[j] = v;
        const y = v * g[j]!;
        sum += y;
        // Every other line to each side, with alternating signs, so low sums do not build up.
        if (j & 1) r += j & 2 ? -y : y;
        else l += j & 2 ? -y : y;
      }
      left[i]! += 0.7 * l;
      right[i]! += 0.7 * r;
      // Householder mixing: every line feeds all the others, losing nothing by itself.
      const back = x - (2 / count) * sum;
      for (let j = 0; j < count; j++) {
        const line = lines[j]!;
        const p = at[j]!;
        line[p] = lp[j]! * g[j]! + back;
        at[j] = p + 1 === line.length ? 0 : p + 1;
      }
    }
  }
}

/**
 * Peak limiter on the master output: never lets a sample past the ceiling
 * (−1 dBFS). It sees 1 ms ahead, so the gain glides down in time instead of
 * jumping, and recovers over ~150 ms.
 */
export class Limiter {
  private gain = 1;
  private step = 0;
  private target = 1;
  private hold = 0;
  private readonly release: number;
  private readonly ahead: number;
  private readonly dl: Float32Array;
  private readonly dr: Float32Array;
  private at = 0;
  constructor(
    sr: number,
    readonly ceiling = 10 ** (-1 / 20),
  ) {
    this.release = 1 - Math.exp(-1 / (0.15 * sr));
    this.ahead = Math.round(0.001 * sr);
    this.dl = new Float32Array(this.ahead);
    this.dr = new Float32Array(this.ahead);
  }
  run(left: Float32Array, right: Float32Array, from: number, to: number): void {
    for (let i = from; i < to; i++) {
      const peak = Math.max(Math.abs(left[i]!), Math.abs(right[i]!));
      if (peak * this.gain > this.ceiling || peak * this.target > this.ceiling) {
        const want = this.ceiling / peak;
        this.target = Math.min(this.target, want);
        this.step = Math.max(this.step, (this.gain - want) / this.ahead);
        this.hold = this.ahead + 1;
      }
      if (this.gain > this.target) this.gain = Math.max(this.target, this.gain - this.step);
      else if (this.hold > 0) this.hold--;
      else {
        this.step = 0;
        this.gain += (1 - this.gain) * this.release;
        this.target = 1;
      }
      const l = this.dl[this.at]! * this.gain;
      const r = this.dr[this.at]! * this.gain;
      this.dl[this.at] = left[i]!;
      this.dr[this.at] = right[i]!;
      this.at = this.at + 1 === this.ahead ? 0 : this.at + 1;
      left[i] = Math.max(-this.ceiling, Math.min(this.ceiling, l));
      right[i] = Math.max(-this.ceiling, Math.min(this.ceiling, r));
    }
  }
}

export const MAX_VOICES = 32;
/** On slow devices (the low tier): fewer voices, no room, one string per course. */
export const MAX_VOICES_LIGHT = 20;

interface Bus {
  body: Body;
  send: Float32Array;
  room: number;
}

/** All playing voices, notes waiting for their time, the voice cap, the bodies, the room and the limiter. */
export class Mixer {
  private voices: Voice[] = [];
  /** Notes still to come (chord, arpeggio, tremolo), soonest first. */
  private queue: { at: number; p: PluckParams }[] = [];
  private readonly buses = new Map<Voicing, Bus>();
  private readonly room: Room;
  /** Made when first chosen. */
  private hall: Room | null = null;
  private echo: Echo | null = null;
  private readonly silent = new Float32Array(BLOCK);
  private readonly limiter: Limiter;
  private readonly roomSend = new Float32Array(BLOCK);
  private readonly wood = new Float32Array(BLOCK);
  private clock = 0;
  private serial = 0;
  /** Level of everything, before the limiter. */
  master: number = MASTER;
  /** Cheaper sound for slow devices. */
  light = false;
  /** The room can be left out (the landing page adds its own). */
  withRoom = true;
  /** What the strings sound in: the player's choice. The one before rings out by itself. */
  space: SpaceId = 'room';

  constructor(readonly sampleRate: number) {
    this.limiter = new Limiter(sampleRate);
    this.room = new Room(sampleRate);
  }

  /** Samples rendered so far. */
  get time(): number {
    return this.clock;
  }

  get active(): number {
    return this.voices.filter((v) => !v.fading).length;
  }

  /** Notes waiting for their time. */
  get pending(): number {
    return this.queue.length;
  }

  /** The strings with a held note (a drone or a bow) sounding. */
  sustained(kind: 'drone' | 'bow'): number[] {
    return this.voices.flatMap((v) => (v instanceof SustainVoice && !v.fading && v.stringId !== undefined && v.bowed === (kind === 'bow') ? [v.stringId] : []));
  }

  /** The bowed note of a string, if it is sounding. */
  bow(stringId: number): SustainVoice | null {
    return this.voices.find((v): v is SustainVoice => v instanceof SustainVoice && v.bowed && !v.fading && v.stringId === stringId) ?? null;
  }

  /** Plays a note now, or `delay` seconds from now, to the sample. */
  pluck(p: PluckParams, delay = 0): void {
    if (delay <= 0) return this.start(p, this.clock);
    const at = this.clock + Math.round(delay * this.sampleRate);
    let i = this.queue.length;
    while (i > 0 && this.queue[i - 1]!.at > at) i--;
    this.queue.splice(i, 0, { at, p });
  }

  /** Forgets a string's notes that have not sounded yet. */
  cancel(stringId: number): void {
    this.queue = this.queue.filter((q) => q.p.stringId !== stringId);
  }

  private start(p: PluckParams, at: number): void {
    if (p.damps && p.stringId !== undefined) for (const v of this.voices) if (v.stringId === p.stringId) v.fade(Math.round(0.04 * this.sampleRate));
    // Full: drop the quietest, oldest note first (a very short fade, no click). A held note only when nothing else is left.
    const live = this.voices.filter((v) => !v.fading);
    if (live.length >= (this.light ? MAX_VOICES_LIGHT : MAX_VOICES)) {
      const plucked = live.filter((v) => !v.sustained);
      const victim = (plucked.length ? plucked : live).reduce((q, v) => (v.level < q.level || (v.level === q.level && v.startedAt < q.startedAt) ? v : q));
      victim.fade(Math.round(0.005 * this.sampleRate));
    }
    // A new burst of noise each time, or fast repeats sound like a machine.
    const q: PluckParams = p.seed === undefined ? { ...p, seed: ((p.freq * 1000) | 0) + 1 + 7919 * this.serial++ } : p;
    this.voices.push(q.voice === 'drone' || q.voice === 'bow' ? new SustainVoice(q, this.sampleRate, at) : new KsVoice(q, this.sampleRate, at, this.light));
  }

  private bus(v: Voicing): Bus {
    let b = this.buses.get(v);
    if (!b) {
      b = { body: new Body(v.body, this.sampleRate), send: new Float32Array(BLOCK), room: v.room };
      this.buses.set(v, b);
    }
    return b;
  }

  private readonly scaled = new Float32Array(BLOCK);
  private sendAt(level: number): Float32Array {
    for (let i = 0; i < BLOCK; i++) this.scaled[i] = this.roomSend[i]! * level;
    return this.scaled;
  }

  /** Fades every voice (or only these strings') over `ms` and forgets their notes to come. A note of no string counts as string 0. */
  stop(ms: number, which: (stringId: number) => boolean = () => true): void {
    this.queue = this.queue.filter((q) => !which(q.p.stringId ?? 0));
    for (const v of this.voices) if (which(v.stringId ?? 0)) v.fade(Math.round((ms / 1000) * this.sampleRate));
  }

  /** The next samples, up to `BLOCK` at a time (the worklet asks for 128). */
  render(left: Float32Array, right: Float32Array): void {
    if (left.length > BLOCK) {
      for (let i = 0; i < left.length; i += BLOCK) this.render(left.subarray(i, i + BLOCK), right.subarray(i, i + BLOCK));
      return;
    }
    const n = left.length;
    left.fill(0);
    right.fill(0);
    // Up to each waiting note's exact sample, then start it.
    let from = 0;
    while (from < n) {
      while (this.queue.length && this.queue[0]!.at <= this.clock + from) this.start(this.queue.shift()!.p, this.clock + from);
      const to = this.queue.length ? Math.min(n, this.queue[0]!.at - this.clock) : n;
      for (const v of this.voices) {
        if (v.done) continue;
        const bus = this.bus(v.voicing);
        bus.body.quiet = 0;
        v.render(left, right, bus.send, from, to);
      }
      from = to;
    }
    if (this.voices.some((v) => v.done)) this.voices = this.voices.filter((v) => !v.done);

    this.roomSend.fill(0);
    for (const { body, send, room } of this.buses.values()) {
      // A body with nothing left to ring costs nothing.
      if (body.quiet > 3 * this.sampleRate) continue;
      body.quiet += n;
      body.run(send, this.wood, n);
      for (let i = 0; i < n; i++) {
        const w = this.wood[i]!;
        left[i]! += w * Math.SQRT1_2;
        right[i]! += w * Math.SQRT1_2;
        this.roomSend[i]! += room * (send[i]! + w);
        send[i] = 0;
      }
    }
    if (this.withRoom && !this.light) this.room.run(this.roomSend, left, right, n);
    if (this.space === 'hall') this.hall ??= new Room(this.sampleRate, SPACE.hall.seconds, SPACE.hall.size, SPACE.hall.preMs);
    if (this.space === 'echo') this.echo ??= new Echo(this.sampleRate);
    this.hall?.run(this.space === 'hall' ? this.sendAt(SPACE.hall.send) : this.silent, left, right, n);
    this.echo?.run(this.space === 'echo' ? this.sendAt(SPACE.echo.send) : this.silent, left, right, n);
    for (let i = 0; i < n; i++) {
      left[i]! *= this.master;
      right[i]! *= this.master;
    }
    this.limiter.run(left, right, 0, n);
    this.clock += n;
  }
}

/** One plucked note rendered on its own (mono, no room): the landing page's notes. */
export function renderNote(p: PluckParams, sr: number, seconds: number, master = 1): Float32Array<ArrayBuffer> {
  const m = new Mixer(sr);
  m.withRoom = false;
  m.master = master;
  m.pluck({ ...p, pan: 0 });
  const left = new Float32Array(Math.round(sr * seconds));
  m.render(left, new Float32Array(left.length));
  return left;
}

/** The room as a stereo impulse response, for a ConvolverNode. */
export function roomImpulse(sr: number, seconds = 1): [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] {
  const n = Math.round(sr * seconds);
  const send = new Float32Array(n);
  send[0] = 1;
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  new Room(sr).run(send, left, right, n);
  return [left, right];
}
