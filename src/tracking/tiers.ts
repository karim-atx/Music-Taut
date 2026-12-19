/**
 * Capability tiers (Round 3, QA-1 F7 and "Tiers"): how much work this device
 * can do while keeping hand tracking smooth, chosen at start from what the
 * browser says about the device, then corrected while playing from how long
 * the detection worker takes per frame (and, where the browser has it, the
 * Compute Pressure API). Replaces AdaptiveResolution, which looked at the
 * wrong number: on the phone the slowdown after a minute is the GPU heating
 * up (worker 17 → 77 ms per frame), and it stepped down once, for good.
 *
 * Pure logic: no DOM, no timers. main.ts feeds it and applies the settings.
 *
 * - high: worker ≤ 25 ms a frame (desktop GPU, recent phones when cool);
 * - medium: 25–50 ms;
 * - low: over 50 ms, a hot phone, the CPU delegate, or a software renderer.
 *
 * Steps down when the median worker time over the last `windowMs` is over the
 * tier's budget × `downFactor`, or the browser reports serious pressure; steps
 * up after `upAfterMs` at a tier with the median well inside the higher
 * tier's budget. One step at a time, never sooner than `minDwellMs` apart.
 */
import type { OneEuroParams } from './config';

export type Tier = 'high' | 'medium' | 'low';
export const TIER_ORDER: readonly Tier[] = ['high', 'medium', 'low'];

export interface TierSettings {
  /** Worker time per frame this tier is for, ms (median). */
  budgetMs: number;
  /** Camera size: 1280×720 where the camera keeps its frame rate, or 640×480. */
  camera: 'hd' | 'vga';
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
  high: { budgetMs: 25, camera: 'hd', poseSearchMs: 250, poseCensusMs: 1000, oneEuro: { minCutoff: 1.5, beta: 20, dCutoff: 1 }, drawFps: 60, glow: true },
  medium: { budgetMs: 50, camera: 'hd', poseSearchMs: 1000, poseCensusMs: 2000, oneEuro: { minCutoff: 1.5, beta: 20, dCutoff: 1 }, drawFps: 60, glow: true },
  low: { budgetMs: Infinity, camera: 'vga', poseSearchMs: 4000, poseCensusMs: 4000, oneEuro: { minCutoff: 1.5, beta: 30, dCutoff: 1 }, drawFps: 30, glow: false },
};

export interface DeviceInfo {
  /** navigator.hardwareConcurrency */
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

/** The tier to start at, from what the browser says (corrected by measurement within seconds). */
export function initialTier(d: DeviceInfo): Tier {
  if (d.delegate === 'CPU' || (d.renderer && SOFTWARE.test(d.renderer))) return 'low';
  const weak = (d.cores !== undefined && d.cores <= 4) || (d.memoryGB !== undefined && d.memoryGB <= 3);
  if (d.mobile) return weak ? 'low' : 'medium';
  return weak ? 'medium' : 'high';
}

export interface TierConfig {
  /** Median over this window, ms. */
  windowMs: number;
  /** At least this many samples in the window before deciding. */
  minSamples: number;
  /** Step down when the median is over budget × this. */
  downFactor: number;
  /** Step up when the median has been under the higher tier's budget × this … */
  upFactor: number;
  /** … for this long at the current tier, ms. */
  upAfterMs: number;
  /** No two changes closer than this, ms. */
  minDwellMs: number;
  /** The first measurement (after `settleMs` of results) may set the tier directly, up or down. */
  settleMs: number;
}

export const TIER_CONFIG: TierConfig = { windowMs: 5000, minSamples: 20, downFactor: 1.5, upFactor: 0.6, upAfterMs: 60_000, minDwellMs: 10_000, settleMs: 4000 };

export type Pressure = 'nominal' | 'fair' | 'serious' | 'critical';

export interface TierChange {
  from: Tier;
  to: Tier;
  why: string;
}

/** The tier a median worker time belongs to. */
export function tierFor(medianMs: number): Tier {
  if (medianMs <= TIERS.high.budgetMs) return 'high';
  if (medianMs <= TIERS.medium.budgetMs) return 'medium';
  return 'low';
}

export class TierController {
  private samples: { t: number; ms: number }[] = [];
  private changedAt = -Infinity;
  private settled = false;
  private firstAt: number | null = null;
  private pressureNow: Pressure = 'nominal';
  /** Since when the median has been low enough to step up. */
  private upOkSince: number | null = null;

  constructor(
    private current: Tier,
    private readonly cfg: TierConfig = TIER_CONFIG,
    /** Fixed by the user (?tier=): never changes. */
    private readonly fixed = false,
  ) {}

  get tier(): Tier {
    return this.current;
  }

  get settings(): TierSettings {
    return TIERS[this.current];
  }

  /** The median worker time over the window, or NaN. */
  get medianMs(): number {
    if (!this.samples.length) return NaN;
    const s = this.samples.map((x) => x.ms).sort((a, b) => a - b);
    return s[s.length >> 1]!;
  }

  /** One processed frame: the worker's time for it. Returns a change, or null. */
  add(t: number, workerMs: number): TierChange | null {
    this.firstAt ??= t;
    this.samples.push({ t, ms: workerMs });
    while (this.samples.length && this.samples[0]!.t < t - this.cfg.windowMs) this.samples.shift();
    if (this.fixed || this.samples.length < this.cfg.minSamples) return null;
    const m = this.medianMs;
    if (!this.settled && t - this.firstAt >= this.cfg.settleMs) {
      this.settled = true;
      // Measured: trust it over the guess, both ways (a strong laptop guessed medium, a weak phone guessed medium).
      const want = tierFor(m);
      if (want !== this.current) return this.change(t, want, `measured ${Math.round(m)} ms a frame`);
      return null;
    }
    if (!this.settled) return null;
    if (t - this.changedAt < this.cfg.minDwellMs) return null;
    const i = TIER_ORDER.indexOf(this.current);
    const budget = TIERS[this.current].budgetMs;
    if (i < TIER_ORDER.length - 1 && m > budget * this.cfg.downFactor) {
      return this.change(t, TIER_ORDER[i + 1]!, `slow: ${Math.round(m)} ms a frame (budget ${budget})`);
    }
    if (i > 0 && this.pressureNow !== 'serious' && this.pressureNow !== 'critical') {
      const higher = TIER_ORDER[i - 1]!;
      if (m <= TIERS[higher].budgetMs * this.cfg.upFactor) {
        this.upOkSince ??= t;
        if (t - this.upOkSince >= this.cfg.upAfterMs && t - this.changedAt >= this.cfg.upAfterMs) {
          return this.change(t, higher, `fast again: ${Math.round(m)} ms a frame`);
        }
      } else this.upOkSince = null;
    }
    return null;
  }

  /** The Compute Pressure API's state (Chrome desktop). Serious steps down one, critical to low. */
  pressure(t: number, state: Pressure): TierChange | null {
    this.pressureNow = state;
    if (this.fixed || (state !== 'serious' && state !== 'critical')) return null;
    if (this.current === 'low' || t - this.changedAt < this.cfg.minDwellMs) return null;
    const to: Tier = state === 'critical' ? 'low' : TIER_ORDER[TIER_ORDER.indexOf(this.current) + 1]!;
    return this.change(t, to, `the device reports ${state} pressure`);
  }

  private change(t: number, to: Tier, why: string): TierChange {
    const from = this.current;
    this.current = to;
    this.changedAt = t;
    this.upOkSince = null;
    // A fresh window: the old samples belong to the old settings.
    this.samples = [];
    return { from, to, why };
  }
}

/** `?tier=high|medium|low` fixes the tier (for testing); anything else: null. */
export function tierFromParams(params: URLSearchParams): Tier | null {
  const v = params.get('tier');
  return v === 'high' || v === 'medium' || v === 'low' ? v : null;
}
