# Taut — notes for Claude Code

Taut is a browser app: the webcam tracks both hands, pinching with both hands draws a glowing string, and flicking the string plays it like a string instrument. It runs on laptops, desktops and phones, with no backend.

## Source of truth

- Read `docs/PLAN.md` before starting any task. When the plan and a guess disagree, the plan wins. If the plan is unclear or seems wrong, ask instead of improvising.
- Work one roadmap phase at a time (see "Roadmap and decisions" in the plan), one pull request per phase. Never start the next phase without being asked.
- End every pull request with a short "How to test by hand" list written for a non-developer.

## Stack

- Vite + TypeScript (strict mode). Plain TypeScript DOM for the UI; no UI framework unless the plan says so.
- Hand tracking: `@mediapipe/tasks-vision` Hand Landmarker. The model and wasm files are bundled in `public/`, never loaded from a CDN at runtime.
- Audio: Web Audio API with an AudioWorklet (Extended Karplus–Strong strings).
- Tests: Vitest for unit tests, Playwright (Chromium) for end-to-end tests.
- Hosting: GitHub Pages at `/Music-Taut/` (repository github.com/karim-atx/Music-Taut), so `vite.config.ts` must set `base: '/Music-Taut/'`.

## Rules

- No backend, no analytics, no third-party requests at runtime. Camera video never leaves the device.
- `src/gestures` and `src/model` are pure logic: no DOM, camera, canvas or audio calls. They take landmark frames and return events. Everything there must be unit-tested.
- Every change to gestures or sound comes with tests that use the landmark fixtures in `tests/fixtures/` or `OfflineAudioContext`.
- You cannot see a camera or hear audio. Use the dev tools from the plan (landmark replayer, touch mode, debug overlay, fake-camera Playwright tests) to check your work, and say clearly what still needs a human check.
- Brand assets are in `public/` (`logo.svg`, `favicon.svg`, `wordmark.svg` for dark backgrounds, `wordmark-light.svg` for light backgrounds). Colours, fonts and string drawing layers are specified in the plan; use those exact values.
- Accessibility: buttons are real `<button>` elements with labels; respect `prefers-reduced-motion`; no full-screen flashes.
- Never commit secrets. This project needs none.

## Commands (once phase 0 sets them up)

- `npm run dev` — local dev server
- `npm test` — unit tests
- `npm run test:e2e` — Playwright tests
- `npm run build` — production build
