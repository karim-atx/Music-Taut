/** Canvas colours, read from the CSS tokens so light and dark mode stay in one place. */

export interface CanvasTheme {
  mode: 'dark' | 'light';
  background: string;
  ink: string;
  muted: string;
  /** Fill drawn over the camera image: darkens it (dark) or washes it out (light). */
  cameraWash: string;
}

export function readTheme(): CanvasTheme {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string) => css.getPropertyValue(name).trim();
  const light = window.matchMedia('(prefers-color-scheme: light)').matches;
  return {
    mode: light ? 'light' : 'dark',
    background: v('--color-bg'),
    ink: v('--color-ink'),
    muted: v('--color-muted'),
    cameraWash: v('--camera-wash'),
  };
}

/** Calls `cb` with a fresh theme whenever the device switches light/dark mode. */
export function onThemeChange(cb: (t: CanvasTheme) => void): void {
  window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => cb(readTheme()));
}
