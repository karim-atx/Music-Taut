/** Playing by touch or mouse: drawing strings, swiping across them (gestures/touch.ts, touchPlay.ts), and the board's part. */
import { describe, expect, it } from 'vitest';
import { PlayPipeline } from '../../src/gestures/pipeline';
import { TOUCH, TouchGestures, type TouchPoint, type TouchString } from '../../src/gestures/touch';
import { TOUCH_PLAY, TouchPlay } from '../../src/gestures/touchPlay';
import { noteWindow } from '../../src/model/pitch';
import { recording, stringScenario } from '../helpers/synthetic';

const AREA = { x0: 0, y0: 0, x1: 390, y1: 520 };
const S: TouchString[] = [{ id: 1, a: { x: 50, y: 300 }, b: { x: 350, y: 300 } }];
const make = () => new TouchGestures(() => AREA);
const p = (id: number, x: number, y: number, t = 0, mouse = false): TouchPoint => ({ id, x, y, t, mouse });

describe('drawing a string', () => {
  it('two fingers: it reaches between them and is made when either lifts; the other then does nothing', () => {
    const g = make();
    expect(g.down(p(1, 100, 100), S)).toEqual([]);
    expect(g.down(p(2, 200, 100), S)).toEqual([{ type: 'draw', a: { x: 100, y: 100 }, b: { x: 200, y: 100 } }]);
    expect(g.move(p(2, 300, 120))).toEqual([{ type: 'draw', a: { x: 100, y: 100 }, b: { x: 300, y: 120 } }]);
    // Fingers may run off the picture; the string doesn't.
    expect(g.move(p(1, -20, 100))).toEqual([{ type: 'draw', a: { x: TOUCH.edge, y: 100 }, b: { x: 300, y: 120 } }]);
    expect(g.up(p(1, 60, 100))).toEqual([expect.objectContaining({ type: 'draw-end', ok: true })]);
    expect(g.move(p(2, 300, 400))).toEqual([]);
    expect(g.up(p(2, 300, 400))).toEqual([]);
    // Then all is as at the start.
    g.down(p(3, 20, 20), S);
    expect(g.up(p(3, 20, 20))).toEqual([expect.objectContaining({ type: 'tap', stringId: null })]);
  });

  it('two fingers win over a string under one of them, but not over one already being moved', () => {
    const g = make();
    g.down(p(1, 200, 300), S);
    expect(g.down(p(2, 200, 100), S)[0]?.type).toBe('draw');
    const h = make();
    h.down(p(1, 200, 300), S);
    h.move(p(1, 200, 350));
    expect(h.down(p(2, 200, 100), S)).toEqual([]);
    expect(h.move(p(2, 300, 100))).toEqual([]);
    expect(h.move(p(1, 200, 360))[0]?.type).toBe('drag');
    expect(h.up(p(1, 200, 360))).toEqual([{ type: 'drop', remove: false }]);
  });

  it('a mouse draws by dragging empty space, and edits by dragging a string', () => {
    const g = make();
    g.down(p(1, 100, 100, 0, true), S);
    expect(g.move(p(1, 102, 101, 10, true))).toEqual([]);
    expect(g.move(p(1, 300, 100, 20, true))).toEqual([{ type: 'draw', a: { x: 100, y: 100 }, b: { x: 300, y: 100 } }]);
    expect(g.up(p(1, 300, 100, 30, true))).toEqual([expect.objectContaining({ type: 'draw-end', ok: true })]);
    g.down(p(1, 200, 300, 40, true), S);
    expect(g.move(p(1, 200, 320, 50, true))[0]?.type).toBe('grab');
  });

  it('a very short one, or one the browser took away, is not kept', () => {
    const g = make();
    g.down(p(1, 100, 100), S);
    g.down(p(2, 120, 100), S);
    expect(g.up(p(2, 120, 100))).toEqual([expect.objectContaining({ type: 'draw-end', ok: false })]);
    const h = make();
    h.down(p(1, 100, 100), S);
    h.down(p(2, 300, 100), S);
    expect(h.cancel(1)).toEqual([expect.objectContaining({ type: 'draw-end', ok: false })]);
  });

  it('its note follows its length, longer is lower, and the string made has the note shown', () => {
    const t = new TouchPlay();
    t.draw({ x: 0, y: 0 }, { x: 0.05, y: 0 }, 'oud');
    const notes = noteWindow('oud');
    expect(t.preview!.note).toBe(notes.at(-1));
    let changes = 0;
    for (let x = 0.05; x <= 1; x += 0.005) if (t.draw({ x: 0, y: 0 }, { x, y: 0 }, 'oud')) changes++;
    expect(changes).toBe(notes.length - 1);
    expect(t.preview!.note).toBe(notes[0]);
    const pipe = new PlayPipeline(() => ({ width: 960, height: 1280 }));
    pipe.act({ type: 'style', style: 'double' }, 0);
    const r = pipe.act({ type: 'make', a: { x: 0, y: 0 }, b: { x: 0.5, y: 0 }, palm: TOUCH_PLAY.palm, instrument: 'oud' }, 100);
    expect(r.strings.map((e) => e.type)).toEqual(['created', 'pinned']);
    t.endDraw();
    t.draw({ x: 0, y: 0 }, { x: 0.5, y: 0 }, 'oud');
    expect(pipe.engine.board.strings[0]).toMatchObject({ instrument: 'oud', style: 'double', chosenBy: 'touch', note: t.preview!.note, state: 'pinned' });
  });
});

describe('swiping', () => {
  it('one finger that moves over empty space swipes, from where it came down; a second finger turns it into drawing', () => {
    const g = make();
    g.down(p(1, 200, 200, 5), S);
    expect(g.move(p(1, 200, 240, 20))).toEqual([{ type: 'swipe', id: 1, at: { x: 200, y: 200 }, t: 5 }, { type: 'swipe', id: 1, at: { x: 200, y: 240 }, t: 20 }]);
    expect(g.down(p(2, 300, 200, 30), S).map((i) => i.type)).toEqual(['swipe-end', 'draw']);
    const h = make();
    h.down(p(1, 200, 200), S);
    h.move(p(1, 200, 240));
    expect(h.up(p(1, 200, 240))).toEqual([{ type: 'swipe-end' }]);
  });

  it('plucks what it crosses, faster is stronger, slow is silent, and a rest starts afresh', () => {
    const line = [{ id: 7, a: { x: -0.4, y: 0 }, b: { x: 0.4, y: 0 }, pluckable: true }];
    const swipe = (ms: number) => {
      const t = new TouchPlay();
      const out = [];
      for (let k = 0; k <= 10; k++) out.push(...t.swipe(1, { x: 0.2, y: -0.2 + 0.041 * k }, line, (ms * k) / 10));
      return out;
    };
    const [fast] = swipe(80);
    const [slower] = swipe(300);
    expect(swipe(80)).toHaveLength(1);
    expect(fast!.position).toBeCloseTo(0.75);
    expect(fast!.strength).toBeGreaterThan(slower!.strength);
    expect(swipe(5000)).toEqual([]);
    const t = new TouchPlay();
    t.swipe(1, { x: 0, y: -0.2 }, line, 0);
    expect(t.swipe(1, { x: 0, y: 0.2 }, line, 1000)).toEqual([]);
  });

  it('the mouse with no button down swipes too, but not while a button is down', () => {
    const g = make();
    expect(g.hover(p(1, 10, 10, 0, true))).toEqual([{ type: 'swipe', id: 1, at: { x: 10, y: 10 }, t: 0 }]);
    g.down(p(1, 10, 10, 0, true), S);
    expect(g.hover(p(1, 20, 10, 0, true))).toEqual([]);
  });
});

describe('the camera starts, stops or changes', () => {
  it('hands start over, pinned strings and their undo stay, a string being stretched goes', () => {
    const size = { width: 640, height: 480 };
    const pipe = new PlayPipeline(() => size);
    pipe.act({ type: 'make', a: { x: -0.3, y: -0.3 }, b: { x: 0.3, y: -0.3 }, palm: 0.14, instrument: 'harp' }, 0);
    for (const f of recording(stringScenario()).frames) if (f.t < 700) pipe.frame({ t: f.t, hands: f.hands, poses: null, size, mirrored: true, screen: null });
    expect(pipe.engine.board.live).not.toBeNull();
    pipe.resetHands(800);
    expect(pipe.tracked).toEqual([]);
    expect(pipe.engine.player.id).toBeNull();
    expect(pipe.engine.board.live).toBeNull();
    expect(pipe.engine.board.strings.filter((s) => s.state === 'pinned').map((s) => s.instrument)).toEqual(['harp']);
    expect(pipe.engine.board.canUndo).toBe(true);
    pipe.engine.board.expire(5000);
    expect(pipe.engine.board.strings).toHaveLength(1);
  });
});
