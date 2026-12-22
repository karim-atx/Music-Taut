// CI only: does Playwright's Firefox have WebGL on this machine? Hand tracking needs it (MediaPipe reads every image
// through WebGL, even on the CPU), so without it the Firefox tests tagged @tracker cannot run here; the rest still do.
// Prints what it found, and on GitHub Actions sets TAUT_FIREFOX_NO_WEBGL=1 for the next steps (playwright.config.ts).
import { appendFileSync } from 'node:fs';
import { firefox } from '@playwright/test';

const browser = await firefox.launch();
const page = await browser.newPage();
const gl = await page.evaluate(() => {
  const c = document.createElement('canvas');
  const ctx = c.getContext('webgl2') ?? c.getContext('webgl');
  return ctx ? String(ctx.getParameter(ctx.RENDERER)) : null;
});
await browser.close();
console.log(`Firefox ${browser.version()}: ${gl ? `WebGL works (${gl})` : 'no WebGL'}.`);
if (!gl) {
  console.log('Firefox tests tagged @tracker are left out on this machine; see PLAN.md, Testing and quality checks.');
  if (process.env.GITHUB_ENV) appendFileSync(process.env.GITHUB_ENV, 'TAUT_FIREFOX_NO_WEBGL=1\n');
}
