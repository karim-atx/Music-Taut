/**
 * What the strings do on screen, from the same numbers as the sound (PLAN.md, Visuals and vibration): turns flicks,
 * bows and string events into motion (model/vibration.ts), short effects on the string (StringFx, drawn by
 * strings.ts) and particles (particles.ts). The notes of a style, their times and their decay come from the audio
 * code itself (playStyles.ts, voicing.ts), so what moves is what sounds. No canvas; tested in
 * tests/unit/stringMotion.test.ts.
 */
import { DRONE, TREMOLO, styleNotes } from '../audio/playStyles';
import { SPACE } from '../audio/spaces';
import { sympathetic, type OtherString } from '../audio/sympathy';
import { VOICING, decayTime, earlyLoss } from '../audio/voicing';
import { midiToHz } from '../model/pitch';
import type { StringEvent, TautString } from '../model/strings';
import { playingStyle } from '../model/styles';
import { Vibration, tauFromT60, visibleFrequency, type Strike } from '../model/vibration';
import type { Pt } from '../tracking/space';
import { FlashLimiter } from './flashLimit';
import { Particles } from './particles';

/** The short effects of one string: when each began (ms), −Infinity if never. */
export interface StringFx {
  /** A pinch took hold of an end. */
  lockA: number;
  lockB: number;
  /** Snapped into place. */
  pinAt: number;
  /** Plucked at `pluckX` (0..1): a wave of light runs from there to both ends. */
  waveAt: number;
  /** A small flash where it was plucked. */
  flareAt: number;
  pluckX: number;
  pluckStrength: number;
  /** Muted by the player. */
  muteAt: number;
  /** Deleted: it comes apart. */
  frayAt: number;
  /** Back after an undo: it fades in. */
  backAt: number;
}

/** How long each effect lasts, ms. */
export const FX_MS = { lock: 280, pin: 520, wave: 300, flare: 200, mute: 700, back: 220 };

/** A string shows at most two waves a second, however fast it is plucked. */
const WAVE_APART_MS = 500;
/** How much a drone, and a string ringing along, move against a hard flick. */
const DRONE_LEVEL = 0.3;
const RING_LEVEL = 0.16;

interface Entry {
  vib: Vibration;
  fx: StringFx;
  /** When its drone was first seen sounding, and when a flick stopped it. */
  droneOn: number | null;
  droneOff: number;
}

const newFx = (): StringFx => ({ lockA: -Infinity, lockB: -Infinity, pinAt: -Infinity, waveAt: -Infinity, flareAt: -Infinity, pluckX: 0.5, pluckStrength: 0, muteAt: -Infinity, frayAt: -Infinity, backAt: -Infinity });

const NONE: ReadonlySet<number> = new Set();

export class StringMotions {
  private readonly map = new Map<number, Entry>();
  readonly particles = new Particles();
  private readonly flashes = new FlashLimiter();
  /** Calm: no sparks, waves, flares or dust; smaller swings (drawn so by strings.ts). */
  reducedMotion = false;
  /** The sound comes back (audio/spaces.ts): so does the swing, softer each time. */
  echo = false;
  /** False on the low tier: no particles, no strings ringing along (nor in the sound). */
  rich = true;
  /** Is the picture mirrored? (Which way sparks fly.) */
  mirrored = true;
  /** CSS pixels per unit of camera space, for how much dust a string makes. */
  scale = 400;
  private droning: ReadonlySet<number> = NONE;

  constructor(private readonly find: (id: number) => TautString | undefined) {}

  private entry(s: TautString): Entry {
    const hz = midiToHz(s.note);
    const freq = visibleFrequency(hz);
    const tau = tauFromT60(decayTime(VOICING[s.instrument], hz));
    let e = this.map.get(s.id);
    if (!e) {
      e = { vib: new Vibration(freq, tau), fx: newFx(), droneOn: null, droneOff: -Infinity };
      this.map.set(s.id, e);
    } else if (e.vib.freq !== freq || e.vib.tau !== tau) {
      // Another note or instrument since: it swings its new way.
      e.vib = new Vibration(freq, tau);
    }
    return e;
  }

  vibration(id: number): Vibration | null {
    return this.map.get(id)?.vib ?? null;
  }

  fx(id: number): StringFx | null {
    return this.map.get(id)?.fx ?? null;
  }

  /** A flick, at the moment its sound starts. */
  pluck(s: TautString, p: { strength: number; position: number; direction: number }, others: readonly OtherString[], now: number): void {
    const e = this.entry(s);
    let accent = false;
    if (s.style === 'drone') {
      // The same rules as the sound (player.ts): the flick that stops a drone plays nothing.
      const settle = DRONE.settle * 1000;
      if (this.droning.has(s.id)) {
        accent = e.droneOn === null || now - e.droneOn < settle;
        if (!accent) {
          e.droneOff = now;
          e.vib.damp(now, DRONE.fadeMs);
          return;
        }
      } else if (now - e.droneOff < settle) return;
    }
    const v = VOICING[s.instrument];
    const side = p.direction >= 0 ? 1 : -1;
    const notes = styleNotes(s.style, { midi: s.note, instrument: s.instrument, direction: p.direction, strength: p.strength, scale: s.scale });
    const lines = playingStyle(s.style).lines;
    e.vib.cancel(now);
    for (const n of notes) {
      if (n.voice === 'drone') continue; // Held for as long as it sounds (frame()).
      // Calm: a tremolo is one stroke that fades, not a shake 14 times a second.
      if (this.reducedMotion && s.style === 'tremolo' && n.at > 0) break;
      const hz = midiToHz(n.midi);
      const pure = n.voice === 'pure';
      const t60 = decayTime(v, hz, pure);
      const strike: Strike = {
        strength: p.strength * n.level,
        position: p.position,
        side: n.direction,
        // A harmonic is drawn on the whole string, swinging in halves.
        hz: pure ? midiToHz(s.note) : hz,
        tau: tauFromT60(t60),
        tauHigh: tauFromT60(pure ? t60 * 0.5 : v.t60High * (0.8 + 0.4 * p.strength)),
        attackMs: s.style === 'tremolo' ? 25 : 12,
        damps: n.damps,
      };
      // The loop loses `earlyLoss` once a period, less and less. Shown softer than it is: it is heard as less, too.
      if (!pure) strike.early = { drop: -0.6 * Math.log(1 - earlyLoss(v, hz, t60)) * hz * v.early.seconds, seconds: v.early.seconds };
      if (pure) strike.modes = 'even';
      // The lowest note is the first line.
      if (lines > 1) strike.line = notes.filter((m) => m.midi < n.midi).length;
      if (s.style === 'tremolo') {
        if (n.at === 0) strike.lightTau = TREMOLO.seconds * 0.4;
        else strike.lights = false;
      }
      e.vib.strike(now + n.at * 1000, strike);
      if (this.echo && !this.reducedMotion && s.style !== 'tremolo') {
        for (const k of [1, 2]) e.vib.strike(now + (n.at + k * SPACE.echo.seconds) * 1000, { ...strike, strength: strike.strength * SPACE.echo.feedback ** k, damps: false });
      }
    }
    const at = this.point(s, p.position);
    const { fx } = e;
    fx.muteAt = -Infinity;
    if (!this.reducedMotion && now - fx.waveAt >= WAVE_APART_MS) {
      fx.waveAt = now;
      fx.pluckX = p.position;
      fx.pluckStrength = p.strength;
      if (this.flashes.allow(at, now)) {
        fx.flareAt = now;
        if (this.rich) this.particles.sparks(at, this.across(s, side), p.strength, s.instrument, now);
      }
    }
    if (!accent && this.rich) this.ringAlong(s, p.strength, others, now);
  }

  /** Strings an octave or a fifth away shimmer in the harmonic they share with the plucked one. */
  private ringAlong(s: TautString, strength: number, others: readonly OtherString[], now: number): void {
    for (const o of sympathetic({ stringId: s.id, midi: s.note }, others)) {
      const other = this.find(o.stringId);
      if (!other) continue;
      const hz = midiToHz(o.midi);
      this.entry(other).vib.strike(now, {
        strength: RING_LEVEL * strength,
        position: 0.5,
        hz,
        tau: tauFromT60(decayTime(VOICING[o.instrument], hz * o.partial, true)),
        attackMs: 200,
        modes: o.partial,
        damps: false,
      });
    }
  }

  /** The bow moves on a string: it quivers for as long as it does. */
  bow(s: TautString, strength: number, now: number): void {
    const { vib } = this.entry(s);
    vib.cancel(now);
    vib.hold(now, 0.12 + 0.16 * strength, 0.12);
  }

  bowEnd(id: number, now: number): void {
    this.map.get(id)?.vib.hold(now, 0, 0.08);
  }

  /** What happened to the strings, for the picture. */
  events(events: readonly StringEvent[], now: number): void {
    for (const e of events) {
      if (e.type === 'created') this.lock(e.string, 'ab', now);
      else if (e.type === 'end' && e.what === 'regrab') this.lock(e.string, e.end, now);
      else if (e.type === 'pinned') {
        // One wobble from where it sagged, and a soft glow.
        const x = this.entry(e.string);
        this.wobble(x.vib, e.string, 0.35, now);
        if (this.flashes.allow(this.point(e.string, 0.5), now)) x.fx.pinAt = now;
      } else if (e.type === 'note' && e.string.state === 'pinned') this.map.get(e.string.id)?.vib.damp(now, 80);
      else if (e.type === 'edited' && e.what === 'retune') this.wobble(this.entry(e.string).vib, e.string, 0.35, now);
      else if (e.type === 'instrument' || e.type === 'style') {
        const x = this.entry(e.string);
        x.vib.damp(now, 150);
        this.wobble(x.vib, e.string, 0.2, now);
      } else if (e.type === 'muted') {
        const x = this.entry(e.string);
        x.vib.damp(now, 90);
        x.fx.muteAt = now;
      } else if (e.type === 'removed') {
        const s = this.find(e.id);
        const x = s && this.entry(s);
        if (!s || !x) continue;
        x.vib.damp(now, 150);
        // Taken back by an undo: it just fades.
        if (e.reason === 'undo' || this.reducedMotion || !this.rich) continue;
        x.fx.frayAt = now;
        this.particles.dust(s.a, s.b, Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y) * this.scale, s.instrument, now);
      } else if (e.type === 'undone') {
        for (const id of e.changed) {
          const s = this.find(id);
          if (!s) continue;
          const x = this.entry(s);
          x.vib.damp(now, 150);
          x.fx = newFx();
          if (e.what === 'delete' || e.what === 'clear' || e.what === 'make') x.fx.backAt = now;
        }
      }
    }
  }

  private wobble(vib: Vibration, s: TautString, strength: number, now: number): void {
    const strike: Strike = { strength, position: 0.5, tau: Math.min(0.22, vib.tau) };
    if (s.style === 'harmonic') strike.modes = 'even';
    vib.strike(now, strike);
  }

  private lock(s: TautString, ends: 'a' | 'b' | 'ab', now: number): void {
    const { fx } = this.entry(s);
    if (ends !== 'b' && this.flashes.allow(s.a, now)) fx.lockA = now;
    if (ends !== 'a' && this.flashes.allow(s.b, now)) fx.lockB = now;
  }

  /** All sound stops: every string comes to rest. */
  rest(now: number, ms = 150): void {
    for (const e of this.map.values()) e.vib.damp(now, ms);
  }

  clear(): void {
    this.map.clear();
    this.particles.clear();
  }

  /** Once per drawn frame: drones keep moving while they sound (`droning`: AudioEngine.droning). */
  frame(now: number, droning: ReadonlySet<number> = NONE): void {
    this.droning = droning;
    if (this.reducedMotion || !this.rich) this.particles.clear();
    for (const [id, e] of this.map) {
      const s = this.find(id);
      if (!s) {
        this.map.delete(id);
        continue;
      }
      if (droning.has(id)) {
        // Not while the flick that stopped it is still on its way to the sound.
        if (now - e.droneOff > 200) {
          e.droneOn ??= now;
          e.vib.hold(now, DRONE_LEVEL, 0.35);
        }
      } else if (e.droneOn !== null) {
        e.droneOn = null;
        e.vib.hold(now, 0, DRONE.fadeMs / 3000);
      }
      e.vib.prune(now);
    }
  }

  private point(s: TautString, x: number): Pt {
    return { x: s.a.x + (s.b.x - s.a.x) * x, y: s.a.y + (s.b.y - s.a.y) * x };
  }

  /** Across the string on the screen, pointing down it (`side` 1) or up. */
  private across(s: TautString, side: number): Pt {
    const dx = (s.b.x - s.a.x) * (this.mirrored ? -1 : 1);
    const dy = s.b.y - s.a.y;
    const len = Math.hypot(dx, dy) || 1;
    const down = dx < 0 ? -side : side;
    return { x: (-dy / len) * down, y: (dx / len) * down };
  }
}
