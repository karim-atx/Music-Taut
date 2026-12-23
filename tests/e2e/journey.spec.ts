/** The landing page's journey (src/landing/journey.ts): one string leads from section to section while scrolling. */
import { expect, test, type Page } from '@playwright/test';

/** Screen heights: standing still, then going over into the next (SCENES in journey.ts). */
const SCENES = [[0.1, 1.5], [0.55, 1.4], [0.6, 1.6], [0.6, 1.1], [0.12, 0]] as const;
const HEADINGS = ['Pull music out of thin air', 'Meet the strings', 'Three moves and you’re playing', 'Your video stays with you', 'Go on, grab a string'];

/** Scrolls to section `k` (`t`: how far into its change to the next) and waits until the page has caught up. */
async function to(page: Page, k: number, t = 0): Promise<void> {
  await page.evaluate(({ scenes, k, t }) => {
    const h = document.querySelector('.moves')!.clientHeight;
    let y = scenes.slice(0, k).reduce((s, [a, b]) => s + a! + b!, 0);
    y += t ? scenes[k]![0]! + scenes[k]![1]! * t : scenes[k]![0]! * 0.5;
    scrollTo({ top: y * h, behavior: 'instant' });
  }, { scenes: SCENES.map((s) => [...s]), k, t });
  await expect(page.locator('html')).toHaveAttribute('data-scene', t ? `${k}+` : String(k));
  await page.waitForTimeout(400);
}

/** Whether what is at the middle of `selector` on screen is it (or in it). */
const onTop = (page: Page, selector: string) => page.evaluate((s) => {
  const e = document.querySelector(s)!;
  const r = e.getBoundingClientRect();
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return r.top >= -1 && r.bottom <= innerHeight + 1 && r.left >= -1 && r.right <= innerWidth + 1 && !!hit && (e.contains(hit) || hit.contains(e));
}, selector);

for (const [width, height] of [[1440, 900], [390, 664], [320, 568], [844, 390], [2195, 1066], [820, 1180]] as const) {
  test(`journey at ${width}x${height}: every section comes to rest whole and in front`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.setViewportSize({ width, height });
    await page.goto('../');
    await expect(page.locator('html')).toHaveClass(/journey/);
    const parts = [['h1', '#picker'], ['#choir-title', '#choir'], ['#moves-title', '#moves'], ['#yours-title', '.yours img'], ['footer h2', 'footer nav']];
    for (const [k, inside] of parts.entries()) {
      await to(page, k);
      for (const s of inside) expect(await onTop(page, s), `${HEADINGS[k]}: ${s}`).toBe(true);
    }
    // And back up again.
    for (const k of [3, 2, 1, 0]) {
      await to(page, k, 0.5);
      await to(page, k);
      expect(await onTop(page, parts[k]![0]!), `back at ${HEADINGS[k]}`).toBe(true);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    expect(errors).toEqual([]);
  });
}

test('journey: the last string plays, in the next instrument’s colour each time', async ({ page }) => {
  await page.goto('../');
  await to(page, 4);
  const colour = () => page.locator('#grab .glow').evaluate((e) => (e as SVGElement).style.stroke);
  const before = await colour();
  const box = (await page.locator('#grab .glow').boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width / 2, y - 60);
  await page.mouse.move(box.x + box.width / 2, y + 60, { steps: 4 });
  expect(await colour()).not.toBe(before);
  await page.locator('footer').getByRole('link', { name: 'Play with your camera' }).click();
  await expect(page).toHaveURL(/\/play\/$/);
});

test('journey: from the keyboard, what has the focus is always in view', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', 'Safari leaves links out of Tab by default');
  await page.goto('../');
  const seen = new Set<string>();
  for (let i = 0; i < 24; i++) {
    await page.keyboard.press('Tab');
    await page.waitForTimeout(350);
    const at = await page.evaluate(() => {
      const e = document.activeElement!;
      const layer = e.closest('#view > *');
      return { scene: document.documentElement.dataset.scene, live: !!layer?.classList.contains('live'), name: e.textContent!.trim() || e.getAttribute('aria-label') };
    });
    if (!at.name || at.name.length > 60) break;
    expect(at.live, `${at.name} (${at.scene})`).toBe(true);
    seen.add(at.name);
    if (at.name === 'Made by Atraxia') break;
  }
  expect([...seen]).toEqual(expect.arrayContaining(['Harp', 'Buy me a coffee', 'Made by Atraxia']));
});

test('journey: a turned phone stays at its section; a tiny window gets the plain page', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('../');
  await to(page, 3);
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(page.locator('html')).toHaveAttribute('data-scene', '3');
  await page.waitForTimeout(500);
  expect(await onTop(page, '#yours-title')).toBe(true);
  await page.setViewportSize({ width: 512, height: 250 });
  await expect(page.locator('html')).not.toHaveClass(/journey/);
  await page.locator('#moves-title').scrollIntoViewIfNeeded();
  expect(await onTop(page, '#moves-title')).toBe(true);
});

test('journey: with reduced motion the sections simply follow each other', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('../');
  await expect(page.locator('html')).not.toHaveClass(/journey/);
  for (const name of HEADINGS) {
    const heading = page.getByRole('heading', { name });
    await heading.scrollIntoViewIfNeeded();
    await expect(heading).toBeInViewport();
  }
});
