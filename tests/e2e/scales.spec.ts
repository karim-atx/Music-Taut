/** Scale, octave and volume in the running app (ui/soundSettings.ts): new strings take them, and they are remembered. */
import { expect, test, type Page } from '@playwright/test';

type S = { strings: { note: string }[] };
type Hook = { state(): S; act(a: unknown): void; soundSettings: { scale: string; volume: number; octave(i: string): number; setScale(s: string): void; setOctave(i: string, o: number): void; setVolume(v: number): void } };
const app = <T>(page: Page, f: (t: Hook) => T) => page.evaluate(`(${f.toString()})(window.__taut)`) as Promise<T>;
const makeLongest = (page: Page) => app(page, (t) => t.act({ type: 'make', a: { x: -0.4, y: 0 }, b: { x: 0.4, y: 0 }, palm: 0.1, instrument: 'oud' }));

test('new strings take the chosen scale and octave; strings on screen keep their note; remembered', async ({ page }) => {
  await page.goto('./?dev=1');
  await page.getByRole('button', { name: 'Play by touch' }).click();
  await makeLongest(page);
  await app(page, (t) => {
    t.soundSettings.setScale('bayati');
    t.soundSettings.setOctave('oud', 1);
    t.soundSettings.setVolume(0.3);
  });
  await makeLongest(page);
  expect((await app(page, (t) => t.state().strings)).map((s) => s.note)).toEqual(['A2', 'A3']);
  await page.reload();
  await page.getByRole('button', { name: 'Play by touch' }).click();
  expect(await app(page, (t) => [t.soundSettings.scale, t.soundSettings.octave('oud'), t.soundSettings.volume])).toEqual(['bayati', 1, 0.3]);
  // Eight notes up from A: E half flat is the fifth note of this window (A B♭ C D E½♭).
  await app(page, (t) => t.act({ type: 'make', a: { x: -0.3, y: 0 }, b: { x: 0.1286 + 0.1, y: 0 }, palm: 0.1, instrument: 'oud' }));
  expect((await app(page, (t) => t.state().strings))[0]!.note).toBe('E½♭4');
});
