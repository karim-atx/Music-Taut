/** Settings: everything in it works at once, is remembered, and the page's colours follow; controls step back while playing. */
import { expect, test, type Page } from '@playwright/test';

type S = { mode: string; theme: string; volume: number; tuning: { scale: string; octave: number }; strings: { id: number; midi: number; screen: { x: number; y: number }[] }[] };
type Api = { __taut: { state(): S; act(a: unknown): void } };
const state = (page: Page) => page.evaluate(() => (window as unknown as Api).__taut.state());
const act = (page: Page, a: unknown) => page.evaluate((x) => (window as unknown as Api).__taut.act(x), a);
const make = (page: Page, y: number) => act(page, { type: 'make', a: { x: -0.3, y }, b: { x: 0.3, y }, palm: 0.14, instrument: 'harp' });

async function play(page: Page): Promise<void> {
  await page.goto('./?dev=1');
  await page.addStyleTag({ content: '#dev-panel { display: none !important }' }).catch(() => {});
  await page.getByRole('button', { name: 'Play by touch' }).click();
  await expect.poll(async () => (await state(page)).mode).toBe('touch');
}
const open = (page: Page) => page.getByRole('button', { name: 'Settings', exact: true }).click();

test.use({ bypassCSP: true });

test('colours: chosen in Settings, on the canvas and the browser bars too, remembered, and the same on the landing page', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await play(page);
  const pixel = () => page.evaluate(() => [...(document.querySelector('#stage') as HTMLCanvasElement).getContext('2d')!.getImageData(300, 300, 1, 1).data].slice(0, 3));
  const bars = () => page.evaluate(() => [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')].map((m) => m.content));
  await expect.poll(pixel).toEqual([21, 19, 43]);
  await open(page);
  await expect(page.getByRole('radio', { name: 'Automatic' })).toBeChecked();
  await page.getByRole('radio', { name: 'Light' }).check();
  await expect.poll(pixel).toEqual([255, 244, 226]);
  expect((await state(page)).theme).toBe('light');
  expect(await bars()).toEqual(['#fff4e2', '#fff4e2']);
  await expect(page.locator('.wordmark.on-light')).toBeVisible();
  await expect(page.locator('.wordmark.on-dark')).toBeHidden();
  // The landing page, though the device is dark.
  await page.goto('../');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(255, 244, 226)');
  // Back to automatic: the device's, at once when it changes.
  await play(page);
  expect((await state(page)).theme).toBe('light');
  await open(page);
  await page.getByRole('radio', { name: 'Automatic' }).check();
  await expect.poll(async () => (await state(page)).theme).toBe('dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect.poll(async () => (await state(page)).theme).toBe('light');
});

test('scale, octave and volume: new strings take them, old ones keep their notes, and all are remembered', async ({ page }) => {
  await play(page);
  await make(page, 0);
  const [old] = (await state(page)).strings;
  await open(page);
  await page.getByRole('radio', { name: 'Higher' }).check();
  await page.getByLabel('Scale').selectOption({ label: 'Minor' });
  await expect(page.locator('#scale-hint')).toContainText('major');
  await expect(page.locator('#tuning-hint')).toContainText('Strings on screen keep their notes');
  await page.getByLabel('Volume').focus();
  for (let i = 0; i < 10; i++) await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#volume-value')).toHaveText('50%');
  await make(page, 0.2);
  const s = await state(page);
  expect(s.strings[0]!.midi).toBe(old!.midi);
  expect(s.strings[1]!.midi).toBeGreaterThan(old!.midi + 7);
  expect(s.volume).toBe(0.5);
  await play(page);
  expect(await state(page)).toMatchObject({ volume: 0.5, tuning: { scale: 'minor', octave: 1 } });
  await open(page);
  await expect(page.getByRole('radio', { name: 'Higher' })).toBeChecked();
  await expect(page.getByLabel('Scale')).toHaveValue('minor');
});

test('broken or blocked storage: the defaults, and settings still work until the page closes', async ({ page }) => {
  await page.addInitScript(() => {
    for (const k of ['theme', 'volume', 'scale', 'octave', 'handLines', 'style']) localStorage.setItem(`taut.${k}`, '{"x":1}');
  });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await play(page);
  expect(await state(page)).toMatchObject({ volume: 1, tuning: { scale: 'pentatonic', octave: 0 } });
  await page.addInitScript(() => Object.defineProperty(window, 'localStorage', { get() { throw new Error('blocked'); } }));
  await play(page);
  // A first visit as far as it can tell: the guide shows, and Skip works.
  await page.getByRole('button', { name: 'Skip' }).click();
  await open(page);
  await page.getByRole('radio', { name: 'Light' }).check();
  expect((await state(page)).theme).toBe('light');
  expect(errors).toEqual([]);
});

test('from the keyboard: opens, closes with Escape and the cross, and the focus goes back to its button', async ({ page }) => {
  await play(page);
  const button = page.getByRole('button', { name: 'Settings', exact: true });
  await button.focus();
  await page.keyboard.press('Enter');
  const panel = page.getByRole('dialog', { name: 'Settings' });
  await expect(panel).toBeVisible();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Close settings' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(button).toBeFocused();
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Close settings' }).click();
  await expect(panel).toBeHidden();
  await expect(button).toBeFocused();
  // Played by touch: nothing about hands, and the way to the camera.
  await open(page);
  await expect(page.getByRole('switch', { name: /^Hand tools/ })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Play with the camera' })).toBeVisible();
  for (const [name, href] of [['Source code', /github\.com\/karim-atx\/Music-Taut$/], ['Buy me a coffee', /buymeacoffee\.com/], ['About Taut', /^\.\.\/$/]] as const) await expect(page.getByRole('link', { name })).toHaveAttribute('href', href);
});

for (const scheme of ['light', 'dark'] as const)
  test(`${scheme}: words in Settings, the start card and the guide are readable (4.5:1)`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.addInitScript(() => localStorage.removeItem('taut.guide'));
    const poor = () =>
      page.evaluate(() => {
        const rgb = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number);
        const lum = (c: number[]) => {
          const [r, g, b] = c.slice(0, 3).map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
          return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
        };
        const out: string[] = [];
        for (const el of document.querySelectorAll<HTMLElement>('#start-card *, #settings-panel *, #coach *')) {
          const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim());
          if (!own || !el.checkVisibility() || el.closest(':disabled')) continue;
          let back: HTMLElement | null = el;
          while (back && (rgb(getComputedStyle(back).backgroundColor)[3] ?? 1) === 0) back = back.parentElement;
          const [hi, lo] = [lum(rgb(getComputedStyle(el).color)), lum(rgb(getComputedStyle(back!).backgroundColor))].sort((a, b) => b - a);
          const ratio = (hi! + 0.05) / (lo! + 0.05);
          if (ratio < 4.5) out.push(`${el.textContent!.trim().slice(0, 30)}: ${ratio.toFixed(2)}`);
        }
        return out;
      });
    await page.goto('./?dev=1');
    expect(await poor()).toEqual([]);
    await page.getByRole('button', { name: 'Play by touch' }).click();
    await open(page);
    await expect(page.locator('#coach')).toBeVisible();
    await page.evaluate(() => {
      document.querySelector<HTMLElement>('#hand-settings')!.hidden = false;
    });
    expect(await poor()).toEqual([]);
  });

test('controls fade while strings are played, come back when the mouse comes near, and stay for a panel or the keyboard', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await play(page);
  await make(page, 0);
  // Every 200 ms, as a player would.
  await page.evaluate(() => {
    const w = window as unknown as Api & { playing: ReturnType<typeof setInterval> };
    w.playing = setInterval(() => w.__taut.act({ type: 'pluck', stringId: 1, strength: 0.5, position: 0.4, direction: 1 }), 200);
  });
  await page.mouse.move(400, 300);
  const opacity = () => page.locator('#hud').evaluate((e) => Number(getComputedStyle(e).opacity));
  await expect.poll(opacity, { timeout: 10_000 }).toBeCloseTo(0.3, 2);
  expect(await page.locator('#palette').evaluate((e) => Number(getComputedStyle(e).opacity))).toBeCloseTo(0.3, 1);
  // Near the controls: back at once, no slow fade in.
  const hud = (await page.locator('#hud').boundingBox())!;
  await page.mouse.move(hud.x + 20, hud.y - 30);
  expect(await opacity()).toBe(1);
  // An open panel keeps them.
  await open(page);
  await page.mouse.move(400, 300);
  await page.waitForTimeout(4000);
  expect(await opacity()).toBe(1);
  // So does the keyboard on one of them: Escape puts it on the Settings button.
  await page.keyboard.press('Escape');
  await page.waitForTimeout(4000);
  expect(await opacity()).toBe(1);
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await expect.poll(opacity, { timeout: 10_000 }).toBeCloseTo(0.3, 2);
  // Nobody plays any more: back by themselves.
  await page.evaluate(() => clearInterval((window as unknown as { playing: ReturnType<typeof setInterval> }).playing));
  await expect.poll(opacity, { timeout: 15_000 }).toBe(1);
});
