/**
 * "Teach Taut your pinch" (PLAN.md, Pinch detection: calibration): a card that says what is about to happen and waits
 * for Start, then each prompt (open hand, then pinch each finger) with a countdown, about 10 s. The main hand's pinch
 * scores are collected on every tracked frame; at the end the result is stored and applied.
 */
import { CalibrationSession, type CalibrationWhat, type PinchCalibration } from '../gestures/calibration';
import type { Finger } from '../model/instruments';

export interface CalibrationElements {
  card: HTMLElement;
  count: HTMLElement;
  title: HTMLElement;
  detail: HTMLElement;
  progress: HTMLProgressElement;
  start: HTMLButtonElement;
  cancel: HTMLButtonElement;
}

const INTRO = { title: 'Teach Taut your pinch', detail: 'Hold one hand up to the camera and copy five hand shapes, two seconds each. It stays on this device.' };

const PROMPT: Record<CalibrationWhat, { title: string; detail: string }> = {
  open: { title: 'Open your hand', detail: 'Palm to the camera, fingers apart' },
  index: { title: 'Pinch your index and hold', detail: 'Thumb on the index fingertip' },
  middle: { title: 'Pinch your middle finger and hold', detail: 'Thumb on the middle fingertip' },
  ring: { title: 'Pinch your ring finger and hold', detail: 'Thumb on the ring fingertip' },
  pinky: { title: 'Pinch your little finger and hold', detail: 'Thumb on the little fingertip' },
};

export class CalibrationRunner {
  private session: CalibrationSession | null = null;
  private shown: CalibrationWhat | null = null;

  constructor(
    private readonly el: CalibrationElements,
    private readonly base: (f: Finger) => { on: number; off: number },
    private readonly onDone: (result: PinchCalibration | null, cancelled: boolean) => void,
  ) {
    el.start.addEventListener('click', () => this.start(performance.now()));
    el.cancel.addEventListener('click', () => this.finish(null, true));
  }

  /** The card is open (waiting for Start, or going through the prompts). */
  get isRunning(): boolean {
    return !this.el.card.hidden;
  }

  open(): void {
    this.el.count.textContent = 'About 10 seconds';
    this.el.title.textContent = INTRO.title;
    this.el.detail.textContent = INTRO.detail;
    this.el.progress.hidden = true;
    this.el.start.hidden = false;
    delete this.el.card.dataset.kind;
    this.el.card.hidden = false;
    document.documentElement.classList.add('calibrating');
    this.el.start.focus({ preventScroll: true });
  }

  private start(now: number): void {
    this.session = new CalibrationSession(now);
    this.shown = null;
    this.el.progress.hidden = false;
    this.el.cancel.focus({ preventScroll: true });
    this.el.start.hidden = true;
    this.tick(now, null);
  }

  /** Once per frame: the main hand's pinch scores when it is tracked, else null. */
  tick(now: number, scores: Readonly<Record<Finger, number>> | null): void {
    const s = this.session;
    if (!s) return;
    const at = s.stepAt(now);
    if (!at) {
      this.finish(s.result(Date.now(), this.base), false);
      return;
    }
    if (scores) s.add(now, scores);
    if (at.what !== this.shown) {
      this.shown = at.what;
      this.el.card.dataset.kind = at.what === 'open' ? 'open' : 'pinch';
      this.el.title.textContent = PROMPT[at.what].title;
      this.el.detail.textContent = PROMPT[at.what].detail;
      this.el.count.textContent = `${at.index + 1} of 5`;
    }
    this.el.progress.value = 1 - at.leftMs / 2000;
  }

  private finish(result: PinchCalibration | null, cancelled: boolean): void {
    if (!this.isRunning) return;
    this.session = null;
    this.el.card.hidden = true;
    document.documentElement.classList.remove('calibrating');
    this.onDone(result, cancelled);
  }
}
