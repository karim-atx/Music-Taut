/**
 * "Teach Taut your pinch" (Settings, live with the fake camera): the card says what will happen, walks through its
 * prompts and can be cancelled; a stored calibration is loaded at start and "Forget my pinch" removes it; blocked
 * storage never stops the app. Also the side-on hint.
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

/** Settings, then the card. */
async function teach(page: Page) {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Teach Taut your pinch' }).click();
  await expect(page.locator('#settings-panel')).toBeHidden();
  return page.getByRole('region', { name: 'Teach Taut your pinch' });
}

test('Teach Taut your pinch waits for Start, shows the prompts and Cancel ends it without saving', { tag: '@tracker' }, async ({ page }) => {
  await live(page);
  const card = await teach(page);
  await expect(page.locator('#reset-calibration-button')).toBeHidden();
  await expect(card).toContainText('It stays on this device');
  await card.getByRole('button', { name: 'Start' }).click();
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
  await (await teach(page)).getByRole('button', { name: 'Start' }).click();
  await expect(page.getByText('Taut could not see your hand well enough')).toBeVisible({ timeout: 15_000 });
  expect((await state(page)).calibration).toBeNull();
});

test('a stored calibration is loaded, and Forget my pinch removes it', { tag: '@tracker' }, async ({ page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('seeded')) {
      localStorage.setItem('taut.pinchCalibration.v1', JSON.stringify({ version: 1, shift: { index: -0.1, middle: 0, ring: 0, pinky: 0 }, at: 1 }));
      sessionStorage.setItem('seeded', '1');
    }
  });
  await live(page);
  expect((await state(page)).calibration?.shift.index).toBeCloseTo(-0.1, 5);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Forget my pinch' }).click();
  await expect(page.getByText('Your pinch is forgotten')).toBeVisible();
  expect((await state(page)).calibration).toBeNull();
  await expect(page.locator('#reset-calibration-button')).toBeHidden();
});

test('blocked storage: the app still starts and calibration still runs', { tag: '@tracker' }, async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get() { throw new Error('blocked'); } });
  });
  await live(page);
  const card = await teach(page);
  await card.getByRole('button', { name: 'Start' }).click();
  await card.getByRole('button', { name: 'Cancel' }).click();
  expect((await state(page)).calibration).toBeNull();
});

test('side-on near misses: "Turn your palm a little towards the camera" shows after 2 missed pinches', { tag: '@tracker' }, async ({ page }) => {
  // A side-on hand twice closes its thumb over the index finger in the picture, but 43 mm short of it in depth: the
  // score rises over the attempt level (0.3) and no pinch starts. (Up to about 35 mm the net reads it as a pinch:
  // side-on, MediaPipe's depth of a real one is that far off.)
  const aspect = 4 / 3; // the synthetic recording's 640×480 camera
  const open = rotated(OPEN_HAND, 60, aspect);
  const near = rotated(pinching(OPEN_HAND, 'index', 0.043), 60, aspect);
  const frames: LandmarkFrame[] = [];
  let t = 0;
  for (const [hand, ms] of [[open, 600], [near, 900], [open, 900], [near, 900], [open, 3000]] as const)
    for (const end = t + ms; t < end; t += 33) frames.push({ t, hands: [hand] });
  // Finger-pair mode: there the classifier decides every finger. In picker mode the index uses the distance rule
  // (Round 3), which counts a thumb this close to the index in the picture as a pinch.
  await page.addInitScript(() => localStorage.setItem('taut.fingerMode', '1'));
  await page.goto('./?dev');
  await expect.poll(async () => (await page.evaluate(() => (window as unknown as { __taut: { state(): { trackerReady: boolean } } }).__taut.state())).trackerReady, { timeout: 30_000 }).toBe(true);
  await page.locator('#load-input').setInputFiles({ name: 'side.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(recording(frames))) });
  await expect(page.getByText('Turn your palm a little towards the camera')).toBeVisible({ timeout: 10_000 });
  const pinches = await page.evaluate(() => (window as unknown as { __taut: { state(): { pinches: { serial: number }[] } } }).__taut.state().pinches);
  expect(pinches.every((p) => p.serial === 0)).toBe(true);
});
