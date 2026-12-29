/**
 * The steps of making a video: idle → countdown (3-2-1) → recording (60 s at most) → outro → finishing → preview → idle.
 * Pure: time comes in, what to do comes out (tests/unit/recordVideo.test.ts).
 */
export const COUNTDOWN_MS = 3000;
export const MAX_MS = 60_000;

export type Phase = 'idle' | 'countdown' | 'recording' | 'outro' | 'finishing' | 'preview';
/** What the caller must do now. */
export type Step = 'prepare' | 'cancel' | 'start' | 'stop' | null;

export class RecordFlow {
  phase: Phase = 'idle';
  private since = 0;

  /** The Record button. */
  press(now: number): Step {
    switch (this.phase) {
      case 'idle':
        this.enter('countdown', now);
        return 'prepare';
      case 'countdown':
        this.enter('idle', now);
        return 'cancel';
      case 'recording':
        this.enter('outro', now);
        return 'stop';
      default:
        return null;
    }
  }

  /** Every screen frame. */
  tick(now: number): Step {
    if (this.phase === 'countdown' && now - this.since >= COUNTDOWN_MS) {
      this.enter('recording', now);
      return 'start';
    }
    if (this.phase === 'recording' && now - this.since >= MAX_MS) {
      this.enter('outro', now);
      return 'stop';
    }
    return null;
  }

  /** Play ended, the page was hidden, or something failed: a countdown is dropped, a recording is kept. */
  interrupt(now: number): Step {
    return this.phase === 'countdown' || this.phase === 'recording' ? this.press(now) : null;
  }

  /** The outro is filmed (or cannot be): the file is being written. */
  ended(now: number): void {
    this.enter('finishing', now);
  }

  /** The file is ready (or there is nothing usable). */
  finished(usable: boolean, now: number): void {
    this.enter(usable ? 'preview' : 'idle', now);
  }

  /** The preview was closed. */
  close(now: number): void {
    this.enter('idle', now);
  }

  /** 3, 2, 1 while counting down, else null. */
  count(now: number): number | null {
    return this.phase === 'countdown' ? Math.min(3, Math.max(1, Math.ceil((COUNTDOWN_MS - (now - this.since)) / 1000))) : null;
  }

  /** Time recorded so far, ms. */
  elapsed(now: number): number {
    return this.phase === 'recording' ? Math.min(MAX_MS, Math.max(0, now - this.since)) : 0;
  }

  private enter(phase: Phase, now: number): void {
    this.phase = phase;
    this.since = now;
  }
}

/** "0:07". */
export function clock(ms: number): string {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
