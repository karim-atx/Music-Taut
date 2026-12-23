/** Songs and the loop on screen, played by touch actions, with the real sound engine; and the sound setting. */
import { expect, test, type Page } from '@playwright/test';

type Loop = { state: string; layers: number; seconds: number };
type S = { mode: string; audio: { state: string } | null; song: { id: string; at: number; next: number | null; done: boolean } | null; looper: Loop | null; space: string; strings: { id: number; state: string; midi: number; instrument: string; swing: number; screen: { x: number; y: number }[] }[] };
type Api = { __taut: { state(): S; act(a: unknown): void } };
const state = (page: Page) => page.evaluate(() => (window as unknown as Api).__taut.state());
const act = (page: Page, a: unknown) => page.evaluate((x) => (window as unknown as Api).__taut.act(x), a);
const pluck = (page: Page, stringId: number) => act(page, { type: 'pluck', stringId, strength: 0.8, position: 0.3, direction: 1 });

async function open(page: Page): Promise<void> {
  await page.goto('./?dev=1');
  await page.locator('#dev-details > summary').click();
  await page.getByRole('button', { name: 'Play by touch' }).click();
  await expect.poll(async () => (await state(page)).mode).toBe('touch');
}

test('a song: its strings are set up, only the lit one counts, and it ends with the strings left to play', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Harp' }).click();
  await page.getByRole('button', { name: 'Songs' }).click();
  await page.getByRole('button', { name: /Mary Had a Little Lamb/ }).click();
  await expect(page.locator('#song-card')).toBeVisible();
  await expect(page.locator('#palette')).toBeHidden();
  const s = await state(page);
  expect(s.strings.filter((x) => x.state === 'pinned').map((x) => x.instrument)).toEqual(['harp', 'harp', 'harp', 'harp']);
  await page.waitForTimeout(350);
  const wrong = s.strings.find((x) => x.id !== s.song!.next)!.id;
  await pluck(page, wrong);
  expect((await state(page)).song!.at).toBe(0);
  for (let i = 0; i < 26; i++) {
    await expect.poll(async () => {
      const now = await state(page);
      if (now.song!.at === i) await pluck(page, now.song!.next!);
      return (await state(page)).song!.at;
    }, { intervals: [60] }).toBe(i + 1);
  }
  await expect(page.locator('#song-title')).toHaveText('You played it!');
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.locator('#song-card')).toBeHidden();
  await expect(page.locator('#palette')).toBeVisible();
  expect((await state(page)).strings.filter((x) => x.state === 'pinned')).toHaveLength(4);
  // Clearing the strings in the middle of one ends it.
  await page.getByRole('button', { name: 'Songs' }).click();
  await page.getByRole('button', { name: /Jingle Bells/ }).click();
  await page.getByRole('button', { name: 'Clear all' }).click();
  await expect(page.locator('#song-card')).toBeHidden();
});

test('a loop: starts with the first note, closes by itself, moves its string, plays on over Clear all, and ends', async ({ page }) => {
  await open(page);
  await act(page, { type: 'make', a: { x: -0.3, y: 0 }, b: { x: 0.3, y: 0 }, palm: 0.14, instrument: 'violin' });
  await page.waitForTimeout(400);
  const loop = page.locator('#loop-button');
  const phase = async () => (await state(page)).looper?.state;
  // A machine without a sound device (GitHub's, in Firefox) never starts the sound, and a loop needs its clock.
  const sounding = async () => (await state(page)).audio?.state === 'running';
  for (let i = 0; i < 25 && !(await sounding()); i++) await page.waitForTimeout(200);
  test.skip(!(await sounding()), 'no sound on this machine');
  await loop.click();
  await expect(loop).toHaveText('Play…');
  await expect(page.locator('#songs-button')).toBeHidden();
  const id = (await state(page)).strings[0]!.id;
  for (let i = 0; i < 4; i++) {
    await pluck(page, id);
    await page.waitForTimeout(300);
  }
  await expect.poll(phase).toBe('recording');
  await expect.poll(phase, { timeout: 8000 }).toBe('playing');
  expect((await state(page)).looper).toMatchObject({ layers: 1 });
  // Nobody plays now: the string moves by itself.
  await page.waitForTimeout(1500);
  await expect.poll(async () => (await state(page)).strings[0]!.swing, { timeout: 4000 }).toBeGreaterThan(0.1);
  await loop.click();
  await expect(loop).toHaveText('Play…');
  await pluck(page, id);
  await expect(loop).toHaveText('Layer 2');
  await expect.poll(async () => (await state(page)).looper!.layers, { timeout: 8000 }).toBe(2);
  await page.getByRole('button', { name: 'Clear all' }).click();
  await page.waitForTimeout(300);
  expect(await phase()).toBe('playing');
  await page.getByRole('button', { name: 'Take back the last layer' }).click();
  await expect.poll(async () => (await state(page)).looper!.layers).toBe(1);
  await page.getByRole('button', { name: 'End the loop' }).click();
  await expect(loop).toHaveText('Loop');
  await expect(page.locator('#songs-button')).toBeVisible();
});

test('the sound of a hall or an echo is chosen in Settings and remembered', async ({ page }) => {
  await open(page);
  await page.locator('#settings-button').click();
  await page.locator('label', { hasText: /^Echo$/ }).click();
  await expect(page.locator('#space-hint')).toHaveText('Notes come back, softer each time.');
  await page.reload();
  await expect.poll(async () => (await state(page)).space).toBe('echo');
});
