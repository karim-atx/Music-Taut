/**
 * Pointing, far-away hints and tracking settings in the browser:
 * - a replayed point-and-flick recording shows the pick dot and makes no pinch;
 * - a replay where the pose tracker sees a body but no hands shows
 *   "Come a bit closer", and the readout shows each hand's size;
 * - live (fake camera): one person, so the tracker follows 2 hands.
 */
import { expect, test, type Page } from '@playwright/test';
import { OPEN_HAND, placed, recording } from '../helpers/synthetic';
import type { LandmarkFrame } from '../../src/tracking/types';
import { fixtureText } from '../helpers/fixtures';

type S = {
  trackerReady: boolean;
  mode: string;
  maxHands: number | null;
  farHint: boolean;
  pinchFeedback: { pickDotsSeen: number; pickDots: number };
  pinches: { finger: string | null; serial: number; pointing: boolean }[];
};
const state = (page: Page) => page.evaluate(() => (window as unknown as { __taut: { state(): S } }).__taut.state());

async function replay(page: Page, name: string, json: string): Promise<void> {
  await page.goto('./?dev');
  await expect.poll(async () => (await state(page)).trackerReady, { timeout: 30_000 }).toBe(true);
  await page.locator('#load-input').setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from(json) });
  await expect(page.locator('#dev-status')).toContainText(`Replaying ${name}`);
}

test('pointing: the pick dot shows on the fingertip and no pinch is made (flick-fast.json)', { tag: '@tracker' }, async ({ page }) => {
  await replay(page, 'flick-fast.json', fixtureText('recordings/flick-fast'));
  await expect.poll(async () => (await state(page)).pinchFeedback.pickDotsSeen, { timeout: 8000 }).toBeGreaterThan(5);
  // Play a while longer: still no pinch at all.
  await page.waitForTimeout(1500);
  const s = await state(page);
  expect(s.pinches.every((p) => p.serial === 0)).toBe(true);
});

test('too far away: "Come a bit closer" shows when a body is seen without hands; the readout shows hand sizes', { tag: '@tracker' }, async ({ page }) => {
  const body = { wrists: [{ x: 0.45, y: 0.6 }, { x: 0.55, y: 0.6 }], centre: { x: 0.5, y: 0.45 }, box: { x0: 0.42, y0: 0.35, x1: 0.58, y1: 0.9 }, shoulderWidth: 0.07 };
  const frames: LandmarkFrame[] = [];
  // 1 s with one hand (its size shows in the readout), then 4 s of a far-away body and no hands.
  for (let t = 0; t < 1000; t += 33) frames.push({ t, hands: [placed(OPEN_HAND, 0.5, 0.7, 0.6)] });
  for (let t = 1000; t < 5000; t += 33) frames.push(t % 330 < 33 ? { t, hands: [], poses: [body] } : { t, hands: [] });
  await replay(page, 'far.json', JSON.stringify(recording(frames)));
  await expect(page.locator('#debug-readout')).toContainText(/size A \d+%/);
  await expect(page.getByText('Come a bit closer')).toBeVisible({ timeout: 6000 });
  expect((await state(page)).farHint).toBe(true);
});

test('live, one person: the tracker follows 2 hands (so it can skip its palm detector)', { tag: '@tracker' }, async ({ page }) => {
  await page.goto('./?dev=1');
  await page.getByRole('button', { name: 'Start camera' }).click();
  await expect.poll(async () => (await state(page)).mode, { timeout: 60_000 }).toBe('live');
  // A few pose results later (none sees a second body), it is still 2.
  await page.waitForTimeout(2500);
  expect((await state(page)).maxHands).toBe(2);
});

test('far-hands zoom path runs in the worker without errors (?zoom=1 forces a centre crop)', { tag: '@tracker' }, async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'warning' || m.type() === 'error') if (/hand detection failed|zoom|crop/i.test(m.text())) errors.push(m.text());
  });
  await page.goto('./?dev=1&zoom=1');
  await page.getByRole('button', { name: 'Start camera' }).click();
  await expect.poll(async () => (await state(page)).mode, { timeout: 60_000 }).toBe('live');
  await expect.poll(async () => (await page.evaluate(() => (window as unknown as { __taut: { state(): { zoom: unknown } } }).__taut.state().zoom)) !== null, { timeout: 20_000 }).toBe(true);
  await expect(page.locator('#debug-readout')).toContainText(/zoom \d+%/, { timeout: 10_000 });
  // Frames keep coming while zoomed (the crop tracker loaded and ran).
  const fps = await page.evaluate(() => (window as unknown as { __taut: { state(): { fps: number } } }).__taut.state().fps);
  expect(fps).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('switching the tracker to 6 hands and back while live keeps detection running', { tag: '@tracker' }, async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (/could not change|hand detection failed/i.test(m.text())) errors.push(m.text());
  });
  await page.goto('./?dev=1');
  await page.getByRole('button', { name: 'Start camera' }).click();
  await expect.poll(async () => (await state(page)).mode, { timeout: 60_000 }).toBe('live');
  type Hook = { __taut: { setMaxHands(n: number): void; state(): { maxHands: number; fps: number; replayFrameIndex: number } } };
  // Set and read in one go: with one person in view the app asks for 2 hands again at its next result.
  expect(await page.evaluate(() => {
    const t = (window as unknown as Hook).__taut;
    t.setMaxHands(6);
    return t.state().maxHands;
  })).toBe(6);
  await page.waitForTimeout(3000);
  await page.evaluate(() => (window as unknown as Hook).__taut.setMaxHands(2));
  await page.waitForTimeout(3000);
  expect(await page.evaluate(() => (window as unknown as Hook).__taut.state().fps)).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});
