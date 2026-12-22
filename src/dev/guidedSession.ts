/**
 * Guided play (recognition test data; PLAN.md Testing), as a session that
 * waits for the player: each task asks for one string ("Make a Violin
 * string") and waits until a string of that instrument is made, the player
 * presses Skip, or the task's time runs out (it then skips itself). Retry
 * clears the strings and counts a new try. Pure logic: no DOM; the screen
 * side is pinchTestUi.ts.
 *
 * Bookkeeping per task: every string made is a try (a wrong instrument is a
 * failed try); Retry with no string made since the last try counts as a
 * failed try with no string. The result records the outcome (success,
 * skipped, timeout), the tries, the wrong-instrument tries, the instruments
 * made and the time taken.
 *
 * Twelve tasks: four per view (palm, side-on, back), each instrument twice,
 * in two different views. The task time does not restart on Retry, so the
 * whole test always stays under 5 minutes.
 *
 * Stretch and pin (QA round 2, gestures F4: the user's main complaint is
 * strings pinned at a length they didn't want): after each view's four
 * tasks, one task asks for a string pinned at a target note ("Pin a Harp
 * string at G3"). It succeeds when a string made in the task pins within
 * `pinWithin` semitones of the target; a string pinned elsewhere is a failed
 * try (its note is saved). A string still being stretched when a task starts
 * is left alone (only pinned strings are cleared), so it can still pin.
 */
import { INSTRUMENTS, instrument, type InstrumentId } from '../model/instruments';
import { noteName, noteWindow } from '../model/pitch';
import type { FrameLabel } from '../tracking/types';

export type GuidedMode = 'fingers' | 'picker';
export type GuidedView = 'palm' | 'side' | 'back';
export const GUIDED_VIEWS: readonly GuidedView[] = ['palm', 'side', 'back'];

export interface GuidedTask {
  instrument: InstrumentId;
  orientation: GuidedView;
  /** Stretch and pin: the MIDI note to pin the string at (absent: make a string). */
  targetNote?: number;
}

/** A stretch-and-pin task succeeds within this many semitones of its target (about one note of the pentatonic scale). */
export const PIN_WITHIN = 2;

/** Card lengths at normal speed, ms. A task waits up to `taskMs`; after a success, `successMs` of "Got it". */
export const GUIDED_TIMING = { introMs: 6000, readyMs: 4000, taskMs: 16000, successMs: 1500 };
export type GuidedTiming = typeof GUIDED_TIMING;
/** The whole test, at most. */
export const GUIDED_CAP_MS = 5 * 60_000;

const VIEW_TEXT: Record<GuidedView, string> = {
  palm: 'palm to the camera',
  side: 'side-on (little finger towards the camera)',
  back: 'back of the hand to the camera',
};

/** A small seeded random generator (mulberry32), so a task order can be reproduced from its seed. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle<T>(list: readonly T[], rnd: () => number): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/**
 * The twelve tasks, in blocks by view (the views in random order): four
 * instruments per view, each instrument twice in two different views, never
 * the same instrument twice in a row.
 */
export function guidedTaskList(seed: number): GuidedTask[] {
  const rnd = seededRandom(seed);
  const s = shuffle(INSTRUMENTS.map((i) => i.id), rnd);
  // Instruments 0,1 → views 1 and 2; 2,3 → views 1 and 3; 4,5 → views 2 and 3.
  const picks = [
    [s[0]!, s[1]!, s[2]!, s[3]!],
    [s[4]!, s[5]!, s[0]!, s[1]!],
    [s[2]!, s[3]!, s[4]!, s[5]!],
  ];
  const views = shuffle(GUIDED_VIEWS, rnd);
  // Targets from their own generator, so the make tasks keep the order their seed always gave.
  const rndTarget = seededRandom(seed ^ 0x5eed);
  const out: GuidedTask[] = [];
  views.forEach((orientation, k) => {
    const block = shuffle(picks[k]!, rnd);
    // Never the same instrument twice in a row across blocks.
    const prev = out[out.length - 1]?.instrument;
    if (block[0] === prev) [block[0], block[1]] = [block[1]!, block[0]!];
    for (const id of block) out.push({ instrument: id, orientation });
    // Stretch and pin: the block's first instrument (not the one just made), a note in the middle of its window.
    const notes = noteWindow(block[0]!);
    out.push({ instrument: block[0]!, orientation, targetNote: notes[3 + Math.floor(rndTarget() * 5)]! });
  });
  return out;
}

/** The longest the test can take, ms at normal speed: intro, a get-ready card per view, and every task to its time limit plus "Got it". */
export function guidedMaxMs(tasks: readonly GuidedTask[], timing: GuidedTiming = GUIDED_TIMING): number {
  const views = new Set(tasks.map((t) => t.orientation)).size;
  return timing.introMs + views * timing.readyMs + tasks.length * (timing.taskMs + timing.successMs);
}

/** How to make the string, in the mode in use. */
export function howTo(id: InstrumentId, mode: GuidedMode): string {
  const name = instrument(id).name;
  if (mode === 'picker') return `Choose ${name} on the palette (point at it or tap it), then pinch both index fingers`;
  const [a, b] = instrument(id).fingers;
  const cap = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);
  return a === b ? `${cap(a)} finger on both hands` : `${cap(a)} finger on one hand, ${b} on the other`;
}

/** "12 tasks, at most 3 min 48 s." */
export function guidedIntro(tasks: readonly GuidedTask[], timing: GuidedTiming = GUIDED_TIMING): string {
  const ms = guidedMaxMs(tasks, timing);
  const min = Math.floor(ms / 60000);
  const sec = Math.round((ms % 60000) / 1000);
  return `${tasks.length} tasks, at most ${min} min ${sec} s. Each task waits until you make the string it asks for (up to ${Math.round(timing.taskMs / 1000)} s). Retry clears your strings; Skip moves on.`;
}

export type GuidedOutcome = 'success' | 'skipped' | 'timeout';

/** One task's result, saved with the recording. */
export interface GuidedTaskResult {
  /** Index of the task (0-based). */
  task: number;
  /** Its step in the recording's step list (pinchTest.steps). */
  step: number;
  instrument: InstrumentId;
  orientation: GuidedView;
  outcome: GuidedOutcome;
  /** Strings made, plus Retry presses with no string made since the last try. */
  tries: number;
  /** Strings of another instrument. */
  wrongTries: number;
  /** Retry presses with no string made. */
  noStringTries: number;
  /** Instruments of the strings made, in order. */
  made: InstrumentId[];
  /** From the task card to its success, skip or timeout, ms (recording time). */
  timeMs: number;
  /** Stretch and pin: the target note, and the notes of the strings made in the task that pinned. */
  targetNote?: number;
  pinned?: number[];
}

/** Saved with a Guided play recording (version 2: tasks that wait for the player). */
export interface GuidedPlayInfo {
  version: 2;
  mode: GuidedMode;
  seed: number;
  /** The task time limit, ms at normal speed. */
  taskMs: number;
  tasks: GuidedTaskResult[];
}

type CardKind = 'intro' | 'get-ready' | 'make' | 'pluck';

/** A card as it ran: when it started and ended (ms from the start of the session). */
export interface GuidedStep {
  kind: CardKind;
  orientation: GuidedView | null;
  instrument?: InstrumentId;
  task?: number;
  title: string;
  detail: string;
  startMs: number;
  endMs: number | null;
}

/** What the card shows now. */
export interface GuidedCard {
  kind: CardKind | 'done';
  title: string;
  detail: string;
  /** A line about the last try ("That made a Harp string"), or ''. */
  feedback: string;
  /** Task number (1-based) and count, while a task runs. */
  task: number | null;
  tasks: number;
  remainingMs: number;
  /** 0..1 of the card's time used. */
  progress: number;
}

export class GuidedSession {
  readonly steps: GuidedStep[] = [];
  readonly results: GuidedTaskResult[] = [];
  private next = 0;
  private plan: Omit<GuidedStep, 'startMs' | 'endMs'>[] = [];
  private cur: (GuidedStep & { limitMs: number }) | null = null;
  private result: GuidedTaskResult | null = null;
  /** A string was made since the last try boundary (task start or Retry). */
  private madeSinceTry = false;
  /** Stretch and pin: strings of the asked instrument made in the current task (only they count when they pin). */
  private taskStrings = new Set<number>();
  private feedbackText = '';
  private done = false;

  /**
   * `speed` > 1 runs the timers faster (browser tests). `onTaskStart` runs as
   * each task card starts (the caller clears the strings).
   */
  constructor(
    readonly tasks: readonly GuidedTask[],
    readonly mode: GuidedMode,
    private readonly opts: { speed?: number; timing?: GuidedTiming; onTaskStart?: (task: number, at: number) => void } = {},
  ) {
    const timing = this.timing;
    this.plan.push({ kind: 'intro', orientation: null, title: 'Guided play', detail: guidedIntro(tasks, timing) });
    let view: GuidedView | null = null;
    tasks.forEach((t, k) => {
      if (t.orientation !== view) {
        view = t.orientation;
        this.plan.push({ kind: 'get-ready', orientation: view, title: `Both hands, ${VIEW_TEXT[view]}`, detail: 'Make each string as you would when playing: pinch both hands, stretch, let go.' });
      }
      const name = instrument(t.instrument).name;
      if (t.targetNote !== undefined) {
        const note = noteName(t.targetNote);
        this.plan.push({ kind: 'make', orientation: t.orientation, instrument: t.instrument, task: k, title: `Pin a ${name} string at ${note}`, detail: `${howTo(t.instrument, mode)}, stretch until the string shows ${note}, then let go with both hands · ${VIEW_TEXT[t.orientation]}` });
      } else this.plan.push({ kind: 'make', orientation: t.orientation, instrument: t.instrument, task: k, title: `Make a ${name} string`, detail: `${howTo(t.instrument, mode)} · ${VIEW_TEXT[t.orientation]}` });
    });
  }

  private get timing(): GuidedTiming {
    return this.opts.timing ?? GUIDED_TIMING;
  }

  private get speed(): number {
    return this.opts.speed ?? 1;
  }

  get finished(): boolean {
    return this.done;
  }

  /** Starts the first card at `t` (ms). */
  start(t: number): void {
    this.enter(t);
  }

  /** Advances on time limits; returns true once the session is over. */
  update(t: number): boolean {
    while (this.cur && !this.done && t >= this.cur.startMs + this.cur.limitMs) {
      const end = this.cur.startMs + this.cur.limitMs;
      if (this.cur.kind === 'make') this.closeTask('timeout', end);
      this.enter(end);
    }
    return this.done;
  }

  /** A string was made (any instrument; `stringId` for stretch-and-pin tasks, which wait for it to pin). */
  stringMade(id: InstrumentId, t: number, stringId?: number): void {
    const r = this.result;
    if (!r || this.cur?.kind !== 'make') return;
    r.made.push(id);
    this.madeSinceTry = true;
    if (r.targetNote !== undefined) {
      // Stretch and pin: the try is counted when the string pins.
      if (id === r.instrument) {
        if (stringId !== undefined) this.taskStrings.add(stringId);
        this.feedbackText = `Now stretch to ${noteName(r.targetNote)} and let go with both hands.`;
      } else {
        r.tries++;
        r.wrongTries++;
        this.feedbackText = `That made a ${instrument(id).name} string (try ${r.tries}). Try again; Retry clears your strings.`;
      }
      return;
    }
    r.tries++;
    if (id === r.instrument) {
      this.closeTask('success', t);
      this.feedbackText = '';
      this.cur.endMs = t;
      this.startCard({ kind: 'pluck', orientation: r.orientation, instrument: r.instrument, task: r.task, title: 'Got it!', detail: `${instrument(id).name} string made${r.tries > 1 ? ` on try ${r.tries}` : ' on the first try'}. Pluck it if you like.` }, t, this.timing.successMs);
      return;
    }
    r.wrongTries++;
    this.feedbackText = `That made a ${instrument(id).name} string (try ${r.tries}). Try again; Retry clears your strings.`;
  }

  /** A string pinned (stretch-and-pin tasks: success near the target note; elsewhere a failed try). */
  stringPinned(stringId: number, note: number, t: number): void {
    const r = this.result;
    if (!r || this.cur?.kind !== 'make' || r.targetNote === undefined || !this.taskStrings.has(stringId)) return;
    this.taskStrings.delete(stringId);
    r.tries++;
    (r.pinned ??= []).push(note);
    if (Math.abs(note - r.targetNote) <= PIN_WITHIN) {
      this.closeTask('success', t);
      this.feedbackText = '';
      this.cur.endMs = t;
      this.startCard({ kind: 'pluck', orientation: r.orientation, instrument: r.instrument, task: r.task, title: 'Got it!', detail: `Pinned at ${noteName(note)}${r.tries > 1 ? ` on try ${r.tries}` : ' on the first try'}. Pluck it if you like.` }, t, this.timing.successMs);
      return;
    }
    this.feedbackText = `Pinned at ${noteName(note)} (try ${r.tries}). Aim for ${noteName(r.targetNote)}; Retry clears your strings.`;
  }

  /** Retry: the caller clears the strings; a try with no string made counts as a failed try. */
  retry(): void {
    const r = this.result;
    if (!r || this.cur?.kind !== 'make') return;
    if (!this.madeSinceTry) {
      r.tries++;
      r.noStringTries++;
      this.feedbackText = `No string that time (try ${r.tries}). Try again.`;
    } else {
      // Stretch and pin: a string made but not pinned is a failed try too.
      if (r.targetNote !== undefined && this.taskStrings.size > 0) r.tries++;
      this.feedbackText = `Strings cleared. Try ${r.tries + 1}.`;
    }
    this.taskStrings.clear();
    this.madeSinceTry = false;
  }

  /** Skip: ends the task as skipped (or moves past an intro, get-ready or "Got it" card). */
  skip(t: number): void {
    if (!this.cur || this.done) return;
    if (this.cur.kind === 'make') this.closeTask('skipped', t);
    this.enter(t);
  }

  /** Ends the session early (Stop): the current card ends at `t`. */
  stop(t: number): void {
    if (this.cur && this.cur.endMs === null) this.cur.endMs = t;
    this.done = true;
  }

  /** The step running at `ms` (labels each recorded frame), or null before the start. */
  stepAt(ms: number): { index: number; step: GuidedStep } | null {
    for (let i = this.steps.length - 1; i >= 0; i--) if (this.steps[i]!.startMs <= ms) return { index: i, step: this.steps[i]! };
    return this.steps.length ? { index: 0, step: this.steps[0]! } : null;
  }

  /** The frame label of a step. */
  labelOf(index: number): FrameLabel {
    const s = this.steps[index]!;
    const label: FrameLabel = { step: index, kind: s.kind, hand: 'both', orientation: s.orientation, finger: null };
    if (s.instrument) label.instrument = s.instrument;
    return label;
  }

  view(t: number): GuidedCard {
    const tasks = this.tasks.length;
    const c = this.cur;
    if (!c || this.done) return { kind: 'done', title: 'Done', detail: 'Saving…', feedback: '', task: null, tasks, remainingMs: 0, progress: 1 };
    const remainingMs = Math.max(0, c.startMs + c.limitMs - t);
    return {
      kind: c.kind,
      title: c.title,
      detail: c.detail,
      feedback: c.kind === 'make' ? this.feedbackText : '',
      task: c.task !== undefined ? c.task + 1 : null,
      tasks,
      remainingMs,
      progress: c.limitMs > 0 ? Math.min(1, 1 - remainingMs / c.limitMs) : 1,
    };
  }

  private closeTask(outcome: GuidedOutcome, t: number): void {
    const r = this.result;
    if (!r) return;
    r.outcome = outcome;
    r.timeMs = t - (this.cur?.startMs ?? t);
    this.results.push(r);
    this.result = null;
  }

  /** Ends the current card at `t` and starts the next planned one (or ends the session). */
  private enter(t: number): void {
    if (this.cur && this.cur.endMs === null) this.cur.endMs = t;
    const p = this.plan[this.next++];
    if (!p) {
      this.cur = null;
      this.done = true;
      return;
    }
    const tm = this.timing;
    const limit = p.kind === 'intro' ? tm.introMs : p.kind === 'get-ready' ? tm.readyMs : tm.taskMs;
    this.startCard(p, t, limit);
    if (p.kind === 'make' && p.task !== undefined && p.instrument && p.orientation) {
      this.result = { task: p.task, step: this.steps.length - 1, instrument: p.instrument, orientation: p.orientation, outcome: 'timeout', tries: 0, wrongTries: 0, noStringTries: 0, made: [], timeMs: 0 };
      const target = this.tasks[p.task]?.targetNote;
      if (target !== undefined) {
        this.result.targetNote = target;
        this.result.pinned = [];
      }
      this.taskStrings.clear();
      this.madeSinceTry = false;
      this.feedbackText = '';
      this.opts.onTaskStart?.(p.task, t);
    }
  }

  private startCard(p: Omit<GuidedStep, 'startMs' | 'endMs'>, t: number, limitMs: number): void {
    const step: GuidedStep & { limitMs: number } = { ...p, startMs: t, endMs: null, limitMs: limitMs / this.speed };
    this.steps.push(step);
    this.cur = step;
  }

  /** The steps as saved: every card with its start and end. */
  savedSteps(): (FrameLabel & { startMs: number; endMs: number })[] {
    return this.steps.map((s, i) => ({ ...this.labelOf(i), startMs: s.startMs, endMs: s.endMs ?? s.startMs }));
  }

  info(seed: number): GuidedPlayInfo {
    return { version: 2, mode: this.mode, seed, taskMs: this.timing.taskMs, tasks: this.results.map((r) => ({ ...r, made: [...r.made] })) };
  }
}
