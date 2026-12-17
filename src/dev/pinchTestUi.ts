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
import { downloadRecording, type LandmarkRecorder } from './recorder';

export interface PinchTestElements {
  card: HTMLElement;
  count: HTMLElement;
  title: HTMLElement;
  detail: HTMLElement;
  seconds: HTMLElement;
  progress: HTMLProgressElement;
  stop: HTMLButtonElement;
}

export class PinchTestRunner {
  private startedAt = 0;
  private startDate = new Date();
  private index = -1;
  private running = false;
  private test: GuidedTest = PINCH_TEST;
  /** Speed factor (tests run it faster). */
  speed = 1;

  constructor(
    private readonly el: PinchTestElements,
    private readonly recorder: LandmarkRecorder,
    private readonly onDone: (message: string) => void,
  ) {
    el.stop.addEventListener('click', () => this.finish(false));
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
    // Each frame is labelled from its own time on the fixed schedule, so a slow screen frame never mislabels it.
    const speed = this.speed;
    const steps = test.steps;
    this.recorder.labelAt = (ms) => {
      const at = stepAt(ms, speed, steps);
      return at ? labelOf(at.index, steps) : null;
    };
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

  /** Ends the test: saves the recording if it ran to the end. */
  private finish(complete: boolean): void {
    if (!this.running) return;
    this.running = false;
    this.el.card.hidden = true;
    document.documentElement.classList.remove('pinch-testing');
    const result = this.recorder.stop();
    if (!complete || !result) {
      this.onDone(`${this.test.name} stopped; nothing saved.`);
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
