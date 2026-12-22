/**
 * Keeps the screen on while playing (PLAN.md, Phones and tablets), where the browser offers the Screen Wake Lock API
 * (Chrome and Edge 84+, Safari 16.4+, Firefox 126+); elsewhere nothing happens. The browser drops the lock when the
 * page is hidden, so it is asked for again when the page comes back, as long as play is still on.
 */
type Sentinel = { released: boolean; release(): Promise<void> };
type WakeLockApi = { request(type: 'screen'): Promise<Sentinel> };

export class ScreenWakeLock {
  private sentinel: Sentinel | null = null;
  private wanted = false;

  constructor(
    private readonly api: WakeLockApi | undefined = (globalThis.navigator as Navigator & { wakeLock?: WakeLockApi } | undefined)?.wakeLock,
    private readonly isVisible: () => boolean = () => typeof document === 'undefined' || document.visibilityState === 'visible',
  ) {}

  get supported(): boolean {
    return !!this.api;
  }

  /** True while the screen is held on. */
  get held(): boolean {
    return !!this.sentinel && !this.sentinel.released;
  }

  /** Playing: keep the screen on (now, and again whenever the page comes back). */
  async request(): Promise<void> {
    this.wanted = true;
    await this.acquire();
  }

  /** The page is visible again: the browser let go of the lock while it was hidden. */
  async onVisible(): Promise<void> {
    if (this.wanted && !this.held) await this.acquire();
  }

  /** Not playing any more. */
  release(): void {
    this.wanted = false;
    const s = this.sentinel;
    this.sentinel = null;
    if (s && !s.released) void s.release().catch(() => {});
  }

  private async acquire(): Promise<void> {
    if (!this.api || !this.isVisible() || this.held) return;
    try {
      const s = await this.api.request('screen');
      if (this.wanted) this.sentinel = s;
      else void s.release().catch(() => {});
    } catch {
      // Refused (battery saver, not allowed here): play goes on; the screen may dim.
    }
  }
}
