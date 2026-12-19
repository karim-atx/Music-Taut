/**
 * Capability tiers (src/tracking/tiers.ts, Round 3, reworked after QA round
 * 2): the starting guess, the first measurement with a hand in view, stepping
 * down when the same hand count gets slower (a phone heating up) and not
 * when hands come into view, stepping back up, pressure, and ?tier=.
 */
import { describe, expect, it } from 'vitest';
import { TIERS, TIER_CONFIG, TierController, initialTier, tierFor, tierFromParams, type Tier } from '../../src/tracking/tiers';

type Ms = number | ((t: number) => number);
/** Feeds worker times at 15 results a second from `from` for `dur` ms, with `hands` in view; returns the changes. */
function feed(c: TierController, from: number, dur: number, ms: Ms, hands: number | ((t: number) => number) = 1) {
  const changes = [];
  for (let t = from; t < from + dur; t += 66) {
    const ch = c.add(t, typeof ms === 'function' ? ms(t) : ms, typeof hands === 'function' ? hands(t) : hands);
    if (ch) changes.push({ ...ch, t });
  }
  return changes;
}

describe('starting tier', () => {
  it.each([
    [{ mobile: false, cores: 8, memoryGB: 8, delegate: 'GPU' }, 'high'],
    [{ mobile: false, cores: 4, delegate: 'GPU' }, 'high'],
    [{ mobile: false, cores: 2, delegate: 'GPU' }, 'medium'],
    [{ mobile: true, cores: 8, memoryGB: 6, delegate: 'GPU' }, 'medium'],
    // Safari reports 4 cores on every iPhone: that alone is not "weak".
    [{ mobile: true, cores: 4, delegate: 'GPU' }, 'medium'],
    [{ mobile: true, cores: 4, memoryGB: 2, delegate: 'GPU' }, 'low'],
    [{ mobile: false, cores: 16, delegate: 'CPU' }, 'low'],
    [{ mobile: false, cores: 16, renderer: 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)))' }, 'low'],
    [{ mobile: false }, 'high'],
  ] as const)('%j → %s', (d, want) => {
    expect(initialTier(d)).toBe(want);
  });

  it('worker time with a hand in view to tier: ≤ 40 high, ≤ 80 medium, more low', () => {
    expect([tierFor(17), tierFor(40), tierFor(55), tierFor(80), tierFor(120)]).toEqual(['high', 'high', 'medium', 'medium', 'low']);
  });

  it('?tier= fixes it; anything else is ignored', () => {
    expect(tierFromParams(new URLSearchParams('tier=low'))).toBe('low');
    expect(tierFromParams(new URLSearchParams('tier=ultra'))).toBeNull();
    expect(tierFromParams(new URLSearchParams(''))).toBeNull();
  });
});

describe('tier controller', () => {
  it('waits for a hand in view: no-hand frames (cheaper) never set the tier', () => {
    const c = new TierController('medium');
    expect(feed(c, 0, 20_000, 13, 0)).toEqual([]);
    expect(c.tier).toBe('medium');
    // A phone with one hand at 37 ms: high.
    expect(feed(c, 20_000, 3000, 37).map((x) => x.to)).toEqual(['high']);
  });

  it('the first measurement corrects the guess, both ways', () => {
    const fast = new TierController('medium');
    expect(feed(fast, 0, 3000, 18).map((c) => c.to)).toEqual(['high']);
    const slow = new TierController('high');
    expect(feed(slow, 0, 3000, 130).map((c) => c.to)).toEqual(['low']);
  });

  it('a laptop: hands coming into view (26 → 55 → 70 ms) is not a slowdown', () => {
    const c = new TierController('high');
    const hands = (t: number) => (t < 10_000 ? 0 : t < 40_000 ? 1 : 2);
    const ms = (t: number) => (t < 10_000 ? 26 : t < 40_000 ? 55 : 70);
    const changes = feed(c, 0, 120_000, ms, hands);
    expect(changes.map((x) => x.to)).toEqual(['medium']); // the first measurement, with one hand
    expect(c.tier).toBe('medium');
  });

  it('a phone heating up (one hand, 37 → 80 ms over a minute) steps down to low, one step at a time', () => {
    const c = new TierController('medium');
    const heat = (t: number) => (t < 30_000 ? 37 : t < 90_000 ? 37 + ((t - 30_000) / 60_000) * 43 : 80);
    const changes = feed(c, 0, 150_000, heat);
    expect(changes.map((x) => x.to)).toEqual(['high', 'medium', 'low']);
    for (let i = 1; i < changes.length; i++) expect(changes[i]!.t - changes[i - 1]!.t).toBeGreaterThanOrEqual(TIER_CONFIG.minDwellMs);
    expect(c.tier).toBe('low');
    expect(c.settings.drawFps).toBe(30);
    expect(c.settings.glow).toBe(false);
  });

  it('a short spike (a background tab, a garbage collection) does not step down', () => {
    const c = new TierController('high');
    feed(c, 0, 30_000, 18);
    expect(feed(c, 30_000, 1500, 90)).toEqual([]);
    expect(feed(c, 31_500, 10_000, 18)).toEqual([]);
    expect(c.tier).toBe('high');
  });

  it('cooled down: back up after a minute near its starting speed, never above the measured tier', () => {
    const c = new TierController('high');
    feed(c, 0, 30_000, 30); // reference 30 ms: high
    const hot = feed(c, 30_000, 30_000, 60);
    expect(hot.map((x) => x.to)).toEqual(['medium', 'low']);
    expect(feed(c, 60_000, 30_000, 30)).toEqual([]);
    const up = feed(c, 90_000, 120_000, 30);
    expect(up.map((x) => x.to)).toEqual(['medium', 'high']);
    expect(feed(c, 210_000, 120_000, 20)).toEqual([]);
    expect(c.tier).toBe('high');
  });

  it('serious pressure steps down one, critical to low, and both block stepping up', () => {
    const c = new TierController('high');
    feed(c, 0, 3000, 18);
    expect(c.pressure(20_000, 'nominal')).toBeNull();
    expect(c.pressure(20_000, 'serious')?.to).toBe('medium');
    expect(c.pressure(25_000, 'critical')).toBeNull(); // too soon after the last change
    expect(c.pressure(31_000, 'critical')?.to).toBe('low');
    expect(feed(c, 31_000, 120_000, 18)).toEqual([]);
  });

  it('pressure reported before the first measurement is applied when it settles', () => {
    const c = new TierController('high');
    expect(c.pressure(100, 'serious')).toBeNull();
    expect(feed(c, 0, 3000, 18).map((x) => x.to)).toEqual(['medium']);
  });

  it('a fixed tier (?tier=) never changes', () => {
    const c = new TierController('high', TIER_CONFIG, true);
    expect(feed(c, 0, 60_000, 90)).toEqual([]);
    expect(c.pressure(30_000, 'critical')).toBeNull();
    expect(c.tier).toBe('high');
  });

  it('lower tiers do less: pose, frame rate, glow; no tier changes the camera', () => {
    const t = (x: Tier) => TIERS[x];
    expect(t('medium').poseCensusMs).toBeGreaterThan(t('high').poseCensusMs);
    expect(t('low').poseSearchMs).toBeGreaterThan(t('medium').poseSearchMs);
    expect(t('low').drawFps).toBeLessThan(t('high').drawFps);
    expect(t('high').glow && !t('low').glow).toBe(true);
    for (const x of ['high', 'medium', 'low'] as const) expect('camera' in t(x)).toBe(false);
  });
});
