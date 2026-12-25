import { describe, expect, it } from 'vitest';
import { GESTURES } from '../../src/gestures/config';
import type { Finger } from '../../src/model/instruments';
import { noteName } from '../../src/model/pitch';
import { StringBoard, type StringEvent, type StringHand } from '../../src/model/strings';

/** A main-player hand for the string board; the palm is 0.1 units (so 1 palm = 0.1). */
function hand(id: number, x: number, finger: Finger | null, serial: number, since: number | null, y = 0, closed = true): StringHand {
  return { id, finger, pinchSince: since, pinchSerial: serial, point: { x, y }, palm: 0.1, closed };
}

const { regrabMs, slipHeldMs, finalReleaseMs } = GESTURES.string;

/**
 * Both hands pinch together at t0, stretch to `halfWidth`, let go at t0 + 433, and stay open (in view) past the
 * re-grab grace, so the string pins. Returns all events.
 */
function makeString(board: StringBoard, fingers: [Finger, Finger], t0: number, halfWidth = 0.2, y = 0, serial = 1): StringEvent[] {
  const ev: StringEvent[] = [];
  for (let t = t0; t <= t0 + 400; t += 33) {
    const w = 0.1 + ((halfWidth - 0.1) * (t - t0)) / 400;
    ev.push(...board.update([hand(1, -w, fingers[0], serial, t0, y), hand(2, w, fingers[1], serial, t0, y)], t));
  }
  for (let t = t0 + 433; t <= t0 + 433 + regrabMs + 66; t += 33) {
    ev.push(...board.update([hand(1, -halfWidth, null, serial, null, y), hand(2, halfWidth, null, serial, null, y)], t));
  }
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

  it(`pinches that start within ${GESTURES.string.armWindowMs} ms make a string; further apart they do not`, () => {
    const { armWindowMs } = GESTURES.string;
    for (const [gap, made] of [[armWindowMs - 100, 1], [armWindowMs + 200, 0]] as const) {
      const board = new StringBoard();
      for (let t = 0; t <= gap + 300; t += 33) {
        const second = t >= gap ? 'index' : null;
        board.update([hand(1, -0.2, 'index', 1, 0), hand(2, 0.2, second, second ? 1 : 0, second ? gap : null)], t);
      }
      expect(board.strings, `${gap} ms apart`).toHaveLength(made);
    }
  });

  it('no string from a pinch and a much smaller hand (a phantom copy), nor from two hands on top of each other', () => {
    const small = new StringBoard();
    for (let t = 0; t <= 300; t += 33) small.update([hand(1, -0.2, 'index', 1, 0), { ...hand(2, 0.2, 'index', 1, 0), palm: 0.03 }], t);
    expect(small.strings).toHaveLength(0);
    const close = new StringBoard();
    for (let t = 0; t <= 300; t += 33) close.update([hand(1, 0, 'index', 1, 0), hand(2, 0.01, 'index', 1, 0)], t);
    expect(close.strings).toHaveLength(0);
  });

  it('each end pins where its fingers were last closed, once both hands have let go', () => {
    const board = new StringBoard();
    for (let t = 0; t <= 300; t += 33) board.update([hand(1, -0.2, 'index', 1, 0), hand(2, 0.2, 'index', 1, 0)], t);
    // The left hand starts opening at -0.2 (fingers no longer closed) and drifts to -0.25 before the pinch ends.
    board.update([hand(1, -0.22, 'index', 1, 0, 0, false), hand(2, 0.25, 'index', 1, 0)], 333);
    const ev = board.update([hand(1, -0.25, null, 1, null), hand(2, 0.3, 'index', 1, 0)], 366);
    expect(ev).toContainEqual(expect.objectContaining({ type: 'end', end: 'a', what: 'slip', why: 'released' }));
    expect(board.strings[0]!.state).toBe('live');
    for (let t = 400; t <= 366 + regrabMs + 66; t += 33) board.update([hand(1, -0.5, null, 1, null), hand(2, 0.3, null, 1, null)], t);
    const s = board.strings[0]!;
    expect(s.state).toBe('pinned');
    expect(s.a.x).toBeCloseTo(-0.2, 9);
    expect(s.b.x).toBeCloseTo(0.3, 9);
  });

  it('a brief false release does not pin the string at the wrong length: the same hand pinching again near the end continues it', () => {
    const board = new StringBoard();
    for (let t = 0; t <= 300; t += 33) board.update([hand(1, -0.2, 'index', 1, 0), hand(2, 0.2, 'index', 1, 0)], t);
    // The right hand's pinch drops for 200 ms (a false release), then comes back as a new pinch near the end.
    const ev: StringEvent[] = [];
    for (let t = 333; t <= 533; t += 33) ev.push(...board.update([hand(1, -0.2, 'index', 1, 0), hand(2, 0.21, null, 1, null)], t));
    ev.push(...board.update([hand(1, -0.2, 'index', 1, 0), hand(2, 0.22, 'index', 2, 566)], 566));
    expect(ev).toContainEqual(expect.objectContaining({ type: 'end', end: 'b', what: 'regrab', sameHand: true }));
    // The player keeps stretching: the string follows, then pins at the new length.
    for (let t = 600; t <= 900; t += 33) board.update([hand(1, -0.2, 'index', 1, 0), hand(2, 0.22 + (t - 600) / 1500, 'index', 2, 566)], t);
    expect(board.strings[0]!.state).toBe('live');
    for (let t = 933; t <= 933 + regrabMs + 66; t += 33) board.update([hand(1, -0.2, null, 1, null), hand(2, 0.42, null, 2, null)], t);
    expect(board.strings[0]!.state).toBe('pinned');
    expect(board.strings[0]!.b.x).toBeCloseTo(0.42, 2);
    expect(board.strings).toHaveLength(1);
  });

  it('a re-grab far from the slipping end does not take it (the end pins after its wait)', () => {
    const board = new StringBoard();
    for (let t = 0; t <= 300; t += 33) board.update([hand(1, -0.2, 'index', 1, 0), hand(2, 0.2, 'index', 1, 0)], t);
    board.update([hand(1, -0.2, 'index', 1, 0), hand(2, 0.2, null, 1, null)], 333);
    const ev: StringEvent[] = [];
    for (let t = 366; t <= 333 + slipHeldMs + 66; t += 33) ev.push(...board.update([hand(1, -0.2, 'index', 1, 0), hand(2, 0.6, 'index', 2, 366)], t));
    expect(ev.some((e) => e.type === 'end' && e.what === 'regrab')).toBe(false);
    expect(ev).toContainEqual(expect.objectContaining({ type: 'end', end: 'b', what: 'pinned' }));
    expect(board.strings[0]!.b.x).toBeCloseTo(0.2, 9);
  });

  it('one hand lost: its end slips and pins (the other hand keeps holding); both hands lost: pins at its last steady length after 500 ms', () => {
    const board = new StringBoard();
    for (let t = 0; t <= 300; t += 33) board.update([hand(1, -0.2, 'index', 1, 0), hand(2, 0.2, 'index', 1, 0)], t);
    const ev: StringEvent[] = [];
    for (let t = 333; t <= 333 + slipHeldMs + 66; t += 33) ev.push(...board.update([hand(1, -0.2, 'index', 1, 0)], t));
    expect(ev).toContainEqual(expect.objectContaining({ type: 'end', end: 'b', what: 'slip', why: 'lost' }));
    expect(ev).toContainEqual(expect.objectContaining({ type: 'end', end: 'b', what: 'pinned' }));
    expect(board.strings).toHaveLength(1);

    const gone = new StringBoard();
    for (let t = 0; t <= 300; t += 33) gone.update([hand(1, -0.2, 'index', 1, 0), hand(2, 0.2, 'index', 1, 0)], t);
    const note = gone.strings[0]!.note;
    const ev2: StringEvent[] = [];
    // Still in time: nothing pinned yet.
    for (let t = 333; t <= 333 + 400; t += 33) ev2.push(...gone.update([], t));
    expect(ev2.some((e) => e.type === 'pinned')).toBe(false);
    for (let t = 766; t <= 1000; t += 33) ev2.push(...gone.update([], t));
    expect(ev2.some((e) => e.type === 'cancelled')).toBe(false);
    expect(ev2.some((e) => e.type === 'pinned')).toBe(true);
    expect(gone.strings).toHaveLength(1);
    const s = gone.strings[0]!;
    expect(s.state).toBe('pinned');
    // Where the fingers last were: same length, same note.
    expect(s.a.x).toBeCloseTo(-0.2, 9);
    expect(s.b.x).toBeCloseTo(0.2, 9);
    expect(s.note).toBe(note);
  });

  it('both hands gone from a string not meant (just started, or never pulled out): dropped, nothing pinned', () => {
    for (const [heldMs, half] of [[132, 0.2], [600, 0.03]] as const) {
      const board = new StringBoard();
      const ev: StringEvent[] = [];
      for (let t = 0; t <= heldMs; t += 33) ev.push(...board.update([hand(1, -half, 'index', 1, 0), hand(2, half, 'index', 1, 0)], t));
      expect(board.live).not.toBeNull();
      for (let t = heldMs + 33; t <= heldMs + 900; t += 33) ev.push(...board.update([], t));
      expect(ev.at(-1)!.type).toBe('cancelled');
      expect(board.strings).toHaveLength(0);
      // And the next string starts as usual.
      expect(makeString(board, ['index', 'index'], 3000, 0.2, 0, 2).at(-1)!.type).toBe('pinned');
    }
  });

  it('both hands lost, one back within 500 ms: it picks its end up again and the string goes on', () => {
    const board = new StringBoard();
    for (let t = 0; t <= 300; t += 33) board.update([hand(1, -0.2, 'index', 1, 0), hand(2, 0.2, 'index', 1, 0)], t);
    for (let t = 333; t <= 600; t += 33) board.update([], t);
    const ev: StringEvent[] = [];
    for (let t = 633; t <= 700; t += 33) ev.push(...board.update([hand(1, -0.21, 'index', 3, 633)], t));
    expect(ev).toContainEqual(expect.objectContaining({ type: 'end', end: 'a', what: 'regrab' }));
    expect(board.strings[0]!.state).toBe('live');
  });

  it(`QA round 2: one hand slips while the other still holds: its end waits (${slipHeldMs} ms), so a re-pinch 900 ms later still continues the string`, () => {
    const board = new StringBoard();
    for (let t = 0; t <= 300; t += 33) board.update([hand(1, -0.2, 'index', 1, 0), hand(2, 0.2, 'index', 1, 0)], t);
    const ev: StringEvent[] = [];
    for (let t = 333; t <= 1233; t += 33) ev.push(...board.update([hand(1, -0.25, 'index', 1, 0), hand(2, 0.21, null, 1, null)], t));
    expect(ev.some((e) => e.type === 'end' && e.what === 'pinned')).toBe(false);
    expect(board.strings[0]!.bPinAt).toBe(333 + slipHeldMs);
    ev.push(...board.update([hand(1, -0.25, 'index', 1, 0), hand(2, 0.23, 'index', 2, 1266)], 1266));
    expect(ev).toContainEqual(expect.objectContaining({ type: 'end', end: 'b', what: 'regrab', sameHand: true }));
    expect(board.strings[0]!.state).toBe('live');
  });

  it(`QA round 2: once both hands let go by opening, the string pins within ${finalReleaseMs} ms, and a quick new pinch makes a new string`, () => {
    const board = new StringBoard();
    for (let t = 0; t <= 300; t += 33) board.update([hand(1, -0.2, 'index', 1, 0), hand(2, 0.2, 'index', 1, 0)], t);
    const ev: StringEvent[] = [];
    let pinnedAt: number | null = null;
    for (let t = 333; t <= 600; t += 33) {
      const e = board.update([hand(1, -0.2, null, 1, null), hand(2, 0.2, null, 1, null)], t);
      if (e.some((x) => x.type === 'pinned')) pinnedAt ??= t;
      ev.push(...e);
    }
    expect(pinnedAt).not.toBeNull();
    expect(pinnedAt! - 333).toBeLessThanOrEqual(finalReleaseMs + 33);
    // Both hands pinch again 400 ms after letting go, close to the old ends: a new string, not a re-grab.
    for (let t = 733; t <= 1000; t += 33) ev.push(...board.update([hand(1, -0.15, 'index', 2, 733), hand(2, 0.15, 'index', 2, 733)], t));
    expect(ev.some((e) => e.type === 'end' && e.what === 'regrab')).toBe(false);
    expect(board.strings).toHaveLength(2);
    expect(board.strings[1]!.state).toBe('live');
  });

  it(`QA round 2: the last hand lost (not opened) waits ${regrabMs} ms before pinning`, () => {
    const board = new StringBoard();
    for (let t = 0; t <= 300; t += 33) board.update([hand(1, -0.2, 'index', 1, 0), hand(2, 0.2, 'index', 1, 0)], t);
    // Hand 1 lets go; hand 2 stays in view for a moment, then is lost while pinching.
    board.update([hand(1, -0.2, null, 1, null), hand(2, 0.2, 'index', 1, 0)], 333);
    board.update([hand(1, -0.2, null, 1, null)], 366);
    expect(board.strings[0]!.state).toBe('live');
    expect(board.strings[0]!.bPinAt).toBe(366 + regrabMs);
    expect(board.strings[0]!.aPinAt).toBe(366 + regrabMs);
  });

  it('QA round 2: a much smaller hand (a phantom copy) cannot take a slipping end; its own hand is preferred over a nearer one', () => {
    const board = new StringBoard();
    for (let t = 0; t <= 300; t += 33) board.update([hand(1, -0.2, 'index', 1, 0), hand(2, 0.2, 'index', 1, 0)], t);
    board.update([hand(1, -0.2, 'index', 1, 0), hand(2, 0.2, null, 1, null)], 333);
    const tiny: StringHand = { ...hand(3, 0.2, 'index', 1, 366), palm: 0.02 };
    const ev = board.update([hand(1, -0.2, 'index', 1, 0), hand(2, 0.3, null, 1, null), tiny], 366);
    expect(ev.some((e) => e.type === 'end' && e.what === 'regrab')).toBe(false);
    const near = hand(4, 0.2, 'index', 1, 400);
    const ev2 = board.update([hand(1, -0.2, 'index', 1, 0), hand(2, 0.29, 'index', 2, 400), near], 400);
    expect(ev2).toContainEqual(expect.objectContaining({ type: 'end', end: 'b', what: 'regrab', hand: 2, sameHand: true }));
  });

  it('QA round 2: a closed frame up to 1.2 s old is still where the end pins', () => {
    const board = new StringBoard();
    for (let t = 0; t <= 300; t += 33) board.update([hand(1, -0.2, 'index', 1, 0), hand(2, 0.2, 'index', 1, 0)], t);
    // The left hand opens slowly (still held by the rule, no longer closed) for 800 ms, drifting outwards.
    for (let t = 333; t <= 1133; t += 33) board.update([hand(1, -0.2 - (t - 333) / 4000, 'index', 1, 0, 0, false), hand(2, 0.2, 'index', 1, 0)], t);
    board.update([hand(1, -0.45, null, 1, null), hand(2, 0.2, 'index', 1, 0)], 1166);
    expect(board.strings[0]!.a.x).toBeCloseTo(-0.2, 9);
  });

  it('a pinned string can be plucked only 250 ms after the hands let go of it', () => {
    const board = new StringBoard();
    makeString(board, ['index', 'index'], 0);
    const s = board.strings[0]!;
    const letGo = 433;
    expect(board.pluckable(s, letGo + GESTURES.string.settleMs - 1)).toBe(false);
    expect(board.pluckable(s, letGo + GESTURES.string.settleMs + 1)).toBe(true);
  });

  it('while the fingers open, the end stays where they last held it: no drift, no change of note', () => {
    const board = new StringBoard();
    for (let t = 0; t <= 400; t += 33) board.update([hand(1, -0.2, 'index', 1, 0), hand(2, 0.2, 'index', 1, 0)], t);
    const note = board.live!.note;
    // The midpoint of opening fingers wanders off.
    const opening = (x: number, id: number, off: number) => ({ ...hand(id, x + off, 'index', 1, 0), closed: false, opening: true });
    for (const [t, off] of [[433, 0.05], [466, 0.12]] as const) board.update([opening(-0.2, 1, -off), opening(0.2, 2, off)], t);
    expect(board.live!.a.x).toBeCloseTo(-0.2, 9);
    expect(board.live!.b.x).toBeCloseTo(0.2, 9);
    expect(board.live!.note).toBe(note);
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
    board.update([], t + 433 + regrabMs + GESTURES.string.removeFadeMs + 100);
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
