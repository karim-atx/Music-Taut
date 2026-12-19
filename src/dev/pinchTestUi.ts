/**
 * A guided test on screen (dev tools, ?dev=1: Pinch test, Pinch test 2,
 * Guided play, Quality check; guidedTests.ts): a big Memphis card with the
 * current instruction and a countdown, driving the landmark recorder so every
 * frame carries its instruction label. At the end the recording downloads
 * (taut-pinch-test-<date-time>.json, taut-guided-play-…, …); it replays with
 * the normal replayer.
 */
import type { SourceInfo } from '../tracking/types';
import { labelOf, pinchTestFileName, stepAt } from './pinchTest';
import { PINCH_TEST, guidedFileName, type GuidedTest } from './guidedTests';
import { GuidedSession } from './guidedSession';
import { downloadRecording, type LandmarkRecorder } from './recorder';
import type { InstrumentId } from '../model/instruments';

export interface PinchTestElements {
  card: HTMLElement;
  count: HTMLElement;
  title: HTMLElement;
  detail: HTMLElement;
  seconds: HTMLElement;
  progress: HTMLProgressElement;
  stop: HTMLButtonElement;
  /** Guided play only: a line about the last try, and the Retry and Skip buttons. */
  feedback: HTMLElement;
  retry: HTMLButtonElement;
  skip: HTMLButtonElement;
}

export class PinchTestRunner {
  private startedAt = 0;
  private startDate = new Date();
  private index = -1;
  private running = false;
  private test: GuidedTest = PINCH_TEST;
  /** Guided play: the session that waits for the player (guidedSession.ts). */
  private session: GuidedSession | null = null;
  /** Speed factor (tests run it faster). */
  speed = 1;

  /** `clearStrings`: clears the board (Guided play: on Retry; at each task the pinned strings only, `keepLive`). */
  constructor(
    private readonly el: PinchTestElements,
    private readonly recorder: LandmarkRecorder,
    private readonly onDone: (message: string) => void,
    private readonly clearStrings: (now: number, keepLive?: boolean) => void = () => {},
  ) {
    el.stop.addEventListener('click', () => this.finish(false));
    el.retry.addEventListener('click', () => {
      const now = performance.now();
      this.tick(now);
      if (!this.session || !this.running) return;
      this.session.retry();
      this.clearStrings(now);
      this.tick(now);
    });
    el.skip.addEventListener('click', () => {
      const now = performance.now();
      this.tick(now);
      if (!this.session || !this.running) return;
      this.session.skip(now - this.startedAt);
      this.tick(now);
    });
  }

  /** Guided play: a string was made (any instrument). */
  stringMade(id: InstrumentId, now: number, stringId?: number): void {
    // Time limits first, so a string made after a task timed out never counts for it.
    this.tick(now);
    if (!this.running || !this.session) return;
    this.session.stringMade(id, now - this.startedAt, stringId);
    this.tick(now);
  }

  /** Guided play: a string pinned (stretch-and-pin tasks). */
  stringPinned(stringId: number, note: number, now: number): void {
    this.tick(now);
    if (!this.running || !this.session) return;
    this.session.stringPinned(stringId, note, now - this.startedAt);
    this.tick(now);
  }

  get isRunning(): boolean {
    return this.running;
  }

  /** The test running (or last run). */
  get current(): GuidedTest {
    return this.test;
  }

  /**
   * Starts a guided test. `decisions`: log every decision with the frames
   * (dev/decisionLog.ts); the caller starts play fresh at `now`.
   */
  start(source: SourceInfo, now: number, test: GuidedTest = PINCH_TEST, decisions?: { settings: Record<string, unknown> }): void {
    if (this.running || this.recorder.isRecording) return;
    this.running = true;
    this.test = test;
    this.startedAt = now;
    this.startDate = new Date();
    this.index = -1;
    this.recorder.start(source, now, this.startDate, decisions);
    const guided = test.tasks ? new GuidedSession(test.tasks, test.mode ?? 'fingers', { speed: this.speed, onTaskStart: (_task, at) => this.clearStrings(this.startedAt + at, true) }) : null;
    this.session = guided;
    if (guided) {
      // Each frame is labelled with the card running at its time (cards start and end as the player goes).
      this.recorder.labelAt = (ms) => {
        const at = guided.stepAt(ms);
        return at ? guided.labelOf(at.index) : null;
      };
      guided.start(0);
    } else {
      // Each frame is labelled from its own time on the fixed schedule, so a slow screen frame never mislabels it.
      const speed = this.speed;
      const steps = test.steps;
      this.recorder.labelAt = (ms) => {
        const at = stepAt(ms, speed, steps);
        return at ? labelOf(at.index, steps) : null;
      };
    }
    this.el.retry.hidden = this.el.skip.hidden = this.el.feedback.hidden = !guided;
    this.el.feedback.textContent = '';
    this.el.card.setAttribute('aria-label', test.name);
    this.el.card.hidden = false;
    // While the test runs, the dev panel and playing controls step aside (styles/app.css).
    document.documentElement.classList.add('pinch-testing');
    this.tick(now);
    this.el.stop.focus({ preventScroll: true });
  }

  /** Call once per screen frame. */
  tick(now: number): void {
    if (!this.running) return;
    if (this.session) {
      this.tickGuided(now, this.session);
      return;
    }
    const steps = this.test.steps;
    const at = stepAt(now - this.startedAt, this.speed, steps);
    if (!at) {
      this.finish(true);
      return;
    }
    if (at.index !== this.index) {
      this.index = at.index;
      const step = at.step;
      this.el.card.dataset.kind = step.kind;
      this.el.count.textContent = `${this.test.name} · step ${at.index + 1} of ${steps.length}`;
      this.el.title.textContent = step.title;
      this.el.detail.textContent = step.detail;
    }
    this.el.seconds.textContent = String(Math.max(1, Math.ceil(at.remainingMs / 1000)));
    this.el.progress.value = 1 - at.remainingMs / (at.step.ms / this.speed);
  }

  private tickGuided(now: number, g: GuidedSession): void {
    const t = now - this.startedAt;
    if (g.update(t)) {
      this.finish(true);
      return;
    }
    const v = g.view(t);
    this.el.card.dataset.kind = v.kind;
    const count = v.task !== null ? `${this.test.name} · task ${v.task} of ${v.tasks}` : `${this.test.name} · ${v.tasks} tasks`;
    if (this.el.count.textContent !== count) this.el.count.textContent = count;
    if (this.el.title.textContent !== v.title) this.el.title.textContent = v.title;
    if (this.el.detail.textContent !== v.detail) this.el.detail.textContent = v.detail;
    if (this.el.feedback.textContent !== v.feedback) this.el.feedback.textContent = v.feedback;
    // Retry only while a task waits; Skip also moves past the intro, get-ready and "Got it" cards.
    this.el.retry.disabled = v.kind !== 'make';
    this.el.seconds.textContent = String(Math.max(1, Math.ceil(v.remainingMs / 1000)));
    this.el.progress.value = v.progress;
  }

  /** Ends the test: saves the recording if it ran to the end. */
  private finish(complete: boolean): void {
    if (!this.running) return;
    this.running = false;
    this.el.card.hidden = true;
    document.documentElement.classList.remove('pinch-testing');
    const guided = this.session;
    this.session = null;
    this.el.retry.hidden = this.el.skip.hidden = this.el.feedback.hidden = true;
    const result = this.recorder.stop();
    if (!complete || !result) {
      this.onDone(`${this.test.name} stopped; nothing saved.`);
      return;
    }
    if (guided) {
      // The cards as they ran, and the tries per task.
      const info: NonNullable<typeof result.recording.pinchTest> = { version: 1, speed: this.speed, steps: guided.savedSteps(), test: this.test.id, mode: guided.mode };
      if (this.test.seed !== undefined) info.seed = this.test.seed;
      result.recording.pinchTest = info;
      result.recording.guidedPlay = guided.info(this.test.seed ?? 0);
      const fileName = guidedFileName(this.test.id, this.startDate);
      downloadRecording(result.recording, fileName);
      const ok = guided.results.filter((r) => r.outcome === 'success').length;
      this.onDone(`Saved ${fileName} (${result.recording.frames.length} frames; ${ok} of ${guided.results.length} tasks made).`);
      return;
    }
    // The steps on the fixed schedule, in ms from the start of the recording.
    let t = 0;
    const list = this.test.steps;
    const steps = list.map((step, i) => {
      const startMs = t / this.speed;
      t += step.ms;
      return { ...labelOf(i, list), startMs, endMs: t / this.speed };
    });
    const info: NonNullable<typeof result.recording.pinchTest> = { version: 1, speed: this.speed, steps, test: this.test.id };
    if (this.test.seed !== undefined) info.seed = this.test.seed;
    if (this.test.mode) info.mode = this.test.mode;
    result.recording.pinchTest = info;
    const fileName = this.test.id === 'pinch-test' ? pinchTestFileName(this.startDate) : guidedFileName(this.test.id, this.startDate);
    downloadRecording(result.recording, fileName);
    this.onDone(`Saved ${fileName} (${result.recording.frames.length} frames).`);
  }
}
