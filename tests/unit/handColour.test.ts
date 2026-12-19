import { describe, expect, it } from 'vitest';
import { COLOUR_FADE_MS, HandColour, HandColours, colourTargets } from '../../src/model/handColour';
import { keyColour, mixToCss, type CanvasTheme } from '../../src/render/theme';

describe('skeleton colour targets', () => {
  const open = (id: number, main = true) => ({ id, finger: null, main });

  it('no pinch: default colour, no tag', () => {
    const t = colourTargets([open(1), open(2)], null);
    expect(t.get(1)).toEqual({ key: 'default', tag: null });
    expect(t.get(2)).toEqual({ key: 'default', tag: null });
  });

  it('one hand pinching previews its same-finger instrument, with a name tag', () => {
    for (const [finger, key, tag] of [
      ['index', 'guitar', 'Guitar'],
      ['middle', 'violin', 'Violin'],
      ['ring', 'harp', 'Harp'],
      ['pinky', 'oud', 'Oud'],
    ] as const) {
      const t = colourTargets([{ id: 1, finger, main: true }, open(2)], null);
      expect(t.get(1)).toEqual({ key, tag });
      expect(t.get(2)).toEqual({ key: 'default', tag: null });
    }
  });

  it('both pinching: both hands show the pair instrument', () => {
    const t = colourTargets([{ id: 1, finger: 'index', main: true }, { id: 2, finger: 'middle', main: true }], null);
    expect(t.get(1)!.key).toBe('bass');
    expect(t.get(2)!.key).toBe('bass');
    const s = colourTargets([{ id: 1, finger: 'pinky', main: true }, { id: 2, finger: 'index', main: true }], null);
    expect(s.get(1)!.key).toBe('sitar');
  });

  it('a pair with no instrument stays default and tags "No instrument"', () => {
    const t = colourTargets([{ id: 1, finger: 'ring', main: true }, { id: 2, finger: 'pinky', main: true }], null);
    expect(t.get(1)).toEqual({ key: 'default', tag: 'No instrument' });
  });

  it('while a string is live, the hands holding it keep its colour even if a finger reading wobbles', () => {
    const t = colourTargets([{ id: 1, finger: 'middle', main: true }, { id: 2, finger: null, main: true }], { instrument: 'guitar', handIds: [1, 2] });
    expect(t.get(1)!.key).toBe('guitar');
    expect(t.get(2)!.key).toBe('guitar');
  });

  it("other people's hands are grey", () => {
    const t = colourTargets([{ id: 1, finger: 'index', main: false }, open(2)], null);
    expect(t.get(1)).toEqual({ key: 'grey', tag: null });
  });
});

describe('colour fades', () => {
  it('fades over about 150 ms and then holds', () => {
    const c = new HandColour('default', 0);
    c.set('guitar', 1000);
    expect(c.mix(1000).default).toBeCloseTo(1, 6);
    const mid = c.mix(1000 + COLOUR_FADE_MS / 2);
    expect(mid.guitar!).toBeGreaterThan(0.3);
    expect(mid.guitar!).toBeLessThan(0.7);
    expect(c.mix(1000 + COLOUR_FADE_MS).guitar).toBeCloseTo(1, 6);
    expect(c.mix(5000).guitar).toBeCloseTo(1, 6);
  });

  it('setting the same target again does not restart the fade (no flicker)', () => {
    const c = new HandColour('default', 0);
    c.set('violin', 0);
    for (let t = 0; t <= 150; t += 16) c.set('violin', t);
    expect(c.mix(150).violin).toBeCloseTo(1, 6);
  });

  it('changing target mid-fade starts from the current mix, with no jump', () => {
    const c = new HandColour('default', 0);
    c.set('guitar', 0);
    const before = c.mix(75);
    c.set('default', 75);
    const after = c.mix(75);
    expect(after.guitar).toBeCloseTo(before.guitar!, 6);
    expect(after.default).toBeCloseTo(before.default!, 6);
    expect(c.mix(75 + COLOUR_FADE_MS).default).toBeCloseTo(1, 6);
  });

  it('a new hand of another person starts grey (no flash of colour)', () => {
    const cs = new HandColours();
    cs.update(new Map([[3, { key: 'grey' as const, tag: null }]]), 0);
    expect(cs.mix(3, 0)).toEqual({ grey: 1 });
  });

  it('mixes to the plan colours', () => {
    const theme = {
      mode: 'dark',
      ink: '#FFF4E2',
      muted: '#8A86A8',
      instrument: { guitar: '#FFC24B', violin: '#FF4F7B', harp: '#5CE1FF', oud: '#A98BFF', bass: '#3DF0A0', sitar: '#FF7A3D' },
    } as unknown as CanvasTheme;
    expect(keyColour('guitar', theme)).toBe('#FFC24B');
    expect(mixToCss({ guitar: 1 }, theme)).toBe('rgb(255 194 75)');
    expect(mixToCss({ default: 1 }, theme)).toBe('rgb(255 244 226)');
  });
});

describe('picker mode preview (Round 3, QA-2 F6)', () => {
  it('a pinching hand previews the picked instrument, whatever the finger; a pair too', () => {
    const one = colourTargets([{ id: 1, finger: 'ring', main: true }, { id: 2, finger: null, main: true }], null, 'violin');
    expect(one.get(1)).toEqual({ key: 'violin', tag: 'Violin' });
    expect(one.get(2)).toEqual({ key: 'default', tag: null });
    const pair = colourTargets([{ id: 1, finger: 'ring', main: true }, { id: 2, finger: 'pinky', main: true }], null, 'violin');
    expect(pair.get(1)).toEqual({ key: 'violin', tag: 'Violin' });
    expect(pair.get(2)).toEqual({ key: 'violin', tag: 'Violin' });
  });

  it('finger-pair mode (no pick) keeps the finger instruments', () => {
    const one = colourTargets([{ id: 1, finger: 'ring', main: true }], null, null);
    expect(one.get(1)).toEqual({ key: 'harp', tag: 'Harp' });
  });
});
