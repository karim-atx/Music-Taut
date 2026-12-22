import { describe, expect, it } from 'vitest';
import { GUIDED_CAP_MS, GUIDED_TIMING, GUIDED_VIEWS, GuidedSession, PIN_WITHIN, guidedIntro, guidedMaxMs, guidedTaskList, howTo, type GuidedTask } from '../../src/dev/guidedSession';
import { noteName, noteWindow } from '../../src/model/pitch';
import { parseRecording } from '../../src/dev/recordingFormat';
import { INSTRUMENTS } from '../../src/model/instruments';
import { recording } from '../helpers/synthetic';

const T = GUIDED_TIMING;

describe('guided play task list', () => {
  it('twelve make tasks, four per view, each instrument twice in two different views, never twice in a row; a stretch-and-pin task ends each view', () => {
    for (const seed of [1, 2, 3, 42, 1234567]) {
      const all = guidedTaskList(seed);
      expect(all).toHaveLength(15);
      const stretch = all.filter((t) => t.targetNote !== undefined);
      expect(stretch.map((t) => t.orientation).sort()).toEqual([...GUIDED_VIEWS].sort());
      for (const t of stretch) expect(noteWindow(t.instrument).slice(3, 8)).toContain(t.targetNote);
      for (let k = 1; k < all.length; k++) expect(all[k]!.instrument, `${seed} ${k}`).not.toBe(all[k - 1]!.instrument);
      const tasks = all.filter((t) => t.targetNote === undefined);
      expect(tasks).toHaveLength(12);
      for (const v of GUIDED_VIEWS) expect(tasks.filter((t) => t.orientation === v)).toHaveLength(4);
      for (const i of INSTRUMENTS) {
        const mine = tasks.filter((t) => t.instrument === i.id);
        expect(mine, i.id).toHaveLength(2);
        expect(mine[0]!.orientation).not.toBe(mine[1]!.orientation);
      }
      // Views come in blocks (one get-ready card each).
      const blocks = all.map((t) => t.orientation).filter((v, k, a) => k === 0 || a[k - 1] !== v);
      expect(blocks).toHaveLength(3);
    }
  });

  it('the whole test stays under 5 minutes, even if every task runs to its limit; the first card says so', () => {
    const tasks = guidedTaskList(5);
    const max = guidedMaxMs(tasks);
    expect(max).toBe(T.introMs + 3 * T.readyMs + 15 * (T.taskMs + T.successMs));
    expect(max).toBeLessThan(GUIDED_CAP_MS);
    expect(guidedIntro(tasks)).toMatch(/^15 tasks, at most 4 min 41 s\. Each task waits .*\(up to 16 s\)/);
  });

  it('stretch and pin: a string pinned near the target succeeds; pinned elsewhere is a failed try; a string from before the task never counts', () => {
    const target = noteWindow('harp')[5]!;
    const tasks: GuidedTask[] = [{ instrument: 'harp', orientation: 'palm', targetNote: target }];
    const s = new GuidedSession(tasks, 'picker');
    s.start(0);
    const t0 = T.introMs + T.readyMs;
    s.update(t0);
    expect(s.view(t0).title).toBe(`Pin a Harp string at ${noteName(target)}`);
    s.stringPinned(99, target, t0 + 100); // made before the task: ignored
    s.stringMade('harp', t0 + 1000, 1);
    expect(s.results).toHaveLength(0);
    s.stringPinned(1, target + PIN_WITHIN + 3, t0 + 2000);
    expect(s.view(t0 + 2000).feedback).toMatch(/^Pinned at .* \(try 1\)\. Aim for/);
    s.stringMade('guitar', t0 + 3000, 2); // wrong instrument: try 2
    s.stringMade('harp', t0 + 4000, 3);
    s.stringPinned(3, target - 1, t0 + 5000);
    expect(s.results[0]).toMatchObject({ outcome: 'success', tries: 3, wrongTries: 1, targetNote: target, pinned: [target + PIN_WITHIN + 3, target - 1] });
    expect(s.view(t0 + 5100).kind).toBe('pluck');
  });

  it('cards say how to make the string in each mode', () => {
    expect(howTo('violin', 'picker')).toBe('Choose Violin on the palette (point at it or tap it), then pinch both index fingers');
    expect(howTo('violin', 'fingers')).toBe('Middle finger on both hands');
    expect(howTo('sitar', 'fingers')).toBe('Index finger on one hand, pinky on the other');
  });
});

const TASKS: GuidedTask[] = [
  { instrument: 'guitar', orientation: 'palm' },
  { instrument: 'violin', orientation: 'palm' },
  { instrument: 'harp', orientation: 'side' },
];

/** A session started at 0; past the intro and the first get-ready card. */
function session(mode: 'fingers' | 'picker' = 'fingers', speed = 1) {
  const started: number[] = [];
  const s = new GuidedSession(TASKS, mode, { speed, onTaskStart: (k) => started.push(k) });
  s.start(0);
  const t0 = (T.introMs + T.readyMs) / speed;
  s.update(t0);
  return { s, started, t0 };
}

describe('guided play bookkeeping (tries, retry, skip, timeout)', () => {
  it('a right string on the first try: success, one try, then "Got it" and the next task', () => {
    const { s, started, t0 } = session();
    expect(started).toEqual([0]);
    expect(s.view(t0)).toMatchObject({ kind: 'make', title: 'Make a Guitar string', task: 1, tasks: 3 });
    s.stringMade('guitar', t0 + 2500);
    expect(s.results[0]).toMatchObject({ task: 0, instrument: 'guitar', outcome: 'success', tries: 1, wrongTries: 0, noStringTries: 0, made: ['guitar'], timeMs: 2500 });
    expect(s.view(t0 + 2600).kind).toBe('pluck');
    // A string made during "Got it" counts for nothing.
    s.stringMade('harp', t0 + 2700);
    s.update(t0 + 2500 + T.successMs);
    expect(s.view(t0 + 2500 + T.successMs)).toMatchObject({ kind: 'make', title: 'Make a Violin string', task: 2 });
    expect(started).toEqual([0, 1]);
    expect(s.results).toHaveLength(1);
  });

  it('a wrong instrument is a failed try; Retry with no string is another; then success on try 3', () => {
    const { s, t0 } = session();
    s.stringMade('violin', t0 + 1000);
    expect(s.view(t0 + 1000).feedback).toMatch(/That made a Violin string \(try 1\)/);
    s.retry(); // a string was made since the last try: not counted again
    expect(s.view(t0 + 1100).feedback).toMatch(/Try 2/);
    s.retry(); // nothing made since: a failed try with no string
    s.stringMade('guitar', t0 + 6000);
    expect(s.results[0]).toMatchObject({ outcome: 'success', tries: 3, wrongTries: 1, noStringTries: 1, made: ['violin', 'guitar'] });
  });

  it('Skip ends the task as skipped; the time limit ends it as a timeout and moves on by itself', () => {
    const { s, t0 } = session();
    s.stringMade('oud', t0 + 500);
    s.skip(t0 + 3000);
    expect(s.results[0]).toMatchObject({ outcome: 'skipped', tries: 1, wrongTries: 1, timeMs: 3000 });
    // Task 2 started at the skip; nothing made: times out after taskMs.
    s.update(t0 + 3000 + T.taskMs - 1);
    expect(s.results).toHaveLength(1);
    s.update(t0 + 3000 + T.taskMs);
    expect(s.results[1]).toMatchObject({ instrument: 'violin', outcome: 'timeout', tries: 0, timeMs: T.taskMs });
    // A get-ready card for the side-on block, then task 3.
    expect(s.view(t0 + 3000 + T.taskMs).kind).toBe('get-ready');
  });

  it('Retry does not restart the task time (the 4-minute cap holds)', () => {
    const { s, t0 } = session();
    s.retry();
    s.retry();
    s.update(t0 + T.taskMs);
    expect(s.results[0]).toMatchObject({ outcome: 'timeout', tries: 2, noStringTries: 2 });
  });

  it('with nothing made the whole session ends at its maximum time; faster with the dev speed-up', () => {
    const tasks = guidedTaskList(9);
    for (const speed of [1, 20]) {
      const s = new GuidedSession(tasks, 'picker', { speed });
      s.start(0);
      let t = 0;
      while (!s.update(t)) t += 50;
      expect(s.results.map((r) => r.outcome)).toEqual(Array(15).fill('timeout'));
      // At most the planned time (no "Got it" cards when nothing is made).
      expect(t).toBeLessThanOrEqual(guidedMaxMs(tasks) / speed);
      expect(t).toBeGreaterThanOrEqual((guidedMaxMs(tasks) - 15 * T.successMs) / speed);
    }
  });

  it('frames are labelled with the card running at their time; saved steps and results round-trip through the recording format', () => {
    const { s, t0 } = session('picker');
    s.stringMade('guitar', t0 + 1000);
    s.skip(t0 + 1200); // past "Got it"
    s.skip(t0 + 2000); // violin skipped
    s.stop(t0 + 2500);
    const at = s.stepAt(t0 + 500)!;
    expect(s.labelOf(at.index)).toMatchObject({ kind: 'make', instrument: 'guitar', orientation: 'palm', hand: 'both' });
    expect(s.labelOf(s.stepAt(10)!.index).kind).toBe('intro');
    const steps = s.savedSteps();
    expect(steps.map((x) => x.kind)).toEqual(['intro', 'get-ready', 'make', 'pluck', 'make', 'get-ready']);
    expect(steps[2]).toMatchObject({ startMs: t0, endMs: t0 + 1000, step: 2 });
    expect(s.results.map((r) => r.step)).toEqual([2, 4]);
    const rec = {
      ...recording([{ t: 0, hands: [] }]),
      pinchTest: { version: 1 as const, speed: 1, steps, test: 'guided-play', mode: 'picker' as const, seed: 3 },
      guidedPlay: s.info(3),
    };
    const back = parseRecording(JSON.parse(JSON.stringify(rec)));
    expect(back.guidedPlay).toEqual({ version: 2, mode: 'picker', seed: 3, taskMs: T.taskMs, tasks: s.results });
    expect(back.pinchTest?.steps).toEqual(steps);
    // Older files without it still parse.
    expect(parseRecording(JSON.parse(JSON.stringify({ ...rec, guidedPlay: undefined }))).guidedPlay).toBeUndefined();
  });
});
