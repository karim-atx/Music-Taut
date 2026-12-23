/** A player far from the camera gets a larger camera picture, and the usual one back when closer. Strings stay put. */
import { expect, test, type Page } from '@playwright/test';
import { OPEN_HAND } from '../helpers/synthetic';

type S = { mode: string; source: { width: number; height: number }; farSize: { size: string; note: string } | null; strings: { screen: { x: number; y: number }[] }[] };
type Hook = { state(): S; act(a: unknown): void; playHands(f: unknown): void; farLimits: Record<string, number> };
const state = (page: Page) => page.evaluate(() => (window as unknown as { __taut: Hook }).__taut.state());
const size = async (page: Page) => { const s = (await state(page)).source; return `${s.width}×${s.height}`; };

test('hands stay small: 1080p; closer: back to 720p; the string keeps its place', { tag: '@tracker' }, async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Chromium fake camera');
  test.setTimeout(120_000);
  // A test machine without a GPU shows few camera frames: the app would call the camera slow and lower it at the start.
  await page.setViewportSize({ width: 640, height: 360 });
  await page.addInitScript(() => {
    HTMLVideoElement.prototype.requestVideoFrameCallback = (f) => window.setTimeout(() => f(performance.now(), {} as VideoFrameCallbackMetadata), 25);
    HTMLVideoElement.prototype.cancelVideoFrameCallback = (h) => window.clearTimeout(h);
  });
  await page.goto('./?dev=1&tier=high');
  await page.getByRole('button', { name: 'Start camera' }).click();
  await expect.poll(async () => (await state(page)).mode, { timeout: 45_000 }).toBe('live');
  await page.evaluate(() => {
    const t = (window as unknown as { __taut: Hook }).__taut;
    Object.assign(t.farLimits, { minFps: 0, smallMs: 500, bigMs: 500 });
    t.act({ type: 'make', a: { x: -0.4, y: -0.2 }, b: { x: 0.4, y: 0.1 }, palm: 0.14, instrument: 'harp' });
  });
  await expect.poll(async () => (await state(page)).farSize?.size, { timeout: 30_000 }).toBe('usual');
  expect(await size(page)).toBe('1280×720');
  const before = (await state(page)).strings[0]!.screen;

  // One open hand, shrunk to a tenth of the picture; then at a normal size.
  const hand = OPEN_HAND;
  const show = (k: number) => page.evaluate(({ hand, k }) => {
    const ys = hand.landmarks.map((p) => p.y);
    const s = k / (Math.max(...ys) - Math.min(...ys));
    const landmarks = hand.landmarks.map((p) => ({ x: 0.5 + (p.x - hand.landmarks[0]!.x) * s, y: 0.7 + (p.y - hand.landmarks[0]!.y) * s, z: p.z * s }));
    (window as unknown as { __taut: Hook }).__taut.playHands([{ t: 0, hands: [{ ...hand, landmarks }] }]);
  }, { hand, k });
  await show(0.1);
  await expect.poll(() => size(page), { timeout: 30_000 }).toBe('1920×1080');
  await expect.poll(async () => (await state(page)).farSize?.size).toBe('large');
  const large = (await state(page)).strings[0]!.screen;
  for (const i of [0, 1]) {
    expect(large[i]!.x).toBeCloseTo(before[i]!.x, 0);
    expect(large[i]!.y).toBeCloseTo(before[i]!.y, 0);
  }
  await show(0.4);
  await expect.poll(() => size(page), { timeout: 30_000 }).toBe('1280×720');
  await expect.poll(async () => (await state(page)).farSize?.note).toBe('closer again');
});
