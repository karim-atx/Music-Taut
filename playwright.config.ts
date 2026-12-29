import { defineConfig, devices } from '@playwright/test';

/** TAUT_PORT (or PORT): another port, when another copy of the project is already serving on this machine. */
const PORT = Number(process.env.TAUT_PORT || process.env.PORT) || 4173;

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    // The app; the landing page is one level up (tests/e2e/landing.spec.ts).
    baseURL: `http://localhost:${PORT}/Music-Taut/play/`,
    trace: 'retain-on-failure',
    // The offline copy (src/offline) has its own test; elsewhere it would only fetch 30 MB per test.
    serviceWorkers: 'block',
    // Not a first visit, so the guide stays out of the way (tests/e2e/guide.spec.ts is a first visit).
    storageState: { cookies: [], origins: [{ origin: `http://localhost:${PORT}`, localStorage: [{ name: 'taut.guide', value: '1' }] }] },
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        permissions: ['camera'],
        launchOptions: {
          // Chromium's built-in fake camera: a moving test pattern instead of a webcam.
          args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
        },
      },
    },
    {
      // Firefox's built-in fake camera (a test pattern) with the permission prompt off.
      // Tests tagged @tracker need hand tracking, which needs WebGL. GitHub's machine gives Firefox none
      // (scripts/ci/firefox-webgl.mjs checks and sets TAUT_FIREFOX_NO_WEBGL), so there only those are left out.
      name: 'firefox',
      ...(process.env.TAUT_FIREFOX_NO_WEBGL === '1' ? { grepInvert: /@tracker/ } : {}),
      use: {
        ...devices['Desktop Firefox'],
        launchOptions: {
          firefoxUserPrefs: { 'media.navigator.streams.fake': true, 'media.navigator.permission.disabled': true },
        },
      },
    },
    {
      // WebKit (Safari's engine) has no fake camera in Playwright: only the tests that replay recordings (no camera),
      // plus the page load and sound checks, and the pictures of the outro.
      name: 'webkit',
      use: { ...devices['Desktop Safari'] },
      grep: /home page loads|no WebGL|replays a landmark recording|sound: every instrument|replay: both hands pinch|six strings vibrating|instrument picker: tap a chip|several people|session logged in the browser replays|the outro is drawn/,
    },
  ],
  webServer: {
    command: `npm run build && npm run preview -- --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}/Music-Taut/`,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
});
