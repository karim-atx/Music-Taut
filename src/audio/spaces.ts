/**
 * What the strings sound in, chosen in Settings: the small room they always had, a concert hall (mixer.ts's room, larger
 * and longer), or an echo. Pure.
 */
export const SPACES = [
  { id: 'room', name: 'Room', hint: 'Close and dry' },
  { id: 'hall', name: 'Hall', hint: 'Notes hang in the air' },
  { id: 'echo', name: 'Echo', hint: 'Notes come back, softer each time' },
] as const;

export type SpaceId = (typeof SPACES)[number]['id'];
export const DEFAULT_SPACE: SpaceId = 'room';
export const isSpaceId = (x: unknown): x is SpaceId => SPACES.some((s) => s.id === x);

export const SPACE = {
  /** `send`: against what goes into the small room. */
  hall: { seconds: 2.8, size: 2.1, preMs: 22, send: 1.5 },
  /** The first repeat comes after `seconds`; each one is `feedback` as loud as the one before. */
  echo: { seconds: 0.36, feedback: 0.42, send: 2.6 },
};

/** Repeats that go from side to side and get darker, like a tape echo. Stops working once they are gone. */
export class Echo {
  private readonly left: Float32Array;
  private readonly right: Float32Array;
  private at = 0;
  private lpL = 0;
  private lpR = 0;
  private hp = 0;
  private readonly k: number;
  private readonly hpK: number;
  private quiet = Infinity;
  private readonly tail: number;

  constructor(sr: number) {
    const n = Math.round(SPACE.echo.seconds * sr);
    this.left = new Float32Array(n);
    this.right = new Float32Array(n);
    this.k = 1 - Math.exp((-2 * Math.PI * 2800) / sr);
    this.hpK = 1 - Math.exp((-2 * Math.PI * 140) / sr);
    this.tail = Math.round(12 * n);
  }

  /** Adds the repeats of `send` into the stereo pair. */
  run(send: Float32Array, left: Float32Array, right: Float32Array, n: number): void {
    let peak = 0;
    for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(send[i]!));
    if (peak > 1e-6) this.quiet = 0;
    else if (this.quiet > this.tail) return;
    this.quiet += n;
    const { left: a, right: b, k } = this;
    for (let i = 0; i < n; i++) {
      const s = send[i]!;
      this.hp += this.hpK * (s - this.hp);
      this.lpL += k * (a[this.at]! - this.lpL);
      this.lpR += k * (b[this.at]! - this.lpR);
      left[i]! += this.lpL + 0.3 * this.lpR;
      right[i]! += this.lpR + 0.3 * this.lpL;
      a[this.at] = s - this.hp + SPACE.echo.feedback * this.lpR;
      b[this.at] = SPACE.echo.feedback * this.lpL;
      this.at = this.at + 1 === a.length ? 0 : this.at + 1;
    }
  }
}
