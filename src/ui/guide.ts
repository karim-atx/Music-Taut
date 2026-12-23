/**
 * The first-visit guide: pinch, stretch, flick, then one line about styles. Pure: what the player really does moves
 * it on (tests/unit/guide.test.ts); coach.ts shows it.
 */
export type GuideStep = 'pinch' | 'stretch' | 'flick' | 'style';

/** The line about styles goes by itself after this long. */
export const STYLE_LINE_MS = 10_000;

export class Guide {
  private at: GuideStep | null = null;
  private since = 0;

  /** `onEnd`: finished or skipped, so it need not be shown again. */
  constructor(private readonly onEnd: () => void) {}

  /** The step to show, or null when there is no guide. */
  get step(): GuideStep | null {
    return this.at;
  }

  start(): void {
    this.at = 'pinch';
  }

  /** Skip, or "Got it". */
  end(): void {
    if (this.at === null) return;
    this.at = null;
    this.onEnd();
  }

  /** A string was let go and stays: made by hand, or drawn by touch. */
  pinned(): void {
    if (this.at === 'pinch' || this.at === 'stretch') this.at = 'flick';
  }

  /** A string was played. */
  played(t: number): void {
    if (this.at !== 'flick') return;
    this.at = 'style';
    this.since = t;
  }

  /** Every drawn frame. `pulling`: a string is being pulled out now; `strings`: how many there are to play. */
  update(t: number, s: { pulling: boolean; strings: number }): void {
    if (this.at === 'pinch' && s.pulling) this.at = 'stretch';
    // Let go too early, or cleared again: from the start.
    else if (this.at === 'stretch' && !s.pulling) this.at = 'pinch';
    else if (this.at === 'flick' && !s.pulling && s.strings === 0) this.at = 'pinch';
    else if (this.at === 'style' && t - this.since >= STYLE_LINE_MS) this.end();
  }
}
