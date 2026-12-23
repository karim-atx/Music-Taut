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

/** Phones that do not give what is asked: the camera opens at one fixed size and ignores every later request. */
for (const [w, h, name] of [[1280, 720, '16:9 landscape'], [640, 480, '4:3 landscape'], [720, 1280, '9:16']] as const) {
  test(`phone upright, camera ignores the request and gives ${name}: a sensible picture, and everything fits`, { tag: '@tracker' }, async ({ browser, browserName }) => {
    test.skip(browserName !== 'chromium', 'phone emulation (isMobile) is Chromium only');
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, permissions: ['camera'] });
    const page = await ctx.newPage();
    await page.addInitScript(([cw, ch]) => {
      const md = navigator.mediaDevices;
      const orig = md.getUserMedia.bind(md);
      md.getUserMedia = async () => {
        const s = await orig({ video: { width: { exact: cw }, height: { exact: ch } } });
        for (const t of s.getVideoTracks()) t.applyConstraints = async () => {};
        return s;
      };
    }, [w, h] as const);
    await page.goto('./?dev=1');
    await page.getByRole('button', { name: 'Start camera' }).click();
    await expect.poll(async () => (await state(page)).mode, { timeout: 45_000 }).toBe('live');
    await page.waitForTimeout(800);
    const s = await state(page);
    expect(s.cameraSettings).toEqual(expect.objectContaining({ width: w, height: h }));
    // Never a strip thinner than a square, and never more than the screen's width of picture.
    expect(s.view.height).toBeGreaterThanOrEqual(389);
    expect(s.view.shown).toBeCloseTo(w > h ? h / w : 1, 2);
    const looking = (await page.locator('#looking').boundingBox())!;
    for (const g of s.guides) {
      expect(g.x).toBeGreaterThanOrEqual(0);
      expect(g.x + g.width).toBeLessThanOrEqual(390);
      expect(overlaps(looking, g)).toBe(false);
    }
    const palette = (await page.locator('#palette').boundingBox())!;
    expect(overlaps(looking, palette)).toBe(false);
    // The palette stays on the screen, clear of the logo and the controls.
    const hud = (await page.locator('#hud').boundingBox())!;
    expect(overlaps(hud, palette)).toBe(false);
    expect(palette.y).toBeGreaterThan(60);
    await ctx.close();
  });
}

test('phone turned while playing: the camera follows and the image fits again, both ways', { tag: '@tracker' }, async ({ browser, browserName }) => {
  test.skip(browserName !== 'chromium', 'phone emulation (isMobile) is Chromium only');
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, permissions: ['camera'] });
  const page = await ctx.newPage();
  await page.goto('./?dev=1');
  await page.getByRole('button', { name: 'Start camera' }).click();
  await expect.poll(async () => (await state(page)).mode, { timeout: 45_000 }).toBe('live');
  await page.setViewportSize({ width: 844, height: 390 });
  // (The shape, not the size: a slow test machine may drop to the lower resolution.)
  const shape = async () => {
    const c = (await state(page)).cameraSettings;
    return (c?.width ?? 0) / (c?.height ?? 1);
  };
  await expect.poll(shape, { timeout: 10_000 }).toBeGreaterThan(1.3);
  await expect.poll(async () => (await state(page)).view.width).toBeCloseTo(844, 0);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(shape, { timeout: 10_000 }).toBeCloseTo(0.75, 2);
  await expect.poll(async () => (await state(page)).view.height).toBeCloseTo(520, 0);
  // The browser bar comes and goes: the image stays centred and whole.
  await page.setViewportSize({ width: 390, height: 744 });
  await expect.poll(async () => (await state(page)).view.y).toBeCloseTo(112, 0);
  expect((await state(page)).view.shown).toBeCloseTo(1, 2);
  await ctx.close();
});

/** Other sizes, without the dev readout: the pieces at the edges stay clear of each other. */
for (const [w, h] of [[375, 667], [430, 932], [820, 1180], [844, 390]] as const) {
  test(`layout ${w}×${h}: palette, controls, outlines and a long message never overlap`, { tag: '@tracker' }, async ({ browser, browserName }) => {
    test.skip(browserName !== 'chromium', 'phone emulation (isMobile) is Chromium only');
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: true, hasTouch: true, permissions: ['camera'] });
    const page = await ctx.newPage();
    await page.goto('./?dev=1');
    await page.getByRole('button', { name: 'Start camera' }).click();
    await expect.poll(async () => (await state(page)).mode, { timeout: 45_000 }).toBe('live');
    await page.waitForTimeout(800);
    const box = async (sel: string) => (await page.locator(sel).boundingBox())!;
    const [palette, hud] = [await box('#palette'), await box('#hud')];
    expect(overlaps(palette, hud)).toBe(false);
    const s = await state(page);
    for (const g of s.guides) expect(overlaps(palette, g) || overlaps(hud, g)).toBe(false);
    // Shown by hand: the slow-tracking message, the longest one.
    const hint = await page.evaluate(() => {
      const e = document.getElementById('toast')!;
      e.textContent = document.getElementById('slow-hint')!.textContent;
      e.hidden = false;
      const r = e.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    });
    expect(hint.height).toBeGreaterThan(0);
    expect(overlaps(hint, palette) || overlaps(hint, hud)).toBe(false);
    await ctx.close();
  });
}

test('phone turned after the camera settings against motion blur are set: the camera still follows', { tag: '@tracker' }, async ({ browser, browserName }) => {
  test.skip(browserName !== 'chromium', 'phone emulation (isMobile) is Chromium only');
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, permissions: ['camera'] });
  const page = await ctx.newPage();
  const tuned = page.waitForEvent('console', { predicate: (m) => m.text().includes('; set: '), timeout: 50_000 });
  await page.goto('./?dev=1');
  await page.getByRole('button', { name: 'Start camera' }).click();
  await tuned;
  const wide = async () => { const v = (await state(page)).view; return v.width > v.height; };
  expect(await wide()).toBe(false);
  await page.setViewportSize({ width: 844, height: 390 });
  await expect.poll(() => page.evaluate(() => { const v = [...document.querySelectorAll('video')].find((x) => x.srcObject)!; return v.videoWidth > v.videoHeight; }), { timeout: 10_000 }).toBe(true);
  await expect.poll(wide).toBe(true);
  await ctx.close();
});
