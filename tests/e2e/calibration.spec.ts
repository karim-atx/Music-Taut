/**
 * Pinch calibration in the browser (dev tools, live with the fake camera):
 * the card walks through its prompts and can be cancelled; a stored
 * calibration is loaded at start and "Reset calibration" removes it; broken
 * or blocked storage never stops the app. Also the side-on hint.
 */
import { expect, test, type Page } from '@playwright/test';
import { OPEN_HAND, pinching, recording, rotated } from '../helpers/synthetic';
import type { LandmarkFrame } from '../../src/tracking/types';

type S = { mode: string; calibrating: boolean; calibration: { shift: Record<string, number> } | null };
const state = (page: Page) => page.evaluate(() => (window as unknown as { __taut: { state(): S } }).__taut.state());

async function live(page: Page): Promise<void> {
  await page.goto('./?dev=1');
  await page.getByRole('button', { name: 'Start camera' }).click();
  await expect.poll(async () => (await state(page)).mode, { timeout: 60_000 }).toBe('live');
}

test('Calibrate pinch shows the prompts and Cancel ends it without saving', { tag: '@tracker' }, async ({ page }) => {
  await live(page);
  await expect(page.getByRole('button', { name: 'Reset calibration' })).toBeDisabled();
  await page.getByRole('button', { name: 'Calibrate pinch' }).click();
  const card = page.getByRole('region', { name: 'Pinch calibration' });
  await expect(card).toBeVisible();
  await expect(card.getByRole('heading')).toHaveText('Open your hand');
  await expect(card.getByRole('heading')).toHaveText('Pinch your index and hold', { timeout: 4000 });
  expect((await state(page)).calibrating).toBe(true);
  await card.getByRole('button', { name: 'Cancel' }).click();
  await expect(card).toBeHidden();
  const s = await state(page);
  expect(s.calibrating).toBe(false);
  expect(s.calibration).toBeNull();
});

test('a calibration with no hand in view saves nothing and says so', { tag: '@tracker' }, async ({ page }) => {
  await live(page);
  await page.getByRole('button', { name: 'Calibrate pinch' }).click();
  await expect(page.getByText('I could not see your hand well enough')).toBeVisible({ timeout: 15_000 });
  expect((await state(page)).calibration).toBeNull();
});

test('a stored calibration is loaded, and Reset calibration removes it', { tag: '@tracker' }, async ({ page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('seeded')) {
      localStorage.setItem('taut.pinchCalibration.v1', JSON.stringify({ version: 1, shift: { index: -0.1, middle: 0, ring: 0, pinky: 0 }, at: 1 }));
      sessionStorage.setItem('seeded', '1');
    }
  });
  await live(page);
  expect((await state(page)).calibration?.shift.index).toBeCloseTo(-0.1, 5);
  await page.getByRole('button', { name: 'Reset calibration' }).click();
  await expect(page.getByText('Pinch calibration reset')).toBeVisible();
  expect((await state(page)).calibration).toBeNull();
  await expect(page.getByRole('button', { name: 'Reset calibration' })).toBeDisabled();
});

test('blocked storage: the app still starts and calibration still runs', { tag: '@tracker' }, async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get() { throw new Error('blocked'); } });
  });
  await live(page);
  await page.getByRole('button', { name: 'Calibrate pinch' }).click();
  await expect(page.getByRole('region', { name: 'Pinch calibration' })).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();
  expect((await state(page)).calibration).toBeNull();
});

test('side-on near misses: "Turn your palm a little towards the camera" shows after 2 missed pinches', { tag: '@tracker' }, async ({ page }) => {
  // A side-on hand twice closes its thumb almost onto the index finger (8 mm short); the score rises
  // (to about 0.39 with the recognition-audit model, between the attempt level 0.3 and `on` 0.4) but no pinch starts.
  const aspect = 4 / 3; // the synthetic recording's 640×480 camera
  const open = rotated(OPEN_HAND, 60, aspect);
  const near = rotated(pinching(OPEN_HAND, 'index', 0.008), 60, aspect);
  const frames: LandmarkFrame[] = [];
  let t = 0;
  for (const [hand, ms] of [[open, 600], [near, 900], [open, 900], [near, 900], [open, 3000]] as const)
    for (const end = t + ms; t < end; t += 33) frames.push({ t, hands: [hand] });
  // Finger-pair mode: there the classifier decides every finger. In picker mode the index uses the distance rule
  // (Round 3), which counts a thumb 8 mm from the index as a pinch.
  await page.addInitScript(() => localStorage.setItem('taut.fingerMode', '1'));
  await page.goto('./?dev');
  await expect.poll(async () => (await page.evaluate(() => (window as unknown as { __taut: { state(): { trackerReady: boolean } } }).__taut.state())).trackerReady, { timeout: 30_000 }).toBe(true);
  await page.locator('#load-input').setInputFiles({ name: 'side.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(recording(frames))) });
  await expect(page.getByText('Turn your palm a little towards the camera')).toBeVisible({ timeout: 10_000 });
  const pinches = await page.evaluate(() => (window as unknown as { __taut: { state(): { pinches: { serial: number }[] } } }).__taut.state().pinches);
  expect(pinches.every((p) => p.serial === 0)).toBe(true);
});
