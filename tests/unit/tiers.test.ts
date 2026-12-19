/**
 * Capability tiers (src/tracking/tiers.ts, Round 3): the starting guess, the
 * first measurement, stepping down when detection slows (a phone heating up),
 * stepping back up, pressure, and a tier fixed with ?tier=.
 */
import { describe, expect, it } from 'vitest';
import { TIERS, TIER_CONFIG, TierController, initialTier, tierFor, tierFromParams, type Tier } from '../../src/tracking/tiers';

/** Feeds `ms` worker time at 15 results a second from `from` for `dur` ms; returns the changes. */
function feed(c: TierController, from: number, dur: number, ms: number | ((t: number) => number)) {
  const changes = [];
  for (let t = from; t < from + dur; t += 66) {
    const ch = c.add(t, typeof ms === 'function' ? ms(t) : ms);
    if (ch) changes.push({ ...ch, t });
  }
  return changes;
}

describe('starting tier', () => {
  it.each([
    [{ mobile: false, cores: 8, memoryGB: 8, delegate: 'GPU' }, 'high'],
    [{ mobile: false, cores: 4, delegate: 'GPU' }, 'medium'],
    [{ mobile: true, cores: 8, memoryGB: 6, delegate: 'GPU' }, 'medium'],
    [{ mobile: true, cores: 4, memoryGB: 2, delegate: 'GPU' }, 'low'],
    [{ mobile: false, cores: 16, delegate: 'CPU' }, 'low'],
    [{ mobile: false, cores: 16, renderer: 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)))' }, 'low'],
    [{ mobile: false }, 'high'],
  ] as const)('%j → %s', (d, want) => {
    expect(initialTier(d)).toBe(want);
  });

  it('worker time to tier: ≤ 25 high, ≤ 50 medium, more low', () => {
    expect([tierFor(17), tierFor(25), tierFor(40), tierFor(51), tierFor(80)]).toEqual(['high', 'high', 'medium', 'low', 'low']);
  });

  it('?tier= fixes it; anything else is ignored', () => {
    expect(tierFromParams(new URLSearchParams('tier=low'))).toBe('low');
    expect(tierFromParams(new URLSearchParams('tier=ultra'))).toBeNull();
    expect(tierFromParams(new URLSearchParams(''))).toBeNull();
  });
});

describe('tier controller', () => {
  it('the first measurement corrects the guess, both ways', () => {
    const fast = new TierController('medium');
    expect(feed(fast, 0, 6000, 18).map((c) => c.to)).toEqual(['high']);
    const slow = new TierController('high');
    expect(feed(slow, 0, 6000, 70).map((c) => c.to)).toEqual(['low']);
  });

  it('a phone heating up (worker 17 → 77 ms over a minute) steps down to low, one step at a time', () => {
    const c = new TierController('medium');
    const heat = (t: number) => (t < 20_000 ? 17 : t < 60_000 ? 17 + ((t - 20_000) / 40_000) * 60 : 77);
    const changes = feed(c, 0, 120_000, heat);
    expect(changes.map((x) => x.to)).toEqual(['high', 'medium', 'low']);
    for (let i = 1; i < changes.length; i++) expect(changes[i]!.t - changes[i - 1]!.t).toBeGreaterThanOrEqual(TIER_CONFIG.minDwellMs);
    expect(c.tier).toBe('low');
    expect(c.settings.drawFps).toBe(30);
    expect(c.settings.glow).toBe(false);
  });

  it('a short spike (a background tab, a garbage collection) does not step down', () => {
    const c = new TierController('high');
    feed(c, 0, 10_000, 18);
    expect(feed(c, 10_000, 1500, 90)).toEqual([]);
    expect(feed(c, 11_500, 10_000, 18)).toEqual([]);
    expect(c.tier).toBe('high');
  });

  it('cooled down: back up one step after a minute of fast frames, not sooner', () => {
    const c = new TierController('high');
    feed(c, 0, 6000, 70); // measured: low
    expect(c.tier).toBe('low');
    expect(feed(c, 6000, 30_000, 12)).toEqual([]);
    const up = feed(c, 36_000, 60_000, 12);
    expect(up.map((x) => x.to)).toEqual(['medium']);
    expect(up[0]!.t - 6000).toBeGreaterThanOrEqual(TIER_CONFIG.upAfterMs);
  });

  it('serious pressure steps down one, critical to low; nominal does nothing', () => {
    const c = new TierController('high');
    feed(c, 0, 6000, 18);
    expect(c.pressure(20_000, 'nominal')).toBeNull();
    expect(c.pressure(20_000, 'serious')?.to).toBe('medium');
    expect(c.pressure(25_000, 'critical')).toBeNull(); // too soon after the last change
    expect(c.pressure(31_000, 'critical')?.to).toBe('low');
  });

  it('a fixed tier (?tier=) never changes', () => {
    const c = new TierController('high', TIER_CONFIG, true);
    expect(feed(c, 0, 60_000, 90)).toEqual([]);
    expect(c.pressure(30_000, 'critical')).toBeNull();
    expect(c.tier).toBe('high');
  });

  it('lower tiers do less: camera, pose, frame rate, glow', () => {
    const t = (x: Tier) => TIERS[x];
    expect(t('low').camera).toBe('vga');
    expect(t('low').poseSearchMs).toBeGreaterThan(t('high').poseSearchMs);
    expect(t('low').drawFps).toBeLessThan(t('high').drawFps);
    expect(t('high').glow && !t('low').glow).toBe(true);
  });
});
