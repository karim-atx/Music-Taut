/**
 * Phase 1a browser tests: strings from a replayed (synthetic) recording, the
 * skeleton colour, sound through a real OfflineAudioContext, the phone layout
 * in both orientations, and switching the main player.
 */
import { expect, test, type Page } from '@playwright/test';
import { sixStringsScenario, recording, stringScenario, twoPeopleScenario } from '../helpers/synthetic';

interface Str {
  id: number;
  instrument: string;
  note: string;
  state: string;
  screen: { x: number; y: number }[] | null;
}
interface State {
  mode: string;
  hands: number;
  strings: Str[];
  handColours: { id: number; main: boolean; personId: number | null; finger: string | null; tag: string | null; colour: string }[];
  instrumentColours: Record<string, string>;
  mainPlayer: number | null;
  confirming: { personId: number; reason: string } | null;
  people: { id: number; hands: number; screen: { x: number; y: number } }[];
  drawMs: number;
  looking: boolean;
  /** Sparks and dust in the air. */
  particles: number;
}

const state = (page: Page): Promise<State> => page.evaluate(() => (window as unknown as { __taut: { state(): State } }).__taut.state());

/** These scenarios choose instruments by finger pairs: "Advanced: choose instrument by finger" on, as the player would set it. */
const fingerMode = (page: Page) => page.addInitScript(() => localStorage.setItem('taut.fingerMode', '1'));

async function replay(page: Page, name: string, frames: ReturnType<typeof stringScenario>, url = './?dev'): Promise<void> {
  await fingerMode(page);
  await page.goto(url);
  // The hand model preloads and warms up at page load; wait for it so its GPU work cannot stall the replay.
  await expect.poll(() => page.evaluate(() => (window as unknown as { __taut: { state(): { trackerReady: boolean } } }).__taut.state().trackerReady), { timeout: 30_000 }).toBe(true);
  await page.locator('#load-input').setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(recording(frames))) });
  await expect(page.locator('#dev-status')).toContainText(`Replaying ${name}`);
}

test('replay: both hands pinch → a string appears, the skeleton takes its colour, and it pins', { tag: '@tracker' }, async ({ page }) => {
  await replay(page, 'string.json', stringScenario());
  // While pinching: both hands fade (150 ms) to the Guitar colour and show its name.
  // Sampled every frame: the pinch lasts only 0.6 s.
  const seen = await page.evaluate(async () => {
    const api = (window as unknown as { __taut: { state(): State } }).__taut;
    const rgbOf = (hex: string) => {
      const n = parseInt(hex.slice(1), 16);
      return `rgb(${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255})`;
    };
    const t0 = performance.now();
    while (performance.now() - t0 < 6000) {
      await new Promise((r) => requestAnimationFrame(r));
      const s = api.state();
      const g = s.handColours.filter((h) => h.tag === 'Guitar' && h.colour === rgbOf(s.instrumentColours.guitar!));
      if (g.length === 2) return { live: s.strings[0]?.state ?? null };
    }
    return null;
  });
  expect(seen).toEqual({ live: 'live' });
  // The string exists and is drawn on screen.
  await expect.poll(async () => (await state(page)).strings.find((x) => x.state === 'pinned')?.instrument, { timeout: 5000 }).toBe('guitar');
  const str = (await state(page)).strings[0]!;
  expect(str.screen).not.toBeNull();
  expect(str.note).toMatch(/^[A-G]♯?\d$/);
  // After letting go the hands fade back to the default colour.
  await expect.poll(async () => (await state(page)).handColours.every((h) => h.tag === null)).toBe(true);
  // The HUD counts it.
  await expect(page.locator('#string-count')).toHaveText('1/6');
});

test('sound: every instrument is in tune (within 5 cents) and 40 notes at once stay under −1 dBFS (OfflineAudioContext)', async ({ page }) => {
  await page.goto('./?dev');
  const r = await page.evaluate(() =>
    (window as unknown as { __taut: { audioSelfTest(): Promise<{ pitches: { instrument: string; midi: number; cents: number }[]; polyphony: { peakDb: number; peak: number }; styles: { style: string; peak: number; endPeak: number }[] }> } }).__taut.audioSelfTest(),
  );
  expect(r.pitches).toHaveLength(12);
  for (const p of r.pitches) expect(Math.abs(p.cents), `${p.instrument} ${p.midi}: ${p.cents} cents`).toBeLessThan(5);
  expect(r.polyphony.peakDb).toBeLessThanOrEqual(-1 + 1e-3);
  expect(r.polyphony.peak).toBeGreaterThan(0.3);
  expect(r.styles).toHaveLength(7);
  for (const s of r.styles) {
    expect(s.peak, s.style).toBeGreaterThan(0.02);
    if (s.style === 'drone') expect(s.endPeak, s.style).toBeGreaterThan(0.01);
    else expect(s.endPeak, s.style).toBeLessThan(0.01);
  }
  console.log('audio self-test', JSON.stringify(r));
});

test('six strings vibrating with two coloured hands: render time', { tag: '@tracker' }, async ({ page }) => {
  await replay(page, 'six.json', sixStringsScenario(12000));
  await expect.poll(async () => (await state(page)).strings.filter((s) => s.state === 'pinned').length, { timeout: 15000 }).toBe(6);
  await expect.poll(async () => (await state(page)).handColours.filter((h) => h.tag === 'Bass').length, { timeout: 5000 }).toBe(2);
  const samples: number[] = [];
  for (let i = 0; i < 8; i++) {
    await page.evaluate(() => (window as unknown as { __taut: { pluckAll(): void } }).__taut.pluckAll());
    await page.waitForTimeout(500);
    samples.push((await state(page)).drawMs);
  }
  const s = await state(page);
  expect(s.strings).toHaveLength(6);
  console.log(`render ms with 6 vibrating strings + 2 coloured hands: ${samples.map((x) => x.toFixed(2)).join(', ')}`);
  expect(Math.max(...samples)).toBeLessThan(16);
});

type Api = { __taut: { state(): State; pluckAll(): void } };

test('effects: plucks and deleting give a few particles, never more than the pool, and they are gone soon after', { tag: '@tracker' }, async ({ page }) => {
  await replay(page, 'six.json', sixStringsScenario(20000));
  await expect.poll(async () => (await state(page)).strings.filter((s) => s.state === 'pinned').length, { timeout: 15000 }).toBe(6);
  const seen = await page.evaluate(async () => {
    const { state, pluckAll } = (window as unknown as Api).__taut;
    let most = 0;
    // Ten flicks of every string in a second.
    for (let i = 0; i < 10; i++) {
      pluckAll();
      await new Promise((r) => setTimeout(r, 100));
      most = Math.max(most, state().particles);
    }
    return most;
  });
  expect(seen).toBeGreaterThan(0);
  expect(seen).toBeLessThanOrEqual(96);
  await page.getByRole('button', { name: 'Clear all' }).click();
  const dust = (await state(page)).particles;
  expect(dust).toBeGreaterThan(6);
  expect(dust).toBeLessThanOrEqual(96);
  await expect.poll(async () => (await state(page)).particles, { timeout: 5000 }).toBe(0);
});

test('reduced motion: strings still answer a flick, with no particles', { tag: '@tracker' }, async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await replay(page, 'six.json', sixStringsScenario(20000));
  await expect.poll(async () => (await state(page)).strings.filter((s) => s.state === 'pinned').length, { timeout: 15000 }).toBe(6);
  const seen = await page.evaluate(async () => {
    const { state, pluckAll } = (window as unknown as Api).__taut;
    pluckAll();
    let most = state().particles;
    for (let i = 0; i < 10; i++) {
      await new Promise((r) => requestAnimationFrame(r));
      most = Math.max(most, state().particles);
    }
    return most;
  });
  expect(seen).toBe(0);
  await page.getByRole('button', { name: 'Clear all' }).click();
  expect((await state(page)).particles).toBe(0);
});

for (const [w, h, name] of [
  [390, 844, 'portrait'],
  [844, 390, 'landscape'],
] as const) {
  test.describe(`phone ${name} ${w}×${h}`, () => {
    // bypassCSP: lets the test add a style that forces normally-hidden pieces into view.
    test.use({ viewport: { width: w, height: h }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, bypassCSP: true });

    test('UI pieces never overlap (logo, readout, hints, slow-tracking message, Looking…, controls, palette, dev tools)', { tag: '@tracker' }, async ({ page }) => {
      await page.goto('./?dev=1');
      await page.getByRole('button', { name: 'Start camera' }).click();
      await expect.poll(async () => (await state(page)).mode, { timeout: 45_000 }).toBe('live');
      // The fake camera shows no hands: "Looking for your hands…" stays up.
      await expect(page.locator('#looking')).toBeVisible();
      await page.evaluate(() => (window as unknown as { __taut: { toast(t: string): void } }).__taut.toast('Six strings is the limit — the oldest one faded away'));
      // Show the distance hint and the Switch player button too (the app hides them each frame when not needed).
      await page.addStyleTag({ content: '#distance-hint[hidden], #toast[hidden], #camera-fps-hint[hidden], #slow-hint[hidden] { display: block !important } #switch-button[hidden] { display: inline-block !important }' });
      await expect(page.locator('#distance-hint')).toBeVisible();
      await expect(page.locator('#switch-button')).toBeVisible();
      await expect(page.locator('#hud')).toBeVisible();
      await page.waitForTimeout(400);
      await page.screenshot({ path: `test-results/layout-${name}.png` });
      // The instrument palette is shown by default (picker mode).
      await expect(page.locator('#palette')).toBeVisible();
      // All three hints at once (the slow-camera one too): the worst case for the middle of a phone screen.
      // The slow-tracking message is the longest; the app never shows it with the slow-camera one, but both at once is
      // the worst case.
      const ids = ['video-button', 'topbar', 'debug-readout', 'distance-hint', 'camera-fps-hint', 'slow-hint', 'toast', 'looking', 'hud', 'dev-panel', 'palette', 'style-button'];
      const boxes: { id: string; x: number; y: number; width: number; height: number }[] = [];
      for (const id of ids) {
        const el = page.locator(`#${id}, .${id}`).first();
        if (!(await el.isVisible())) continue;
        const b = await el.boundingBox();
        if (b) boxes.push({ id, ...b });
      }
      expect(boxes.map((b) => b.id)).toEqual(expect.arrayContaining(['video-button', 'topbar', 'debug-readout', 'distance-hint', 'camera-fps-hint', 'slow-hint', 'toast', 'looking', 'hud', 'dev-panel', 'palette', 'style-button']));
      const overlaps: string[] = [];
      for (let i = 0; i < boxes.length; i++)
        for (let j = i + 1; j < boxes.length; j++) {
          const a = boxes[i]!;
          const b = boxes[j]!;
          if (a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height) overlaps.push(`${a.id} × ${b.id}`);
        }
      expect(overlaps).toEqual([]);
      // Everything on screen, inside the viewport.
      for (const b of boxes) {
        expect(b.x, b.id).toBeGreaterThanOrEqual(0);
        expect(b.y, b.id).toBeGreaterThanOrEqual(0);
        expect(b.x + b.width, b.id).toBeLessThanOrEqual(w);
        expect(b.y + b.height, b.id).toBeLessThanOrEqual(h);
      }
      // Controls: bottom in portrait (thumb reach), right side in landscape.
      const hud = boxes.find((b) => b.id === 'hud')!;
      if (name === 'portrait') expect(hud.y + hud.height).toBeGreaterThan(h - 120);
      else expect(hud.x + hud.width).toBeGreaterThan(w - 120);
    });
  });
}

test.describe('several people', () => {
  test('Switch player asks first, then clears the strings and hands over', { tag: '@tracker' }, async ({ page }) => {
    await replay(page, 'two-people.json', twoPeopleScenario(20000));
    await expect.poll(async () => (await state(page)).strings.filter((s) => s.state === 'pinned').length, { timeout: 5000 }).toBe(1);
    const before = await state(page);
    expect(before.people).toHaveLength(2);
    expect(before.mainPlayer).not.toBeNull();
    // The non-main person's hands are grey.
    expect(before.handColours.filter((h) => !h.main)).toHaveLength(2);
    await expect(page.locator('#switch-button')).toBeVisible();

    // Cancel: nothing changes.
    await page.locator('#switch-button').click();
    await expect(page.getByRole('alertdialog')).toBeVisible();
    await expect(page.getByRole('alertdialog')).toContainText('Switch to this player? Your strings will be cleared.');
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByRole('alertdialog')).toBeHidden();
    expect((await state(page)).mainPlayer).toBe(before.mainPlayer);
    expect((await state(page)).strings).toHaveLength(1);

    // Switch: strings cleared, the other person is main.
    await page.locator('#switch-button').click();
    await page.getByRole('button', { name: 'Switch', exact: true }).click();
    await expect.poll(async () => (await state(page)).strings.length, { timeout: 2000 }).toBe(0);
    const after = await state(page);
    expect(after.mainPlayer).not.toBe(before.mainPlayer);
    await expect(page.locator('#toast')).toContainText('strings cleared');
  });

  test('the switch question closes when the app settles it by itself', { tag: '@tracker' }, async ({ page }) => {
    await replay(page, 'two-people.json', twoPeopleScenario(20000));
    await expect.poll(async () => (await state(page)).strings.filter((x) => x.state === 'pinned').length, { timeout: 5000 }).toBe(1);
    await page.locator('#switch-button').click();
    await expect(page.getByRole('alertdialog')).toBeVisible();
    // Settled without its buttons (as when a takeover confirms itself after 8 s): the box must not stay open.
    await page.evaluate(() => (window as unknown as { __taut: { act(a: unknown): void } }).__taut.act({ type: 'confirm', accept: true }));
    await expect(page.getByRole('alertdialog')).toBeHidden();
  });

  test('tapping on another person switches to them (no strings: no question)', { tag: '@tracker' }, async ({ page }) => {
    await replay(page, 'two-people.json', twoPeopleScenario(20000));
    await expect.poll(async () => (await state(page)).strings.length, { timeout: 5000 }).toBe(1);
    // Clear the strings first, so the switch needs no confirm.
    await page.getByRole('button', { name: 'Clear all' }).click();
    await expect.poll(async () => (await state(page)).strings.length, { timeout: 2000 }).toBe(0);
    const s = await state(page);
    const other = s.people.find((p) => p.id !== s.mainPlayer)!;
    await page.mouse.click(other.screen.x, other.screen.y);
    await expect.poll(async () => (await state(page)).mainPlayer).toBe(other.id);
    await expect(page.getByRole('alertdialog')).toBeHidden();
  });
});
