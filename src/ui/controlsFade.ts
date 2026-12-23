/**
 * The controls step back while strings are being played: faded after 3 s without a touch, the mouse or a pointing
 * finger near them, back at once when one comes, and back by themselves when the playing stops.
 */
export const FADE = {
  afterMs: 3000,
  /** Still "being played" this long after the last note. */
  playingMs: 6000,
  /** Near a control: within this many CSS pixels. */
  nearPx: 70,
};

/** When to fade. Pure. */
export class ControlsFade {
  private lastUse = -Infinity;
  private lastNote = -Infinity;

  used(t: number): void {
    this.lastUse = t;
  }

  played(t: number): void {
    this.lastNote = t;
  }

  /** `needed`: a panel is open, a video is being recorded, or the keyboard is on a control. True: faded. */
  update(t: number, needed: boolean): boolean {
    if (needed) this.lastUse = t;
    return t - this.lastNote < FADE.playingMs && t - this.lastUse >= FADE.afterMs;
  }
}

/** Watches the pointer and the keyboard, and sets `controls-faded` on <html>. */
export class FadingControls {
  private readonly fade = new ControlsFade();
  private boxes: DOMRect[] = [];
  private measuredAt = -Infinity;
  /** The last press was a key, not a touch or the mouse. (`:focus-visible` differs between browsers after Escape.) */
  private byKey = false;

  constructor(
    private readonly controls: readonly HTMLElement[],
    /** Playing by touch or mouse: only what comes near the controls is meant for them. */
    private readonly byTouch: () => boolean,
  ) {
    const pointer = (e: PointerEvent) => {
      if (!this.byTouch() || this.near(e.clientX, e.clientY)) this.use();
    };
    window.addEventListener('pointerdown', pointer, { capture: true, passive: true });
    window.addEventListener('pointerdown', () => (this.byKey = false), { capture: true, passive: true });
    window.addEventListener('pointermove', pointer, { capture: true, passive: true });
    window.addEventListener('focusin', () => this.use());
    window.addEventListener('keydown', () => {
      this.byKey = true;
      this.use();
    }, true);
  }

  played(t = performance.now()): void {
    this.fade.played(t);
  }

  /** Every drawn frame. `tip`: a pointing fingertip on screen (CSS pixels), or null. */
  update(t: number, tip: { x: number; y: number } | null, needed: boolean): void {
    if (tip && this.near(tip.x, tip.y)) this.fade.used(t);
    const focused = document.activeElement;
    const keyboard = this.byKey && this.controls.some((c) => c.contains(focused));
    this.set(this.fade.update(t, needed || keyboard));
  }

  private use(): void {
    this.fade.used(performance.now());
    this.set(false);
  }

  private set(faded: boolean): void {
    document.documentElement.classList.toggle('controls-faded', faded);
  }

  private near(x: number, y: number): boolean {
    const now = performance.now();
    if (now - this.measuredAt > 500) {
      this.measuredAt = now;
      this.boxes = this.controls.filter((c) => !c.hidden).map((c) => c.getBoundingClientRect());
    }
    const d = FADE.nearPx;
    return this.boxes.some((b) => b.width > 0 && x > b.left - d && x < b.right + d && y > b.top - d && y < b.bottom + d);
  }
}
