# Third-party software and assets

Taut's own code is under the MIT licence (see `LICENSE`). It ships the
following third-party parts.

## MediaPipe Tasks Vision (`@mediapipe/tasks-vision` 1.4.0)

- What: the JavaScript library and WebAssembly runtime for hand tracking.
  The wasm files (`vision_wasm_internal.js`, `vision_wasm_internal.wasm`, and
  the ES-module build `vision_wasm_module_internal.js`,
  `vision_wasm_module_internal.wasm` used by the detection worker) are
  copied from the npm package into `public/wasm/` by
  `scripts/fetch-mediapipe.mjs` at build time, and served from this site.
- Source: https://www.npmjs.com/package/@mediapipe/tasks-vision ,
  https://github.com/google-ai-edge/mediapipe
- Licence: Apache License 2.0 (`node_modules/@mediapipe/tasks-vision/LICENSE`).
- Note: this version contains a usage logger that tries to send performance
  statistics to `https://odml.pa.googleapis.com/v1/log` every 60 seconds.
  Taut's Content-Security-Policy (`connect-src 'self'`, set in
  `vite.config.ts`) makes the browser block that request, so nothing is sent.
  Hand detection runs in a Web Worker, which does not inherit that policy, so
  the worker also replaces `fetch` with a version that refuses other servers
  (`src/tracking/networkGuard.ts`).

## MediaPipe Hand Landmarker model (`public/models/hand_landmarker.task`)

- What: the hand detection and 21-point hand landmark model (float16,
  version 1). It is not included in the npm package, so it was downloaded
  once and committed to this repository.
- Source: https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task
  (the official URL listed in Google's Hand Landmarker guide,
  https://ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker).
- SHA-256: `fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1`
  (checked by `scripts/fetch-mediapipe.mjs` on every build).
- Licence: Apache License 2.0, as stated in the section "Licensed under" of
  Google's model card, "Model Card Hand Tracking (Lite/Full) with Fairness",
  Oct 2021:
  https://storage.googleapis.com/mediapipe-assets/Model%20Card%20Hand%20Tracking%20(Lite_Full)%20with%20Fairness%20Oct%202021.pdf

## Fonts

- Space Grotesk (Bold), Inter (Regular, SemiBold) and JetBrains Mono (Medium),
  Latin subset only, bundled from the Fontsource npm packages
  `@fontsource/space-grotesk`, `@fontsource/inter` and
  `@fontsource/jetbrains-mono` and served from this site.
- Licence: SIL Open Font License 1.1 (see each package's `LICENSE` file).

## Brand artwork and illustrations

- What: the logo, favicon and wordmarks (`public/*.svg`) and the illustrations
  in `public/illustrations/`.
- Made for Taut with Perplexity's image generator.
- Licence: Creative Commons Attribution 4.0 International (CC BY 4.0),
  https://creativecommons.org/licenses/by/4.0/

## Development-only tools

Vite, TypeScript, Vitest and Playwright are used to build and test the app.
They are not shipped to users. Their licences are in `node_modules`.
