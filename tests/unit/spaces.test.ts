/** Room, hall and echo (audio/spaces.ts, mixer.ts). */
import { describe, expect, it } from 'vitest';
import { Mixer } from '../../src/audio/mixer';
import { SPACE, type SpaceId } from '../../src/audio/spaces';
import { VOICING } from '../../src/audio/voicing';

const SR = 24000;
function render(space: SpaceId, seconds = 7, plucks = 1): Float32Array {
  const m = new Mixer(SR);
  m.space = space;
  for (let i = 0; i < plucks; i++) m.pluck({ freq: 700 + 40 * i, strength: 1, position: 0.3, direction: 1, pan: 0, voicing: VOICING.violin });
  const l = new Float32Array(seconds * SR);
  const r = new Float32Array(l.length);
  for (let i = 0; i < l.length; i += 128) m.render(l.subarray(i, i + 128), r.subarray(i, i + 128));
  return l.map((v, i) => v + r[i]!);
}
const level = (x: Float32Array, a: number, b: number) => Math.sqrt(x.subarray(Math.round(a * SR), Math.round(b * SR)).reduce((s, v) => s + v * v, 0) / ((b - a) * SR));

describe('spaces', () => {
  const room = render('room');
  it('the hall hangs in the air for a second or two, then is gone', () => {
    const hall = render('hall');
    expect(level(hall, 1.2, 1.6)).toBeGreaterThan(4 * level(room, 1.2, 1.6));
    expect(level(hall, 0, 0.1) / level(room, 0, 0.1)).toBeLessThan(1.4);
    expect(level(hall, 6, 6.9)).toBeLessThan(1e-3 * level(hall, 0, 0.1));
  });
  it('the echo comes back at its time, softer each time', () => {
    const echo = render('echo');
    const added = echo.map((v, i) => v - room[i]!);
    const t = SPACE.echo.seconds;
    const back = [1, 2, 3].map((k) => level(added, k * t, k * t + 0.1));
    expect(level(added, 0, t - 0.01)).toBeLessThan(0.05 * back[0]!);
    expect(back[0]! / level(room, 0, 0.1)).toBeGreaterThan(0.15);
    expect(back[0]! / level(room, 0, 0.1)).toBeLessThan(0.7);
    expect(back[1]!).toBeLessThan(0.75 * back[0]!);
    expect(back[2]!).toBeLessThan(0.75 * back[1]!);
  });
  it('32 hard notes at once stay under the limit in every space', () => {
    for (const s of ['hall', 'echo'] as const) expect(Math.max(...render(s, 2, 32).map(Math.abs))).toBeLessThanOrEqual(2 * 10 ** (-1 / 20) + 1e-6);
  });
});
