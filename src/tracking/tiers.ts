/**
 * Capability tiers (Round 3, QA-1 F7 and "Tiers"; reworked after QA round 2,
 * docs/history/qa/round2-vision-devices.md findings 1–2): how much side work this
 * device can afford while hand tracking stays smooth. Chosen at start from
 * what the browser says, set by the first measurement with a hand in view,
 * then stepped down when the device slows down (heat) and back up when it
 * recovers. Pure logic: no DOM, no timers; main.ts feeds it and applies it.
 *
 * Detection time depends mostly on how many hands are in view (laptop: no
 * hand 26 ms, one 55 ms, two 70 ms), so the controller compares like with
 * like: each hand count (1, or 2 and more) gets its own reference, the median
 * of its first results; a slowdown is that count's recent median at
 * `downFactor` × its reference. Frames with no hand never step down.
 *
 * The camera size is not a lever: MediaPipe shrinks every frame to 192–224
 * pixels, so a smaller camera image saves nothing (QA-1 F7) and costs far
 * play.
 */
import type { OneEuroParams } from './config';

export type Tier = 'high' | 'medium' | 'low';
export const TIER_ORDER: readonly Tier[] = ['high', 'medium', 'low'];

export interface TierSettings {
  /** Median worker time per frame with a hand in view that the first measurement places in this tier, ms. */
  budgetMs: number;
  /** Pose timing floors (TRACKING.poseSearchMs / poseCensusMs are at least these). */
  poseSearchMs: number;
  poseCensusMs: number;
  /** Display filter for the `new` profile: fewer detections per second need a quicker filter. */
  oneEuro: OneEuroParams;
  /** Screen frames per second at most (phones and tablets only: there drawing shares a small GPU with detection). */
  drawFps: number;
  /** Bloom and glow layers on the strings (phones and tablets only: shadow blur is costly there). */
  glow: boolean;
}

export const TIERS: Record<Tier, TierSettings> = {
  high: { budgetMs: 40, poseSearchMs: 250, poseCensusMs: 1000, oneEuro: { minCutoff: 1.5, beta: 20, dCutoff: 1 }, drawFps: 60, glow: true },
  medium: { budgetMs: 80, poseSearchMs: 2000, poseCensusMs: 4000, oneEuro: { minCutoff: 1.5, beta: 20, dCutoff: 1 }, drawFps: 60, glow: true },
  low: { budgetMs: Infinity, poseSearchMs: 4000, poseCensusMs: 8000, oneEuro: { minCutoff: 1.5, beta: 30, dCutoff: 1 }, drawFps: 30, glow: false },
};

export interface DeviceInfo {
  /** navigator.hardwareConcurrency (Safari reports 4 on any device with fewer than 8 cores). */
  cores?: number;
  /** navigator.deviceMemory (GB; Chrome only, capped at 8) */
  memoryGB?: number;
  /** A phone or tablet. */
  mobile: boolean;
  /** WebGL renderer string, where the browser gives it. */
  renderer?: string;
  /** MediaPipe delegate that runs detection. */
  delegate?: 'GPU' | 'CPU';
}

/** Software GPUs: detection on them is as slow as the CPU delegate. */
const SOFTWARE = /swiftshader|llvmpipe|softpipe|software|microsoft basic render/i;

/** The tier to start at, from what the browser says (the first measurement with a hand in view corrects it). */
export function initialTier(d: DeviceInfo): Tier {
  if (d.delegate === 'CPU' || (d.renderer && SOFTWARE.test(d.renderer))) return 'low';
  // Few cores alone says little (every iPhone reports 4); little memory says more.
  const weak = d.memoryGB !== undefined && d.memoryGB <= 3;
  if (d.mobile) return weak ? 'low' : 'medium';
  return weak || (d.cores !== undefined && d.cores <= 2) ? 'medium' : 'high';
}

export interface TierConfig {
  /** Recent median over this window, ms. */
  windowMs: number;
  /** At least this many results of a hand count before its median is used. */
  minSamples: number;
  /** A hand count's reference: the median of its first results, over at most this many results … */
  refSamples: number;
  /** … or this long from its first result, ms. */
  refMs: number;
  /** Step down when a hand count's recent median reaches its reference × this. */
  downFactor: number;
  /** Step up when every hand count's recent median has stayed under its reference × this … */
  upFactor: number;
  /** … for this long, ms. Never above the tier the first measurement chose. */
  upAfterMs: number;
  /** No two changes closer than this, ms. */
  minDwellMs: number;
}

export const TIER_CONFIG: TierConfig = { windowMs: 5000, minSamples: 20, refSamples: 60, refMs: 30_000, downFactor: 1.5, upFactor: 1.2, upAfterMs: 60_000, minDwellMs: 10_000 };

export type Pressure = 'nominal' | 'fair' | 'serious' | 'critical';

export interface TierChange {
  from: Tier;
  to: Tier;
  why: string;
}

/** The tier a median worker time with a hand in view belongs to (the first measurement). */
export function tierFor(medianMs: number): Tier {
  if (medianMs <= TIERS.high.budgetMs) return 'high';
  if (medianMs <= TIERS.medium.budgetMs) return 'medium';
  return 'low';
}

const median = (xs: readonly number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s[s.length >> 1]!;
};

/** Hand-count bucket: 0, 1, or 2 and more. */
const bucketOf = (hands: number): 0 | 1 | 2 => (hands <= 0 ? 0 : hands === 1 ? 1 : 2);

export class TierController {
  private samples: { t: number; ms: number; b: 0 | 1 | 2 }[] = [];
  private refs: { first: number; ms: number[]; value: number | null }[] = [
    { first: NaN, ms: [], value: null },
    { first: NaN, ms: [], value: null },
    { first: NaN, ms: [], value: null },
  ];
  private changedAt = -Infinity;
  private settled = false;
  /** The tier the first measurement chose: stepping up never goes above it. */
  private ceiling: Tier;
  private pressureNow: Pressure = 'nominal';
  /** Since when every hand count has been back near its reference. */
  private upOkSince: number | null = null;

  constructor(
    private current: Tier,
    private readonly cfg: TierConfig = TIER_CONFIG,
    /** Fixed by the user (?tier=): never changes. */
    private readonly fixed = false,
  ) {
    this.ceiling = current;
  }

  get tier(): Tier {
    return this.current;
  }

  get settings(): TierSettings {
    return TIERS[this.current];
  }

  /** The recent median worker time with a hand in view, or NaN. */
  get medianMs(): number {
    const xs = this.samples.filter((x) => x.b > 0).map((x) => x.ms);
    return xs.length ? median(xs) : NaN;
  }

  /** One processed frame: the worker's time for it and the hands found. Returns a change, or null. */
  add(t: number, workerMs: number, hands: number): TierChange | null {
    const b = bucketOf(hands);
    this.samples.push({ t, ms: workerMs, b });
    while (this.samples.length && this.samples[0]!.t < t - this.cfg.windowMs) this.samples.shift();
    const ref = this.refs[b]!;
    if (ref.value === null) {
      if (Number.isNaN(ref.first)) ref.first = t;
      ref.ms.push(workerMs);
      if (ref.ms.length >= this.cfg.refSamples || (ref.ms.length >= this.cfg.minSamples && t - ref.first >= this.cfg.refMs)) {
        ref.value = median(ref.ms);
        ref.ms = [];
      }
    }
    if (this.fixed) return null;
    if (!this.settled) {
      // The first measurement with a hand in view sets the tier, both ways (a weak guess, a strong laptop).
      const withHands = [...this.refs[1]!.ms, ...this.refs[2]!.ms];
      const known = [this.refs[1]!.value, this.refs[2]!.value].filter((v): v is number => v !== null);
      if (known.length === 0 && withHands.length < this.cfg.minSamples) return null;
      this.settled = true;
      const m = known.length ? Math.min(...known) : median(withHands);
      let want = tierFor(m);
      if (this.pressureNow === 'critical') want = 'low';
      else if (this.pressureNow === 'serious' && want !== 'low') want = TIER_ORDER[TIER_ORDER.indexOf(want) + 1]!;
      this.ceiling = tierFor(m);
      if (want !== this.current) return this.change(t, want, `measured ${Math.round(m)} ms a frame with a hand in view`);
      return null;
    }
    if (t - this.changedAt < this.cfg.minDwellMs) return null;
    const i = TIER_ORDER.indexOf(this.current);
    // Slower than its own start, for the same hand count: the device is heating up (or busy).
    let near = true;
    for (const k of [1, 2] as const) {
      const r = this.refs[k]!.value;
      const recent = this.samples.filter((x) => x.b === k).map((x) => x.ms);
      if (r === null || recent.length < this.cfg.minSamples) continue;
      const m = median(recent);
      if (i < TIER_ORDER.length - 1 && m >= r * this.cfg.downFactor) {
        return this.change(t, TIER_ORDER[i + 1]!, `slower: ${Math.round(m)} ms a frame with ${k === 1 ? '1 hand' : '2 hands'}, against ${Math.round(r)} at the start`);
      }
      if (m > r * this.cfg.upFactor) near = false;
    }
    const ceilingIndex = TIER_ORDER.indexOf(this.ceiling);
    if (i > ceilingIndex && near && this.pressureNow !== 'serious' && this.pressureNow !== 'critical') {
      this.upOkSince ??= t;
      if (t - this.upOkSince >= this.cfg.upAfterMs) return this.change(t, TIER_ORDER[i - 1]!, 'back to its starting speed');
    } else this.upOkSince = null;
    return null;
  }

  /** The Compute Pressure API's state (Chrome desktop). Serious steps down one, critical to low; both block stepping up. */
  pressure(t: number, state: Pressure): TierChange | null {
    this.pressureNow = state;
    if (state === 'serious' || state === 'critical') this.upOkSince = null;
    // Before the first measurement, the settling step applies it.
    if (this.fixed || !this.settled || (state !== 'serious' && state !== 'critical')) return null;
    if (this.current === 'low' || t - this.changedAt < this.cfg.minDwellMs) return null;
    const to: Tier = state === 'critical' ? 'low' : TIER_ORDER[TIER_ORDER.indexOf(this.current) + 1]!;
    return this.change(t, to, `the device reports ${state} pressure`);
  }

  private change(t: number, to: Tier, why: string): TierChange {
    const from = this.current;
    this.current = to;
    this.changedAt = t;
    this.upOkSince = null;
    // A fresh window: the old results belong to the old settings. The references stay (the device's own speed).
    this.samples = [];
    return { from, to, why };
  }
}

/** `?tier=high|medium|low` fixes the tier (for testing); anything else: null. */
export function tierFromParams(params: URLSearchParams): Tier | null {
  const v = params.get('tier');
  return v === 'high' || v === 'medium' || v === 'low' ? v : null;
}
