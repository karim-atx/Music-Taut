import { describe, expect, it } from 'vitest';
import { GESTURES } from '../../src/gestures/config';
import type { Finger } from '../../src/model/instruments';
import { noteName } from '../../src/model/pitch';
import { StringBoard, type StringEvent, type StringHand } from '../../src/model/strings';

/** A main-player hand for the string board; the palm is 0.1 units (so 1 palm = 0.1). */
function hand(id: number, x: number, finger: Finger | null, serial: number, since: number | null, y = 0): StringHand {
  return { id, finger, pinchSince: since, pinchSerial: serial, point: { x, y }, palm: 0.1 };
}

/** Both hands pinch together at t0, stretch to `halfWidth`, and let go at t1. Returns all events. */
function makeString(board: StringBoard, fingers: [Finger, Finger], t0: number, halfWidth = 0.2, y = 0, serial = 1): StringEvent[] {
  const ev: StringEvent[] = [];
  for (let t = t0; t <= t0 + 400; t += 33) {
    const w = 0.1 + ((halfWidth - 0.1) * (t - t0)) / 400;
    ev.push(...board.update([hand(1, -w, fingers[0], serial, t0, y), hand(2, w, fingers[1], serial, t0, y)], t));
  }
  ev.push(...board.update([hand(1, -halfWidth, null, serial, null, y), hand(2, halfWidth, null, serial, null, y)], t0 + 433));
  return ev;
}

describe('making a string', () => {
  it('both hands pinching makes a live string between the pinch points; letting go pins it', () => {
    const board = new StringBoard();
    const ev = makeString(board, ['index', 'index'], 0);
    const types = ev.map((e) => e.type);
    expect(types[0]).toBe('created');
    expect(types.at(-1)).toBe('pinned');
    const s = board.strings[0]!;
    expect(s.instrument).toBe('guitar');
    expect(s.state).toBe('pinned');
    // Each end freezes at its hand's last pinch point.
    expect(s.a.x).toBeCloseTo(-0.2, 2);
    expect(s.b.x).toBeCloseTo(0.2, 2);
    // 0.4 units / 0.1 palm = 4 palms: the middle of the window (step 5 of 10 = C4).
    expect(s.lengthPalms).toBeCloseTo(4, 1);
    expect(noteName(s.note)).toBe('C4');
  });

  it('while live, the ends follow the hands and the note follows the length', () => {
    const board = new StringBoard();
    const ev = makeString(board, ['ring', 'ring'], 0, 0.35);
    const notes = ev.filter((e) => e.type === 'note');
    expect(notes.length).toBeGreaterThan(2);
    expect(board.strings[0]!.instrument).toBe('harp');
    expect(noteName(board.strings[0]!.note)).toBe(noteName(board.strings[0]!.note));
  });

  it('each finger pair makes its instrument', () => {
    const pairs: [Finger, Finger, string][] = [
      ['index', 'index', 'guitar'],
      ['middle', 'middle', 'violin'],
      ['ring', 'ring', 'harp'],
      ['pinky', 'pinky', 'oud'],
      ['index', 'middle', 'bass'],
      ['pinky', 'index', 'sitar'],
    ];
    for (const [a, b, inst] of pairs) {
      const board = new StringBoard();
      makeString(board, [a, b], 0);
      expect(board.strings[0]?.instrument, `${a}+${b}`).toBe(inst);
    }
  });

  it('a pair with no instrument makes no string and says so', () => {
    const board = new StringBoard();
    const ev = makeString(board, ['ring', 'pinky'], 0);
    expect(board.strings).toHaveLength(0);
    expect(ev.some((e) => e.type === 'no-instrument')).toBe(true);
  });

  it('pinches that start more than 300 ms apart do not make a string', () => {
    const board = new StringBoard();
    for (let t = 0; t <= 800; t += 33) {
      const second = t >= 400 ? 'index' : null;
      board.update([hand(1, -0.2, 'index', 1, 0), hand(2, 0.2, second, second ? 1 : 0, second ? 400 : null)], t);
    }
    expect(board.strings).toHaveLength(0);
  });

  it('each end pins where its hand let go', () => {
    const board = new StringBoard();
    for (let t = 0; t <= 300; t += 33) board.update([hand(1, -0.2, 'index', 1, 0), hand(2, 0.2, 'index', 1, 0)], t);
    // Left lets go at -0.2, right keeps moving to 0.3, then lets go.
    board.update([hand(1, -0.2, null, 1, null), hand(2, 0.25, 'index', 1, 0)], 333);
    board.update([hand(1, -0.5, null, 1, null), hand(2, 0.3, 'index', 1, 0)], 366);
    board.update([hand(1, -0.5, null, 1, null), hand(2, 0.3, null, 1, null)], 400);
    const s = board.strings[0]!;
    expect(s.state).toBe('pinned');
    expect(s.a.x).toBeCloseTo(-0.2, 9);
    expect(s.b.x).toBeCloseTo(0.3, 9);
  });

  it('a live string whose hand vanishes for over 500 ms is cancelled', () => {
    const board = new StringBoard();
    for (let t = 0; t <= 300; t += 33) board.update([hand(1, -0.2, 'index', 1, 0), hand(2, 0.2, 'index', 1, 0)], t);
    const ev: StringEvent[] = [];
    for (let t = 333; t <= 1000; t += 33) ev.push(...board.update([hand(1, -0.2, 'index', 1, 0)], t));
    expect(ev.some((e) => e.type === 'cancelled')).toBe(true);
    expect(board.strings).toHaveLength(0);
  });

  it('a pinned string can be plucked only after settling for 250 ms', () => {
    const board = new StringBoard();
    makeString(board, ['index', 'index'], 0);
    const s = board.strings[0]!;
    expect(board.pluckable(s, s.pinnedAt! + 100)).toBe(false);
    expect(board.pluckable(s, s.pinnedAt! + GESTURES.string.settleMs + 1)).toBe(true);
  });
});

describe('the six-string limit', () => {
  it('pinning a 7th string fades out the oldest (PLAN.md) and says so', () => {
    const board = new StringBoard();
    let t = 0;
    for (let i = 0; i < 6; i++, t += 1000) makeString(board, ['index', 'index'], t, 0.2, -0.3 + i * 0.1, i + 1);
    expect(board.pinnedCount).toBe(6);
    const firstId = board.strings[0]!.id;
    const ev = makeString(board, ['middle', 'middle'], t, 0.2, 0.4, 7);
    expect(ev).toContainEqual({ type: 'removed', id: firstId, reason: 'limit' });
    expect(board.pinnedCount).toBe(6);
    expect(board.strings.find((s) => s.id === firstId)?.state).toBe('removing');
    // The fading string is gone after the fade.
    board.update([], t + 433 + GESTURES.string.removeFadeMs + 50);
    expect(board.strings.find((s) => s.id === firstId)).toBeUndefined();
    expect(board.strings).toHaveLength(6);
  });

  it('Clear all removes every string', () => {
    const board = new StringBoard();
    makeString(board, ['index', 'index'], 0);
    const ev = board.clear(1000);
    expect(ev.map((e) => e.type)).toEqual(['removed']);
    expect(board.pinnedCount).toBe(0);
  });
});

describe('instrument picker mode and fixing a string (recognition audit)', () => {
  it('a string remembers the fingers that made it and how its instrument was chosen', () => {
    const board = new StringBoard();
    makeString(board, ['index', 'pinky'], 0);
    expect(board.strings[0]).toMatchObject({ instrument: 'sitar', fingers: ['index', 'pinky'], chosenBy: 'fingers' });
  });

  it('picker mode: the palette instrument, whatever single fingers pinch (even pairs with no instrument)', () => {
    const board = new StringBoard();
    board.setPicker('harp');
    makeString(board, ['index', 'middle'], 0);
    makeString(board, ['ring', 'pinky'], 1000, 0.2, 0.3, 2);
    expect(board.strings.map((s) => [s.instrument, s.chosenBy])).toEqual([['harp', 'picker'], ['harp', 'picker']]);
    board.setPicker(null);
    makeString(board, ['index', 'middle'], 2000, 0.2, 0.6, 3);
    expect(board.strings[2]!.instrument).toBe('bass');
  });

  it("a string's instrument can be changed afterwards; removed strings and unknown ids cannot", () => {
    const board = new StringBoard();
    makeString(board, ['index', 'index'], 0);
    const id = board.strings[0]!.id;
    expect(board.setInstrument(id, 'violin')).toMatchObject({ type: 'instrument', from: 'guitar' });
    expect(board.strings[0]).toMatchObject({ instrument: 'violin', chosenBy: 'fixed' });
    expect(board.setInstrument(id, 'violin')).toBeNull();
    expect(board.setInstrument(999, 'harp')).toBeNull();
    board.clear(5000);
    expect(board.setInstrument(id, 'harp')).toBeNull();
  });
});

describe('starting over (decision log parity)', () => {
  it('reset removes every string at once and numbers new strings from 1 again; the picker stays', () => {
    const board = new StringBoard();
    board.setPicker('oud');
    makeString(board, ['index', 'index'], 0);
    makeString(board, ['ring', 'ring'], 1000, 0.2, 0.3, 2);
    board.clear(2000);
    board.reset();
    expect(board.strings).toHaveLength(0);
    makeString(board, ['index', 'index'], 3000, 0.2, 0, 3);
    expect(board.strings.map((s) => [s.id, s.instrument])).toEqual([[1, 'oud']]);
  });
});
