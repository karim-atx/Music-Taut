/**
 * The playing screen at the sizes players have, iPhones in Safari with its bars too: controls clear of each other and
 * big enough, Record off the strings, Stop always reachable, one popover at a time, messages and tags readable.
 * Played by touch where the camera makes no difference: it is quicker, and the layout is the same.
 */
import { expect, test, type Browser, type Page } from '@playwright/test';

type Box = { x: number; y: number; width: number; height: number };
type Pt = { x: number; y: number };
type S = { mode: string; view: Box; selectedString: number | null; strings: { id: number; state: string; screen: Pt[] }[]; stringTags: { id: number; x: number; y: number }[] };
type Api = { __taut: { state(): S; act(a: unknown): void; toast(t: string): void; video(): { phase: string } } };
const state = (page: Page) => page.evaluate(() => (window as unknown as Api).__taut.state());
const act = (page: Page, a: unknown) => page.evaluate((x) => (window as unknown as Api).__taut.act(x), a);
const phase = (page: Page) => page.evaluate(() => (window as unknown as Api).__taut.video().phase);
const overlaps = (a: Box, b: Box) => a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;
const boxes = (page: Page, sel: string) =>
  page.locator(sel).evaluateAll((els) =>
    els.filter((e) => e.checkVisibility({ visibilityProperty: true })).map((e) => {
      const r = e.getBoundingClientRect();
      return { name: e.id || e.textContent!.trim() || e.className, x: r.x, y: r.y, width: r.width, height: r.height };
    }),
  );
const CONTROLS = '.topbar, #palette button, #style-button, #songs-button, #loop-button, #loop-undo, #loop-stop, #hud > button, #hud > output, #video-button';

async function open(browser: Browser, w: number, h: number, scheme: 'light' | 'dark' = 'light', live = false): Promise<Page> {
  const phone = Math.min(w, h) < 1000 && w !== 1440;
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: phone, hasTouch: phone, colorScheme: scheme, permissions: ['camera'], bypassCSP: true });
  const page = await ctx.newPage();
  await page.goto('./?dev=1');
  await page.addStyleTag({ content: '#dev-panel { display: none !important }' });
  await page.keyboard.press('d'); // the debug readout away, as players have it
  await page.getByRole('button', { name: live ? 'Start camera' : 'Play by touch' }).click();
  await expect.poll(async () => (await state(page)).mode, { timeout: 45_000 }).toBe(live ? 'live' : 'touch');
  await page.waitForTimeout(400);
  return page;
}

/** A string across the middle of the picture, `y` camera units below its centre. */
const string = (page: Page, y: number, half = 0.28) => act(page, { type: 'make', a: { x: -half, y }, b: { x: half, y }, palm: 0.14, instrument: 'violin' });

function clear(all: (Box & { name: string })[]): void {
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) expect(overlaps(all[i]!, all[j]!), `${all[i]!.name} × ${all[j]!.name}`).toBe(false);
}

test.beforeEach(({ browserName }) => test.skip(browserName !== 'chromium', 'phone emulation (isMobile) is Chromium only'));

for (const [w, h] of [[390, 844], [390, 664], [375, 667], [360, 640], [844, 390], [844, 340], [667, 375], [820, 1180], [1440, 900]] as const) {
  test(`${w}×${h}: controls clear of each other, 44 px, and Stop in reach with Settings open`, async ({ browser }) => {
    test.setTimeout(90_000);
    const page = await open(browser, w, h);
    for (let i = 0; i < 6; i++) await string(page, -0.35 + i * 0.13);
    const switchStyle = await page.addStyleTag({ content: '#switch-button[hidden] { display: inline-block !important }' });
    await page.waitForTimeout(300);
    // With a loop its two extra buttons show.
    await page.addStyleTag({ content: '#loop-undo[hidden], #loop-stop[hidden] { display: flex !important }' });
    const check = async (what: string) => {
      const all = await boxes(page, CONTROLS);
      expect(all.length, what).toBeGreaterThanOrEqual(12);
      clear(all);
      for (const b of all) {
        expect(b.x, `${what}: ${b.name}`).toBeGreaterThanOrEqual(0);
        expect(b.y, `${what}: ${b.name}`).toBeGreaterThanOrEqual(0);
        expect(b.x + b.width, `${what}: ${b.name}`).toBeLessThanOrEqual(w);
        expect(b.y + b.height, `${what}: ${b.name}`).toBeLessThanOrEqual(h);
        if (b.name !== 'topbar') expect(Math.min(b.width, b.height), `${what}: ${b.name}`).toBeGreaterThanOrEqual(43.5);
      }
      // Upright phones: below the picture, never on the strings.
      if (w < 640) for (const b of all.filter((x) => x.name === 'video-button' || x.name === 'settings-button')) expect(b.y, `${what}: ${b.name}`).toBeGreaterThanOrEqual((await state(page)).view.y + (await state(page)).view.height - 1);
    };
    await check('playing');
    await page.locator('#style-button').click();
    const list = await boxes(page, '#style-list button');
    expect(list).toHaveLength(7);
    clear([...list, ...(await boxes(page, CONTROLS))]);
    for (const b of list) {
      expect(b.height).toBeGreaterThanOrEqual(43.5);
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.y + b.height).toBeLessThanOrEqual(h);
    }
    // The song list, longest first: inside the screen, 44 px, off the buttons that open it.
    await page.keyboard.press('Escape');
    await page.locator('#songs-button').click();
    for (const tab of ['English', 'Arabic', 'Lebanese']) {
      await page.locator('#song-list').getByRole('button', { name: tab, exact: true }).click();
      const songs = await boxes(page, '#song-list button');
      expect(songs.length).toBeGreaterThanOrEqual(6);
      clear([...songs, ...(await boxes(page, '#songs-button, #loop-button'))]);
      for (const b of songs) {
        expect(b.height, b.name).toBeGreaterThanOrEqual(43.5);
        expect(b.x, b.name).toBeGreaterThanOrEqual(0);
        expect(b.y, b.name).toBeGreaterThanOrEqual(0);
        expect(b.x + b.width, b.name).toBeLessThanOrEqual(w);
        expect(b.y + b.height, b.name).toBeLessThanOrEqual(h);
      }
    }
    // Recording started from the keyboard, with Settings open: it closes; opened again it leaves Stop free.
    await page.locator('#settings-button').click();
    await expect(page.locator('#style-list')).toBeHidden();
    await expect(page.locator('#settings-panel')).toBeVisible();
    await page.locator('#video-button').evaluate((b: HTMLButtonElement) => b.click());
    await expect(page.locator('#settings-panel')).toBeHidden();
    await expect.poll(() => phase(page), { timeout: 15_000 }).toBe('recording');
    await page.waitForTimeout(700);
    await check('recording');
    await page.locator('#settings-button').click();
    const [stop] = await boxes(page, '#video-button');
    const [panel] = await boxes(page, '#settings-panel');
    expect(overlaps(stop!, panel!)).toBe(false);
    expect(panel!.y).toBeGreaterThanOrEqual(0);
    await page.screenshot({ path: `test-results/layout-${w}x${h}-rec.png` });
    await page.locator('#video-button').click();
    await expect(page.locator('#video-card')).toBeVisible({ timeout: 15_000 });
    await switchStyle.dispose();
    await page.context().close();
  });
}

test('only one popover at a time: the string menu, the style list and Settings', async ({ browser }) => {
  const page = await open(browser, 390, 844);
  await string(page, -0.1);
  await page.waitForTimeout(400);
  const s = (await state(page)).strings[0]!;
  // Left of the open style list.
  const tapString = () => page.touchscreen.tap(Math.min(s.screen[0]!.x, s.screen[1]!.x) + 50, s.screen[0]!.y);
  const shown = async () => {
    const out: string[] = [];
    for (const id of ['string-menu', 'style-list', 'settings-panel']) if (await page.locator(`#${id}`).isVisible()) out.push(id);
    return out;
  };
  await tapString();
  await expect.poll(shown).toEqual(['string-menu']);
  await page.locator('#style-button').click();
  await expect.poll(shown).toEqual(['style-list']);
  await tapString();
  await expect.poll(shown).toEqual(['string-menu']);
  await page.locator('#settings-button').click();
  await expect.poll(shown).toEqual(['settings-panel']);
  // From the keyboard too, where no pointer closes the other one.
  await page.locator('#style-button').evaluate((b: HTMLButtonElement) => b.click());
  await expect.poll(shown).toEqual(['style-list']);
  await page.context().close();
});

test('"Looking for your hands…" goes once a string is being drawn by touch, and does not cover it', { tag: '@tracker' }, async ({ browser }) => {
  const page = await open(browser, 390, 844, 'light', true);
  await expect(page.locator('#looking')).toBeVisible();
  const cdp = await page.context().newCDPSession(page);
  const send = (type: string, xs: number[]) => cdp.send('Input.dispatchTouchEvent', { type: type as 'touchStart', touchPoints: xs.map((x, id) => ({ x, y: 300, id })) });
  await send('touchStart', [170]);
  await send('touchStart', [170, 230]);
  await send('touchMove', [140, 300]);
  await expect(page.locator('#looking')).toBeHidden();
  await send('touchEnd', []);
  await expect.poll(async () => (await state(page)).strings.length).toBe(1);
  await expect(page.locator('#looking')).toBeHidden();
  // Nothing to play and still no hand: it helps again.
  await page.getByRole('button', { name: 'Clear all' }).click();
  await expect(page.locator('#looking')).toBeVisible();
  await page.context().close();
});

test('string tags: what is drawn can be tapped; a tag with no room is left out, and its string still opens the menu', async ({ browser }) => {
  const page = await open(browser, 844, 390);
  // Close together and wide, so not every tag has a place.
  for (let i = 0; i < 6; i++) await string(page, -0.1 + i * 0.045, 0.85);
  await page.waitForTimeout(400);
  const s = await state(page);
  expect(s.strings).toHaveLength(6);
  expect(s.stringTags.length).toBeGreaterThan(0);
  expect(s.stringTags.length).toBeLessThan(6);
  for (const t of s.stringTags) for (const x of s.strings) expect(Math.abs(t.y - x.screen[0]!.y), 'on a string').toBeGreaterThan(10);
  const tag = s.stringTags[0]!;
  await page.touchscreen.tap(tag.x, tag.y);
  await expect.poll(async () => (await state(page)).selectedString).toBe(tag.id);
  await page.keyboard.press('Escape');
  const bare = s.strings.find((x) => !s.stringTags.some((t) => t.id === x.id))!;
  await page.touchscreen.tap(bare.screen[0]!.x * 0.7 + bare.screen[1]!.x * 0.3, bare.screen[0]!.y);
  await expect.poll(async () => (await state(page)).selectedString).toBe(bare.id);
  await page.context().close();
});

test('sideways, messages stay in the strip at the top; Undo takes "Changed to…" away', async ({ browser }) => {
  for (const [w, h] of [[844, 340], [667, 375]] as const) {
    const page = await open(browser, w, h);
    await page.evaluate(() => (window as unknown as Api).__taut.toast('Six strings is the limit — the oldest one faded away'));
    await page.waitForTimeout(400);
    const [toast] = await boxes(page, '#toast');
    clear([toast!, ...(await boxes(page, CONTROLS))]);
    expect(toast!.y + toast!.height).toBeLessThanOrEqual(64);
    await page.locator('#settings-button').click();
    clear([toast!, ...(await boxes(page, '#settings-panel'))]);
    await page.keyboard.press('Escape');
    await string(page, 0);
    await act(page, { type: 'set-style', stringId: 1, style: 'drone' });
    await expect(page.locator('#toast')).toHaveText('Changed to Drone');
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page.locator('#toast')).toBeHidden();
    await page.context().close();
  }
});

/** TAUT_SHOTS=<folder>: pictures of the playing screen at every size in both themes, to look at. */
const shots = process.env.TAUT_SHOTS;
if (shots)
  for (const scheme of ['light', 'dark'] as const)
    for (const [w, h] of [[390, 844], [390, 664], [375, 667], [844, 390], [844, 340], [820, 1180], [1440, 900]] as const)
      test(`pictures ${w}×${h} ${scheme}`, async ({ browser }) => {
        const page = await open(browser, w, h, scheme);
        const ids = ['guitar', 'violin', 'harp', 'oud', 'bass', 'sitar'];
        for (let i = 0; i < 6; i++) await act(page, { type: 'make', a: { x: -0.26, y: -0.4 + i * 0.12 }, b: { x: 0.26, y: -0.4 + i * 0.12 }, palm: 0.14, instrument: ids[i] });
        await act(page, { type: 'set-style', stringId: 2, style: 'tremolo' });
        await page.waitForTimeout(400);
        await page.screenshot({ path: `${shots}/${w}x${h}-${scheme}-1play.png` });
        await page.addStyleTag({ content: '#switch-button[hidden] { display: inline-block !important }' });
        await page.locator('#style-button').click();
        await page.waitForTimeout(200);
        await page.screenshot({ path: `${shots}/${w}x${h}-${scheme}-2styles.png` });
        await page.locator('#settings-button').click();
        await page.waitForTimeout(200);
        await page.screenshot({ path: `${shots}/${w}x${h}-${scheme}-3settings.png` });
        await page.locator('#settings-close').click();
        await page.locator('#songs-button').click();
        await page.waitForTimeout(200);
        await page.screenshot({ path: `${shots}/${w}x${h}-${scheme}-4songs.png` });
        await page.locator('#songs-lebanese').click();
        await page.waitForTimeout(200);
        await page.screenshot({ path: `${shots}/${w}x${h}-${scheme}-6lebanese.png` });
        await page.locator('#song-shalabiya').click();
        await page.waitForTimeout(900);
        await page.screenshot({ path: `${shots}/${w}x${h}-${scheme}-5song.png` });
        await page.context().close();
      });
