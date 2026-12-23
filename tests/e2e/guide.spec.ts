/** The first visit: the guide moves on when the player does each step, can be skipped, and shows once. Tips stay rare. */
import { expect, test, type Browser, type Page } from '@playwright/test';
import { OPEN_HAND, otherHand, stringScenario } from '../helpers/synthetic';

type Box = { x: number; y: number; width: number; height: number };
type S = { mode: string; guide: string | null; tip: string | null; view: Box; strings: { screen: { x: number; y: number }[] }[] };
type Api = { __taut: { state(): S; act(a: unknown): void; playHands(f: unknown): void } };
const state = (page: Page) => page.evaluate(() => (window as unknown as Api).__taut.state());
const step = async (page: Page) => (await state(page)).guide;
const act = (page: Page, a: unknown) => page.evaluate((x) => (window as unknown as Api).__taut.act(x), a);
const overlaps = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

test.use({ storageState: { cookies: [], origins: [] } });

test('with the mouse: each step moves the guide on, then it is over for good', async ({ page }) => {
  await page.goto('./?dev=1');
  await page.getByRole('button', { name: 'Play by touch' }).click();
  const coach = page.getByRole('complementary', { name: 'How to play' });
  await expect(coach).toContainText('Press and drag');
  await expect(page.locator('#touch-hint')).toBeHidden();
  await page.mouse.move(450, 330);
  await page.mouse.down();
  await page.mouse.move(700, 340, { steps: 6 });
  await expect(coach).toContainText('Keep dragging');
  await page.mouse.up();
  await expect(coach).toContainText('Now sweep across it');
  await expect(coach.locator('img')).toHaveAttribute('src', /step-flick/);
  // Taken back: from the start again.
  await page.keyboard.press('Control+z');
  await expect(coach).toContainText('Press and drag');
  await act(page, { type: 'make', a: { x: -0.3, y: 0 }, b: { x: 0.3, y: 0 }, palm: 0.14, instrument: 'harp' });
  await expect(coach).toContainText('Now sweep across it');
  await expect
    .poll(async () => {
      await page.mouse.move(640, 250);
      await page.mouse.move(640, 470, { steps: 5 });
      return step(page);
    })
    .toBe('style');
  await expect(coach).toContainText('The “Single” button');
  await coach.getByRole('button', { name: 'Got it' }).click();
  await expect(coach).toBeHidden();
  await page.reload();
  await page.getByRole('button', { name: 'Play by touch' }).click();
  await expect(page.locator('#touch-hint')).toBeVisible();
  await expect(coach).toBeHidden();
  // Again, from Settings.
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Show me how to play' }).click();
  await expect(coach).toContainText('Press and drag');
  await coach.getByRole('button', { name: 'Skip' }).click();
  await expect(coach).toBeHidden();
});

test('with hands: after "Looking for your hands…", a real pinch, stretch and pin move it on', { tag: '@tracker' }, async ({ page }) => {
  await page.goto('./?dev=1');
  await page.getByRole('button', { name: 'Start camera' }).click();
  await expect.poll(async () => (await state(page)).mode, { timeout: 45_000 }).toBe('live');
  await expect(page.locator('#looking')).toBeVisible();
  await expect(page.locator('#coach')).toBeHidden();
  const seen = await page.evaluate(async (frames) => {
    const api = (window as unknown as Api).__taut;
    api.playHands(frames);
    const steps: string[] = [];
    const t0 = performance.now();
    while (performance.now() - t0 < 20_000 && !steps.includes('flick')) {
      await new Promise((r) => requestAnimationFrame(r));
      const g = api.state().guide;
      if (g && steps.at(-1) !== g) steps.push(g);
    }
    return steps;
  }, stringScenario());
  // The hands then flick the string: on a slow machine that has happened before the card can be read.
  expect(seen).toEqual(['pinch', 'stretch', 'flick']);
  await expect(page.locator('#coach')).toBeVisible();
});

async function phone(browser: Browser, w: number, h: number): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: w < 1000, hasTouch: w < 1000, storageState: { cookies: [], origins: [] }, bypassCSP: true });
  const page = await ctx.newPage();
  await page.goto('./?dev=1');
  await page.addStyleTag({ content: '#dev-panel { display: none !important }' });
  await page.keyboard.press('d');
  return page;
}

for (const [w, h] of [[390, 844], [390, 664], [375, 667], [844, 390], [844, 340], [820, 1180], [1440, 900]] as const)
  test(`${w}×${h}: the start card fits, and the guide is clear of the controls, the messages and a string`, async ({ browser, browserName }) => {
    test.skip(browserName !== 'chromium', 'phone emulation (isMobile) is Chromium only');
    const page = await phone(browser, w, h);
    const box = async (sel: string) => (await page.locator(sel).boundingBox())!;
    const card = await box('#start-card');
    expect(card.y).toBeGreaterThanOrEqual(0);
    expect(card.y + card.height).toBeLessThanOrEqual(h);
    expect(await page.locator('#start-card').evaluate((e) => e.scrollHeight - e.clientHeight)).toBeLessThanOrEqual(1);
    await page.getByRole('button', { name: 'Play by touch' }).click();
    const coach = page.locator('#coach');
    await expect(coach).toBeVisible();
    await page.evaluate(() => (window as unknown as { __taut: { toast(t: string): void } }).__taut.toast('Six strings is the limit — the oldest one faded away'));
    const clear = async () => {
      const c = (await coach.boundingBox())!;
      const v = (await state(page)).view;
      expect(c.x).toBeGreaterThanOrEqual(0);
      expect(c.x + c.width).toBeLessThanOrEqual(w);
      expect(c.y + c.height).toBeLessThanOrEqual(h);
      const others = await page.locator('#palette button, #style-button, #hud > button, #hud > output, #video-button, #toast, .topbar').evaluateAll((els) =>
        els.filter((e) => e.checkVisibility({ visibilityProperty: true })).map((e) => ({ name: e.id || e.textContent!.trim(), ...(e.getBoundingClientRect().toJSON() as Box) })),
      );
      for (const o of others) expect(overlaps(c, o), o.name).toBe(false);
      // Upright phones: in the room above the picture (its edge at most a few pixels over it).
      if (w < 640) expect(c.y + c.height).toBeLessThanOrEqual(v.y + 6);
      return c;
    };
    const c = await clear();
    // A string right behind it: the card goes elsewhere (phones sideways), or lets it show through.
    if (w >= 640) {
      const v = (await state(page)).view;
      const y = (c.y + c.height / 2 - (v.y + v.height / 2)) / Math.min(v.width, v.height);
      await act(page, { type: 'make', a: { x: -0.3, y }, b: { x: 0.3, y }, palm: 0.14, instrument: 'harp' });
      if (h <= 500) await expect.poll(async () => (await coach.boundingBox())!.y).toBeGreaterThan(h / 2);
      else await expect(coach).toHaveClass(/see-through/);
      await clear();
    }
    await page.context().close();
  });

test('a tip when only one hand is in view, gone once both are', { tag: '@tracker' }, async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('taut.guide', '1'));
  await page.goto('./?dev=1');
  await page.getByRole('button', { name: 'Start camera' }).click();
  await expect.poll(async () => (await state(page)).mode, { timeout: 45_000 }).toBe('live');
  const hands = (list: unknown[]) => page.evaluate((h) => (window as unknown as Api).__taut.playHands([{ t: 0, hands: h }]), list);
  await hands([OPEN_HAND]);
  await expect(page.locator('#coach')).toContainText('Show both hands', { timeout: 30_000 });
  await expect(page.locator('#coach img')).toHaveAttribute('src', /problem-show-hands/);
  await expect(page.locator('#coach button')).toBeHidden();
  await hands([OPEN_HAND, otherHand()]);
  await expect(page.locator('#coach')).toBeHidden({ timeout: 15_000 });
});

for (const [name, title, w, h] of [['NotAllowedError', 'Let Taut see your hands', 375, 667], ['NotFoundError', 'Taut can’t find a camera', 844, 340], ['NotReadableError', 'The camera is busy', 390, 664]] as const)
  test(`problem (${name}) at ${w}×${h}: a picture, what to do, and nothing cut off`, { tag: '@tracker' }, async ({ browser, browserName }) => {
    test.skip(browserName !== 'chromium', 'phone emulation (isMobile) is Chromium only');
    const page = await phone(browser, w, h);
    await page.evaluate((n) => {
      navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('no', n));
    }, name);
    await page.getByRole('button', { name: 'Start camera' }).click();
    await expect(page.getByRole('heading', { name: title })).toBeVisible({ timeout: 45_000 });
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page.locator('#start-steps li').last()).toContainText('Try again');
    expect(await page.locator('#start-picture').evaluate((e: HTMLImageElement) => e.decode().then(() => e.naturalWidth))).toBeGreaterThan(0);
    expect(await page.locator('#start-card').evaluate((e) => e.scrollHeight - e.clientHeight)).toBeLessThanOrEqual(1);
    await page.getByRole('button', { name: 'Play by touch' }).click();
    await expect(page.locator('#start-card')).toBeHidden();
    await page.context().close();
  });
