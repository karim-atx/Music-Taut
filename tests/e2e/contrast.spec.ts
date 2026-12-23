/** The selected instrument chip's text is readable on its colour: contrast at least 4.5:1 (WCAG AA), light and dark. */
import { expect, test } from '@playwright/test';

for (const scheme of ['light', 'dark'] as const) {
  test(`${scheme} mode: every selected instrument chip has text at 4.5:1 or more`, { tag: '@tracker' }, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('./?dev=1');
    await page.getByRole('button', { name: 'Start camera' }).click();
    await expect(page.locator('#palette')).toBeVisible({ timeout: 45_000 });
    const chips = page.locator('#palette button');
    const n = await chips.count();
    expect(n).toBe(6);
    for (let i = 0; i < n; i++) {
      const chip = chips.nth(i);
      await chip.click();
      await expect(chip).toHaveAttribute('aria-pressed', 'true');
      const ratio = await chip.evaluate((el) => {
        const rgb = (c: string) => (c.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
        const lum = (c: number[]) => {
          const [r, g, b] = c.map((v) => {
            const s = v / 255;
            return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
          });
          return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
        };
        const cs = getComputedStyle(el);
        const [hi, lo] = [lum(rgb(cs.color)), lum(rgb(cs.backgroundColor))].sort((a, b) => b - a);
        return (hi! + 0.05) / (lo! + 0.05);
      });
      expect(ratio, `${await chip.textContent()} (${scheme})`).toBeGreaterThanOrEqual(4.5);
    }
  });
}
