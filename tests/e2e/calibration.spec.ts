/**
 * Pinch calibration in the browser (dev tools, live with the fake camera):
 * the card walks through its prompts and can be cancelled; a stored
 * calibration is loaded at start and "Reset calibration" removes it; broken
 * or blocked storage never stops the app.
 */
import { expect, test, type Page } from '@playwright/test';

type S = { mode: string; calibrating: boolean; calibrationOffer: boolean; calibration: { shift: Record<string, number> } | null };
const state = (page: Page) => page.evaluate(() => (window as unknown as { __taut: { state(): S } }).__taut.state());

async function live(page: Page): Promise<void> {
  await page.goto('./?dev=1');
  await page.getByRole('button', { name: 'Start camera' }).click();
  await expect.poll(async () => (await state(page)).mode, { timeout: 60_000 }).toBe('live');
}

test('Calibrate pinch shows the prompts and Cancel ends it without saving', async ({ page }) => {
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

test('a calibration with no hand in view saves nothing and says so', async ({ page }) => {
  await live(page);
  await page.getByRole('button', { name: 'Calibrate pinch' }).click();
  await expect(page.getByText('I could not see your hand well enough')).toBeVisible({ timeout: 15_000 });
  expect((await state(page)).calibration).toBeNull();
});

test('a stored calibration is loaded, and Reset calibration removes it', async ({ page }) => {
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

test('blocked storage: the app still starts and calibration still runs', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get() { throw new Error('blocked'); } });
  });
  await live(page);
  await page.getByRole('button', { name: 'Calibrate pinch' }).click();
  await expect(page.getByRole('region', { name: 'Pinch calibration' })).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();
  expect((await state(page)).calibration).toBeNull();
});
