import { expect, test } from '@playwright/test';

// The landing page is one level above the app (baseURL ends in /play/).
test('landing page: the string plays, stretches and changes instrument, and leads to the app', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('../');
  const stage = page.locator('#stage');
  const band = (await page.locator('#band').boundingBox())!;
  const x = band.x + band.width / 2;

  // Sweep down across the string.
  await expect(stage).not.toHaveAttribute('data-hit');
  await page.mouse.move(x, band.y - 5);
  await page.mouse.move(x, band.y + band.height + 5, { steps: 6 });
  await expect(stage).toHaveAttribute('data-hit', 'a');

  // Shorter string, higher note.
  const grip = page.getByRole('slider', { name: 'Right hand' });
  const before = Number(await grip.getAttribute('aria-valuenow'));
  const g = (await grip.boundingBox())!;
  await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
  await page.mouse.down();
  await page.mouse.move(g.x + g.width / 2 - 200, g.y + g.height / 2, { steps: 5 });
  await page.mouse.up();
  expect(Number(await grip.getAttribute('aria-valuenow'))).toBeLessThan(before);

  await page.getByRole('radio', { name: 'Harp' }).click();
  await expect(stage).toHaveAttribute('data-instrument', 'harp');

  await page.getByRole('link', { name: 'Play with your camera' }).first().click();
  await expect(page.getByRole('button', { name: 'Start camera' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('landing page: old developer links still open the app', async ({ page }) => {
  await page.goto('../?dev=1');
  await expect(page).toHaveURL(/\/play\/\?dev=1$/);
});

for (const width of [360, 844]) {
  test(`landing page fits a ${width}px screen`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 360 ? 740 : 390 });
    await page.goto('../');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}
