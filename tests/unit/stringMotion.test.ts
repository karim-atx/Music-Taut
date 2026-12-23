/** What moves is what sounds (render/stringMotion.ts), the particle pool and the flash limit. */
import { describe, expect, it } from 'vitest';
import { TREMOLO, styleNotes } from '../../src/audio/playStyles';
import type { InstrumentId } from '../../src/model/instruments';
import type { StringEvent, TautString } from '../../src/model/strings';
import type { StyleId } from '../../src/model/styles';
import { FLASH, FlashLimiter } from '../../src/render/flashLimit';
import { DUST, MAX_PARTICLES, Particles, SPARKS } from '../../src/render/particles';
import { StringMotions } from '../../src/render/stringMotion';
import { sagOf } from '../../src/render/strings';

const string = (id: number, style: StyleId, note = 57, instrument: InstrumentId = 'guitar', y = 0): TautString => ({
  id, style, note, instrument, fingers: ['index', 'index'], chosenBy: 'picker', a: { x: -0.4, y }, b: { x: 0.4, y },
  aHand: null, bHand: null, aSlip: null, bSlip: null, aPinAt: null, bPinAt: null, state: 'pinned', createdAt: 0, pinnedAt: 0,
  removedAt: null, lengthPalms: 4, palm: 0.2, maxLengthPalms: 4, tuning: { scale: 'pentatonic', octave: 0 },
});
const hit = { strength: 0.8, position: 0.3, direction: 1 };
const motionOf = (...strings: TautString[]) => new StringMotions((id) => strings.find((s) => s.id === id));
/** When a line first moves, ms. */
const starts = (m: StringMotions, id: number, line: number): number => {
  for (let t = 0; t < 1000; t++) if (m.vibration(id)!.amplitude(t, line) > 0.05) return t;
  return -1;
};

describe('a flick in each style', () => {
  it.each(['chord', 'arpeggio', 'double'] as const)('%s: each line starts when its note does, lowest note first line', (style) => {
    for (const direction of [1, -1]) {
      const s = string(1, style);
      const m = motionOf(s);
      m.pluck(s, { ...hit, direction }, [], 0);
      const notes = styleNotes(style, { midi: s.note, instrument: s.instrument, direction, strength: hit.strength });
      const low = [...notes].sort((a, b) => a.midi - b.midi);
      low.forEach((n, line) => expect(Math.abs(starts(m, 1, line) - n.at * 1000), `${direction} line ${line}`).toBeLessThanOrEqual(1));
      if (style !== 'double') expect(starts(m, 1, direction > 0 ? 2 : 0)).toBeGreaterThan(starts(m, 1, direction > 0 ? 0 : 2));
    }
  });

  it('arpeggio lines light in the order they sound, chord strokes are 10 to 25 ms apart', () => {
    const s = string(1, 'arpeggio');
    const m = motionOf(s);
    m.pluck(s, hit, [], 0);
    expect(m.vibration(1)!.glow(60, 0)).toBeGreaterThan(0.3);
    expect(m.vibration(1)!.glow(60, 1)).toBe(0);
    expect(m.vibration(1)!.glow(150, 1)).toBeGreaterThan(0.3);
    expect(m.vibration(1)!.glow(150, 2)).toBe(0);
    const c = string(2, 'chord');
    const k = motionOf(c);
    k.pluck(c, hit, [], 0);
    const gap = starts(k, 2, 1) - starts(k, 2, 0);
    expect(gap).toBeGreaterThanOrEqual(10);
    expect(gap).toBeLessThanOrEqual(25);
  });

  it('tremolo is struck again and again, but its light only fades', () => {
    const s = string(1, 'tremolo', 67, 'violin');
    const m = motionOf(s);
    m.pluck(s, hit, [], 0);
    const v = m.vibration(1)!;
    let up = 0;
    let light = 1;
    for (let t = 40; t < TREMOLO.seconds * 1000; t++) {
      if (v.amplitude(t) > v.amplitude(t - 1) + 0.005) up++;
      expect(v.glow(t)).toBeLessThanOrEqual(light + 1e-9);
      light = v.glow(t);
    }
    expect(up).toBeGreaterThan(8);
    expect(v.amplitude(2600)).toBeLessThan(0.02);
  });

  it('tremolo with reduced motion is one stroke', () => {
    const s = string(1, 'tremolo', 67, 'violin');
    const m = motionOf(s);
    m.reducedMotion = true;
    m.pluck(s, hit, [], 0);
    for (let t = 1; t < 1500; t++) expect(m.vibration(1)!.amplitude(t)).toBeLessThanOrEqual(m.vibration(1)!.amplitude(t - 1));
  });

  it('harmonic: the middle never moves, the quarters do', () => {
    const s = string(1, 'harmonic');
    const m = motionOf(s);
    m.pluck(s, hit, [], 0);
    let most = 0;
    for (let t = 0; t < 800; t += 7) {
      expect(m.vibration(1)!.offset(0.5, t)).toBeCloseTo(0, 9);
      most = Math.max(most, Math.abs(m.vibration(1)!.offset(0.25, t)));
    }
    expect(most).toBeGreaterThan(0.2);
  });

  it('a harp rings on when an oud has stopped, as they sound', () => {
    const at = (i: InstrumentId) => {
      const s = string(1, 'single', 60, i);
      const m = motionOf(s);
      m.pluck(s, hit, [], 0);
      return m.vibration(1)!.amplitude(1500);
    };
    expect(at('harp')).toBeGreaterThan(10 * at('oud'));
  });
});

describe('drone, bow and strings ringing along', () => {
  it('a drone moves for as long as it sounds; the flick that stops it adds nothing', () => {
    const s = string(1, 'drone');
    const m = motionOf(s);
    const on = new Set([1]);
    m.pluck(s, hit, [], 0);
    for (let t = 16; t < 10_000; t += 16) m.frame(t, on);
    expect(m.vibration(1)!.amplitude(10_000)).toBeGreaterThan(0.2);
    m.pluck(s, hit, [], 10_000);
    for (let t = 10_016; t < 12_000; t += 16) m.frame(t, t < 10_060 ? on : new Set());
    expect(m.vibration(1)!.amplitude(10_050)).toBeLessThan(0.35);
    expect(m.vibration(1)!.amplitude(12_000)).toBeLessThan(0.01);
  });

  it('a bowed string keeps a small steady swing and rests after it', () => {
    const s = string(1, 'single', 67, 'violin');
    const m = motionOf(s);
    for (let t = 0; t < 2000; t += 33) m.bow(s, 0.5, t);
    const during = m.vibration(1)!.amplitude(1900);
    expect(during).toBeGreaterThan(0.1);
    expect(during).toBeLessThan(0.35);
    m.bowEnd(1, 2000);
    expect(m.vibration(1)!.amplitude(2600)).toBeLessThan(0.01);
  });

  it('a string an octave away shimmers faintly, others stay still, none on the low tier', () => {
    const played = string(1, 'single', 57);
    const octave = string(2, 'single', 69);
    const other = string(3, 'single', 62);
    const others = [octave, other].map((o) => ({ stringId: o.id, instrument: o.instrument, midi: o.note, pan: 0 }));
    const m = motionOf(played, octave, other);
    m.pluck(played, hit, others, 0);
    const a = m.vibration(2)!.amplitude(200);
    expect(a).toBeGreaterThan(0.02);
    expect(a).toBeLessThan(0.2);
    expect(m.vibration(3)?.amplitude(200) ?? 0).toBe(0);
    const low = motionOf(played, octave, other);
    low.rich = false;
    low.pluck(played, hit, others, 0);
    expect(low.vibration(2)).toBeNull();
    expect(low.particles.count(10)).toBe(0);
  });
});

describe('effects', () => {
  const removed = (id: number, reason: 'delete' | 'undo'): StringEvent => ({ type: 'removed', id, reason });

  it('pluck: sparks and a wave; reduced motion: neither, but the string still moves', () => {
    const s = string(1, 'single');
    const m = motionOf(s);
    m.pluck(s, hit, [], 0);
    expect(m.particles.count(1)).toBeGreaterThanOrEqual(SPARKS.min);
    expect(m.fx(1)!.waveAt).toBe(0);
    const calm = motionOf(s);
    calm.reducedMotion = true;
    calm.pluck(s, hit, [], 0);
    calm.events([removed(1, 'delete')], 50);
    expect(calm.particles.count(51)).toBe(0);
    expect(calm.fx(1)).toMatchObject({ waveAt: -Infinity, flareAt: -Infinity, frayAt: -Infinity });
    expect(calm.vibration(1)!.amplitude(20)).toBeGreaterThan(0.3);
  });

  it('sparks fly the way the finger went, mirrored picture or not', () => {
    for (const mirrored of [true, false]) {
      for (const direction of [1, -1]) {
        const s = string(1, 'single');
        const m = motionOf(s);
        m.mirrored = mirrored;
        m.pluck(s, { ...hit, direction }, [], 0);
        let vy = 0;
        m.particles.each(1, (p) => (vy += p.vy));
        expect(Math.sign(vy)).toBe(direction);
      }
    }
  });

  it('deleted: it frays into dust; taken back by an undo, or on the low tier, it just fades', () => {
    const s = string(1, 'single');
    const m = motionOf(s);
    m.events([removed(1, 'delete')], 0);
    expect(m.fx(1)!.frayAt).toBe(0);
    const n = m.particles.count(1);
    expect(n).toBeGreaterThan(3);
    expect(n).toBeLessThanOrEqual(DUST.max);
    expect(m.particles.count(1500)).toBe(0);
    const u = motionOf(s);
    u.events([removed(1, 'undo')], 0);
    expect(u.fx(1)!.frayAt).toBe(-Infinity);
    expect(u.particles.count(1)).toBe(0);
  });

  it('muted: comes to rest at once', () => {
    const s = string(1, 'chord');
    const m = motionOf(s);
    m.pluck(s, hit, [], 0);
    m.events([{ type: 'muted', string: s }], 100);
    expect(m.fx(1)!.muteAt).toBe(100);
    expect(m.vibration(1)!.amplitude(200)).toBeLessThan(0.01);
  });

  it('a stretched string hangs only a little', () => {
    expect(sagOf(100)).toBeLessThan(5);
    expect(sagOf(2000)).toBeLessThanOrEqual(12);
  });

  it('never more particles than the pool holds', () => {
    const p = new Particles();
    for (let i = 0; i < 50; i++) p.dust({ x: 0, y: 0 }, { x: 1, y: 0 }, 2000, 'harp', i);
    expect(p.count(60)).toBeLessThanOrEqual(MAX_PARTICLES);
    p.clear();
    expect(p.count(60)).toBe(0);
  });

  it('small flashes: under three a second in one area, others elsewhere still may', () => {
    const f = new FlashLimiter();
    const at: number[] = [];
    for (let t = 0; t < 5000; t += 100) if (f.allow({ x: 0, y: 0 }, t)) at.push(t);
    expect(at.length).toBeGreaterThan(5);
    for (const t of at) expect(at.filter((x) => x >= t && x < t + 1000).length).toBeLessThanOrEqual(FLASH.perSecond);
    expect(f.allow({ x: 0.5, y: 0 }, 4999)).toBe(true);
  });
});
