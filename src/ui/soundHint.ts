/**
 * "Tap or click anywhere to turn the sound back on". Pure.
 *
 * After a call, Siri, or another app, phones may refuse to resume the sound without a tap ('suspended', or iPhone's
 * 'interrupted'); the player's hands are in the air, so silence alone would look like a fault. Shows once the sound
 * has been off for `afterMs` of play, until it runs again. If a tap did not help within `giveUpMs`, a message cannot
 * either: it goes away until the sound has run again.
 */
export const SOUND_HINT = { afterMs: 1500, giveUpMs: 3000 };

export class SoundHint {
  private offSince: number | null = null;
  private tappedAt: number | null = null;

  constructor(private readonly cfg = SOUND_HINT) {}

  /** A tap or click (the app tries to resume the sound on each). */
  tapped(t: number): void {
    if (this.offSince !== null && t - this.offSince >= this.cfg.afterMs) this.tappedAt ??= t;
  }

  /** `running`: the sound runs. True while the message shows. */
  update(running: boolean, t: number): boolean {
    if (running) {
      this.reset();
      return false;
    }
    this.offSince ??= t;
    if (this.tappedAt !== null && t - this.tappedAt >= this.cfg.giveUpMs) return false;
    return t - this.offSince >= this.cfg.afterMs;
  }

  reset(): void {
    this.offSince = this.tappedAt = null;
  }
}
