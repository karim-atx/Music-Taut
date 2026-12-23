/** Scale and octave: which notes each choice gives, that only new strings take it, and that a decision log keeps it. */
import { describe, expect, it } from 'vitest';
import { compareDecisions, replayDecisions } from '../../src/dev/decisionLog';
import { PlayPipeline } from '../../src/gestures/pipeline';
import { TouchPlay } from '../../src/gestures/touchPlay';
import { INSTRUMENTS } from '../../src/model/instruments';
import { SCALES, noteName, noteWindow, type ScaleId } from '../../src/model/pitch';
import { simulateLive } from '../helpers/liveSim';
import { recording, stringScenario } from '../helpers/synthetic';

const SIZE = { width: 640, height: 480 };
const make = (p: PlayPipeline, t: number, y = 0) => p.act({ type: 'make', a: { x: -0.3, y }, b: { x: 0.3, y }, palm: 0.14, instrument: 'harp' }, t);

describe('scale and octave', () => {
  it('every scale and octave stays in the scale, inside each instrument, over about two octaves', () => {
    for (const i of INSTRUMENTS)
      for (const scale of Object.keys(SCALES) as ScaleId[])
        for (const octave of [-1, 0, 1]) {
          const w = noteWindow(i.id, { scale, octave });
          const what = `${i.id} ${scale} ${octave}`;
          expect(w.every((n) => SCALES[scale].includes(n % 12)), what).toBe(true);
          expect(w[0], what).toBeGreaterThanOrEqual(i.range[0]);
          expect(w.at(-1), what).toBeLessThanOrEqual(i.range[1]);
          expect(w.at(-1)! - w[0]!, what).toBeGreaterThanOrEqual(19);
        }
  });

  it('lower and higher really move every instrument', () => {
    for (const i of INSTRUMENTS) {
      const low = (octave: number) => noteWindow(i.id, { scale: 'pentatonic', octave })[0]!;
      expect(low(-1), i.id).toBeLessThanOrEqual(low(0));
      expect(low(1), i.id).toBeGreaterThanOrEqual(low(0));
      expect(low(1), i.id).toBeGreaterThan(low(-1));
    }
  });

  it('only new strings take a new tuning; an old one is re-tuned in its own', () => {
    const p = new PlayPipeline(() => SIZE);
    make(p, 0);
    const [first] = p.engine.board.strings;
    const note = first!.note;
    p.act({ type: 'tuning', tuning: { scale: 'chromatic', octave: 1 } }, 10);
    expect(first!.note).toBe(note);
    make(p, 20, 0.2);
    expect(p.engine.board.strings[1]!.note).toBeGreaterThan(note);
    // Dragging an end of the old one: still only pentatonic notes, from where it was.
    p.act({ type: 'grab', stringId: first!.id, part: 'b', at: { x: 0.3, y: 0 } }, 30);
    const seen = new Set<number>();
    for (let x = 0.3; x > -0.2; x -= 0.01) {
      p.act({ type: 'drag', at: { x, y: 0 } }, 40);
      seen.add(first!.note);
    }
    p.act({ type: 'drop' }, 50);
    expect(seen.size).toBeGreaterThan(3);
    for (const n of seen) expect(SCALES.pentatonic, noteName(n)).toContain(n % 12);
    // Undo and a reset keep the setting itself.
    p.act({ type: 'undo' }, 60);
    p.reset();
    expect(p.engine.board.tuning).toEqual({ scale: 'chromatic', octave: 1 });
  });

  it('the preview of a string drawn by touch has the note the string then gets', () => {
    const tuning = { scale: 'minor' as const, octave: -1 };
    const p = new PlayPipeline(() => SIZE);
    p.act({ type: 'tuning', tuning }, 0);
    const t = new TouchPlay();
    t.draw({ x: -0.3, y: 0 }, { x: 0.3, y: 0 }, 'harp', tuning);
    make(p, 0);
    expect(p.engine.board.strings[0]!.note).toBe(t.preview!.note);
  });

  it('a logged session replays to the same notes', () => {
    const rec = simulateLive(recording(stringScenario()), { initial: [{ type: 'picker', instrument: 'harp' }, { type: 'tuning', tuning: { scale: 'minor', octave: 1 } }] });
    expect(compareDecisions(rec, replayDecisions(rec))).toEqual([]);
  });
});
