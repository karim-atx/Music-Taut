/** Undo (model/strings.ts): takes back the last change to the pinned strings, whatever it was. */
import { describe, expect, it } from 'vitest';
import { StringBoard, UNDO_STEPS, type StringHand } from '../../src/model/strings';
import { PlayPipeline } from '../../src/gestures/pipeline';
import { twoPeopleScenario } from '../helpers/synthetic';

let serial = 0;
/** Makes and pins one string at height y; returns the time after. */
function make(b: StringBoard, y: number, t: number): number {
  serial++;
  const hand = (id: number, x: number, finger: 'index' | null): StringHand => ({ id, finger, pinchSince: t, pinchSerial: serial, point: { x, y }, palm: 0.15 });
  b.update([hand(1, -0.3, 'index'), hand(2, 0.3, 'index')], t);
  b.update([hand(1, -0.3, null), hand(2, 0.3, null)], t + 100);
  b.update([hand(1, -0.3, null), hand(2, 0.3, null)], t + 400);
  return t + 1000;
}
const pinned = (b: StringBoard) => b.strings.filter((s) => s.state === 'pinned');
const view = (b: StringBoard) => pinned(b).map((s) => ({ id: s.id, a: s.a, b: s.b, note: s.note, instrument: s.instrument, style: s.style })).sort((x, y) => x.id - y.id);

describe('undo', () => {
  it('takes back each kind of change, one step at a time, down to nothing', () => {
    const b = new StringBoard();
    b.setPicker('guitar');
    let t = 1000;
    const states: unknown[] = [];
    const step = (f: () => void) => {
      states.push(view(b));
      f();
      t += 1000;
    };
    expect(b.canUndo).toBe(false);
    step(() => void make(b, 0, t));
    step(() => void make(b, 0.2, t));
    step(() => void b.setInstrument(1, 'harp'));
    step(() => void b.setStringStyle(2, 'drone'));
    step(() => {
      b.grab('touch', 1, 'whole', { x: 0, y: 0 });
      b.drag('touch', { x: 0.05, y: 0.05 });
      b.drag('touch', { x: 0.1, y: 0.1 });
      b.drop('touch', t);
    });
    step(() => {
      b.grab('touch', 2, 'b', { x: 0, y: 0 });
      b.drag('touch', { x: 0.3, y: 0 });
      b.drop('touch', t);
    });
    step(() => void b.remove(1, t));
    step(() => {
      // Dragged off the edge: one step back puts it where it was before the drag.
      b.grab('touch', 2, 'whole', { x: 0, y: 0 });
      b.drag('touch', { x: 3, y: 0 });
      b.drop('touch', t, true);
    });
    expect(pinned(b)).toHaveLength(0);
    step(() => void make(b, 0.3, t));
    step(() => void b.clear(t));
    const kinds: string[] = [];
    while (b.canUndo) {
      const e = b.undo((t += 1000));
      const last = e.at(-1)!;
      kinds.push(last.type === 'undone' ? last.what : '?');
      expect(view(b)).toEqual(states.pop());
    }
    expect(kinds).toEqual(['clear', 'make', 'delete', 'delete', 'retune', 'move', 'style', 'instrument', 'make', 'make']);
    expect(b.undo(t)).toEqual([]);
  });

  it('brings back the oldest string that the limit removed', () => {
    const b = new StringBoard();
    b.setPicker('guitar');
    let t = 0;
    for (let i = 0; i < 6; i++) t = make(b, i * 0.05, t);
    const six = view(b);
    t = make(b, 0.4, t);
    expect(pinned(b).map((s) => s.id)).toEqual([2, 3, 4, 5, 6, 7]);
    // Long after it faded away.
    b.update([], t + 5000);
    expect(b.undo(t + 5000)).toEqual([{ type: 'removed', id: 7, reason: 'undo' }, { type: 'undone', what: 'make', changed: [1] }]);
    expect(view(b)).toEqual(six);
    // It is still the oldest: the next string pushes it out again.
    make(b, 0.4, t + 6000);
    expect(pinned(b).map((s) => s.id).sort()).toEqual([2, 3, 4, 5, 6, 8]);
  });

  it('a string still fading comes back whole; one in the middle of a move goes back', () => {
    const b = new StringBoard();
    b.setPicker('guitar');
    const t = make(b, 0, 0);
    const before = view(b);
    b.remove(1, t);
    b.undo(t + 100);
    expect(pinned(b)[0]).toMatchObject({ id: 1, removedAt: null });
    b.grab('touch', 1, 'whole', { x: 0, y: 0 });
    b.drag('touch', { x: 0.2, y: 0 });
    expect(b.undo(t + 200)).toEqual([{ type: 'undone', what: 'move', changed: [1] }]);
    expect(view(b)).toEqual(before);
    expect(b.drop('touch', t + 300)).toEqual([]);
    // Taking hold without moving is not a change.
    b.grab('touch', 1, 'whole', { x: 0, y: 0 });
    b.drop('touch', t + 400);
    b.undo(t + 500);
    expect(pinned(b)).toHaveLength(0);
  });

  it(`keeps the last ${UNDO_STEPS} changes`, () => {
    expect(UNDO_STEPS).toBeGreaterThanOrEqual(20);
    const b = new StringBoard();
    b.setPicker('guitar');
    make(b, 0, 0);
    for (let i = 0; i < UNDO_STEPS + 10; i++) b.setInstrument(1, i % 2 ? 'guitar' : 'harp');
    let n = 0;
    while (b.canUndo) {
      b.undo(5000);
      n++;
    }
    expect(n).toBe(UNDO_STEPS);
    expect(pinned(b)).toHaveLength(1);
  });

  it('a player switch forgets it all: the next player cannot bring back the last one\'s strings', () => {
    const size = { width: 640, height: 480 };
    const p = new PlayPipeline(() => size);
    for (const f of twoPeopleScenario(3000)) p.frame({ t: f.t, hands: f.hands, poses: f.poses ?? null, size, mirrored: true, screen: null });
    expect(p.engine.board.canUndo).toBe(true);
    const other = p.engine.persons.find((x) => x.id !== p.engine.player.id)!;
    p.act({ type: 'switch', personId: other.id }, 3010);
    p.act({ type: 'confirm', accept: true }, 3020);
    expect(p.engine.board.canUndo).toBe(false);
    expect(p.act({ type: 'undo' }, 3030).strings).toEqual([]);
  });
});

it('undo of a move, with a string made while it was held, removes only the move', () => {
  const b = new StringBoard();
  b.add({ x: -0.3, y: 0 }, { x: 0.3, y: 0 }, 0.14, 'guitar', 0);
  b.grab('touch', 1, 'whole', { x: 0, y: 0 });
  b.drag('touch', { x: 0, y: 0.1 });
  b.add({ x: -0.3, y: 0.3 }, { x: 0.3, y: 0.3 }, 0.14, 'guitar', 500); // the hands pin one meanwhile
  b.drag('touch', { x: 0, y: 0.2 });
  b.drop('touch', 1000);
  b.undo(2000);
  expect(b.strings.find((s) => s.id === 2)!.state).toBe('pinned');
  expect(b.strings[0]!.a.y).toBe(0);
  b.undo(2100);
  expect(b.strings.map((s) => [s.id, s.state, s.a.y])).toEqual([[1, 'pinned', 0], [2, 'removing', 0.3]]);
});

it('undo of a move, with a string made while it was held, removes only the move', () => {
  const b = new StringBoard();
  b.add({ x: -0.3, y: 0 }, { x: 0.3, y: 0 }, 0.14, 'guitar', 0);
  b.grab('touch', 1, 'whole', { x: 0, y: 0 });
  b.drag('touch', { x: 0, y: 0.1 });
  b.add({ x: -0.3, y: 0.3 }, { x: 0.3, y: 0.3 }, 0.14, 'guitar', 500); // the hands pin one meanwhile
  b.drag('touch', { x: 0, y: 0.2 });
  b.drop('touch', 1000);
  b.undo(2000);
  expect(b.strings.find((s) => s.id === 2)!.state).toBe('pinned');
  expect(b.strings[0]!.a.y).toBe(0);
  b.undo(2100);
  expect(b.strings.map((s) => [s.id, s.state, s.a.y])).toEqual([[1, 'pinned', 0], [2, 'removing', 0.3]]);
});
