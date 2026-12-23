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

const SCREENS = [[280, 653], [320, 568], [390, 844], [844, 390], [568, 320], [820, 1180], [1024, 600], [1440, 900], [2195, 1066], [2560, 1080], [3440, 1440], [3840, 2160], [600, 600], [430, 430]] as const;
for (const [width, height] of SCREENS) {
  test(`landing page fits ${width}x${height}: the string and all six instruments on the first screen`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('../');
    await expect(page.getByRole('radio')).toHaveCount(6);
    const m = await page.evaluate(() => {
      const bottom = (s: string) => document.querySelector(s)!.getBoundingClientRect().bottom;
      return { wide: document.documentElement.scrollWidth, string: bottom('#band'), picker: bottom('#picker'), choir: document.querySelector('#choir')!.clientHeight };
    });
    expect(m.wide).toBeLessThanOrEqual(width);
    if (height < 540 && width < 520) return; // Too small for one screen: it scrolls.
    expect(m.string).toBeLessThanOrEqual(height);
    expect(m.picker).toBeLessThanOrEqual(height + 1);
    expect(m.choir).toBeLessThanOrEqual(height);
  });
}

// A desktop browser zoomed in to 300-600% leaves a wide but tiny window.
for (const [width, height] of [[427, 208], [512, 250], [640, 313], [853, 417]] as const) {
  test(`landing page zoomed in to ${width}x${height}: the words, the hands and the buttons stay clear of each other`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('../');
    await expect(page.getByRole('radio')).toHaveCount(6);
    const m = await page.evaluate(() => {
      const box = (s: string) => {
        const r = document.querySelector(s)!.getBoundingClientRect();
        return { l: r.left, r: r.right, t: r.top, b: r.bottom };
      };
      const cta = [...document.querySelectorAll('a')].find((e) => e.textContent!.includes('Play with your camera'))!.getBoundingClientRect();
      return { wide: document.documentElement.scrollWidth, title: box('h1'), band: box('#band'), sound: box('#sound'), picker: box('#picker'), cta: { l: cta.left, r: cta.right, t: cta.top, b: cta.bottom } };
    });
    type Box = typeof m.title;
    const apart = (a: Box, b: Box) => a.r <= b.l + 1 || b.r <= a.l + 1 || a.b <= b.t + 1 || b.b <= a.t + 1;
    expect(m.wide).toBeLessThanOrEqual(width);
    expect(apart(m.title, m.band), 'title and string').toBe(true);
    expect(apart(m.title, m.sound), 'title and sound button').toBe(true);
    expect(apart(m.cta, m.band), 'play button and string').toBe(true);
    expect(apart(m.cta, m.picker), 'play button and instruments').toBe(true);
  });
}

for (const path of ['../', './']) {
  test(`tab, bookmark and home screen icons load at ${path}`, async ({ page, request }) => {
    await page.goto(path);
    const links = await page.locator('link[rel=icon], link[rel=apple-touch-icon], link[rel=manifest]').evaluateAll((els) => els.map((e) => (e as HTMLLinkElement).href));
    expect(links).toHaveLength(4);
    const manifest = links.find((l) => l.endsWith('.webmanifest'))!;
    const icons = ((await (await request.get(manifest)).json()) as { icons: { src: string }[] }).icons.map((i) => new URL(i.src, manifest).href);
    for (const url of [...links, ...icons]) {
      const res = await request.get(url);
      expect(res.ok(), url).toBe(true);
      expect(res.headers()['content-type'], url).not.toContain('text/html');
    }
  });
}

test('landing page: resized or zoomed while open, it looks as if opened at that size', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const places = () => page.evaluate(() => ['#hand-left', '#hand-right', '#band', '#note', '#picker', 'h1', '.singer .head'].map((s) => {
    const r = document.querySelector(s)!.getBoundingClientRect();
    return [r.left, r.top + scrollY, r.width].map((v) => Math.round(v / 6));
  }));
  await page.setViewportSize({ width: 2195, height: 1066 });
  await page.goto('../');
  await expect(page.getByRole('radio')).toHaveCount(6);
  await page.waitForTimeout(500);
  const fresh = await places();
  for (const [width, height] of [[300, 600], [844, 390], [1536, 746], [2195, 1066]] as const) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(200);
  }
  await expect.poll(places).toEqual(fresh);
});

test('landing page: the sound button waits for the first click, which turns the sound on, never off', async ({ page, browserName }) => {
  await page.goto('../');
  const button = page.locator('#sound');
  await expect(button).toHaveText('Turn sound on');
  // Firefox never starts any sound on a computer without a sound output (GitHub's): a bare one, started by the same
  // click, tells that apart from a fault of the page.
  await page.evaluate(() => {
    const w = window as unknown as { bare?: AudioContext };
    addEventListener('click', () => void (w.bare = new AudioContext()).resume(), { once: true });
  });
  await button.click();
  const starts = await expect.poll(() => page.evaluate(() => (window as unknown as { bare: AudioContext }).bare.state), { timeout: 4000 }).toBe('running').then(() => true, () => false);
  test.skip(browserName === 'firefox' && !starts, 'no sound output on this computer');
  await expect(button).toHaveText('Sound on');
  await button.click();
  await expect(button).toHaveText('Sound off');
  await button.click();
  await expect(button).toHaveText('Sound on');
  // Any other click wakes it too.
  await page.reload();
  await expect(button).toHaveText('Turn sound on');
  await page.getByRole('radio', { name: 'Harp' }).click();
  await expect(button).toHaveText('Sound on');
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(button).toHaveText('Sound off');
});
