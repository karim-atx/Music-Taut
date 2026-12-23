/**
 * Light or dark: the player's choice (Settings), else the device's. The answer is `data-theme` on <html>, which the
 * styles, the canvas (render/theme.ts) and the landing page follow; public/theme.js sets it before the first paint.
 */
import { themeChoice, type ThemeChoice } from './choiceStore';

const deviceLight = window.matchMedia('(prefers-color-scheme: light)');
let choice: ThemeChoice = themeChoice.load();

function apply(): void {
  const theme = choice === 'auto' ? (deviceLight.matches ? 'light' : 'dark') : choice;
  document.documentElement.dataset.theme = theme;
  // The browser's own bars. (The landing page has one colour for both, without `media`.)
  for (const m of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"][media]')) m.content = theme === 'light' ? '#fff4e2' : '#15132b';
}

deviceLight.addEventListener('change', apply);
// Changed in another tab, or on the other page before coming back to this one.
window.addEventListener('storage', () => reload());
window.addEventListener('pageshow', (e) => e.persisted && reload());
function reload(): void {
  choice = themeChoice.load();
  apply();
}
apply();

export function chooseTheme(c: ThemeChoice): void {
  choice = c;
  themeChoice.save(c);
  apply();
}
