/**
 * Upright phone view (PLAN.md, Phones and tablets): the camera asks for 3:4, the whole image shows across the
 * screen's width with Memphis room above and below, the palette ends at the image's edge, and "Looking for your
 * hands…" never covers the hand outlines. Chromium's fake camera, with a phone's touch screen emulated.
 */
import { expect, test, type Page } from '@playwright/test';

type Box = { x: number; y: number; width: number; height: number };
type S = { mode: string; cameraSettings: { width?: number; height?: number } | null; view: Box & { shown: number }; guides: Box[] };
const state = (page: Page) => page.evaluate(() => (window as unknown as { __taut: { state(): S } }).__taut.state());
const overlaps = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

for (const [name, w, h] of [['upright 390×844', 390, 844], ['sideways 844×390', 844, 390]] as const) {
  test(`phone ${name}: the camera image, the palette and "Looking for your hands…"`, { tag: '@tracker' }, async ({ browser, browserName }) => {
    test.skip(browserName !== 'chromium', 'phone emulation (isMobile) is Chromium only');
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: true, hasTouch: true, permissions: ['camera'] });
    const page = await ctx.newPage();
    await page.goto('./?dev=1');
    await page.getByRole('button', { name: 'Start camera' }).click();
    await expect.poll(async () => (await state(page)).mode, { timeout: 30_000 }).toBe('live');
    await expect(page.locator('#looking')).toBeVisible();
    await page.waitForTimeout(800); // the message is placed 4 times a second
    const s = await state(page);
    if (h > w) {
      // 3:4 asked for and delivered upright; all of it shows, full width, with room above and below.
      expect(s.cameraSettings).toEqual(expect.objectContaining({ width: 960, height: 1280 }));
      expect(s.view.shown).toBeCloseTo(1, 2);
      expect(s.view.x).toBeCloseTo(0, 0);
      expect(s.view.width).toBeCloseTo(w, 0);
      expect(s.view.y).toBeGreaterThan(50);
      expect(await page.evaluate(() => document.documentElement.classList.contains('upright-fit'))).toBe(true);
      // The palette ends at the image's bottom edge, not in the room below it.
      const palette = (await page.locator('#palette').boundingBox())!;
      expect(palette.y + palette.height).toBeLessThanOrEqual(s.view.y + s.view.height + 1);
      // The hand outlines are on the image.
      for (const g of s.guides) expect(g.y).toBeGreaterThanOrEqual(s.view.y);
    } else {
      // Sideways stays as it was: the image covers the screen.
      expect(s.view.shown).toBeLessThan(1);
      expect(await page.evaluate(() => document.documentElement.classList.contains('upright-fit'))).toBe(false);
    }
    const looking = (await page.locator('#looking').boundingBox())!;
    for (const g of s.guides) expect(overlaps(looking, g), `"Looking…" ${JSON.stringify(looking)} covers an outline ${JSON.stringify(g)}`).toBe(false);
    const palette = (await page.locator('#palette').boundingBox())!;
    expect(overlaps(looking, palette)).toBe(false);
    await ctx.close();
  });
}
