// Prepares the MediaPipe files that Taut serves from public/, so the app never
// loads anything from a CDN at runtime.
//
// - wasm: copied from the installed @mediapipe/tasks-vision package into
//   public/wasm/ (git-ignored), so the wasm always matches the JS version.
// - model: public/models/hand_landmarker.task is committed to the repo. It is
//   not part of the npm package. This script only checks its checksum, and
//   downloads it from Google's official URL if it is missing.
//
// Runs automatically before `npm run dev`, `npm run build` and `npm run test:e2e`.

import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const WASM_SRC = join(root, 'node_modules/@mediapipe/tasks-vision/wasm');
const WASM_DEST = join(root, 'public/wasm');
// The plain build is for the main thread (loaded with a <script> tag); the ES
// module build is for the detection worker (loaded with import()).
const WASM_FILES = [
  'vision_wasm_internal.js',
  'vision_wasm_internal.wasm',
  'vision_wasm_module_internal.js',
  'vision_wasm_module_internal.wasm',
];

const MODEL_PATH = join(root, 'public/models/hand_landmarker.task');
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
const MODEL_SHA256 = 'fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1';

function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

mkdirSync(WASM_DEST, { recursive: true });
for (const file of WASM_FILES) {
  const src = join(WASM_SRC, file);
  if (!existsSync(src)) {
    console.error(`Missing ${src}. Run "npm install" first.`);
    process.exit(1);
  }
  copyFileSync(src, join(WASM_DEST, file));
}
console.log(`MediaPipe wasm copied to public/wasm (${WASM_FILES.length} files).`);

if (!existsSync(MODEL_PATH)) {
  console.log(`Model missing, downloading from ${MODEL_URL}`);
  const res = await fetch(MODEL_URL);
  if (!res.ok) {
    console.error(`Download failed: HTTP ${res.status}`);
    process.exit(1);
  }
  mkdirSync(dirname(MODEL_PATH), { recursive: true });
  writeFileSync(MODEL_PATH, Buffer.from(await res.arrayBuffer()));
}
const actual = sha256(readFileSync(MODEL_PATH));
if (actual !== MODEL_SHA256) {
  console.error(
    `public/models/hand_landmarker.task has an unexpected checksum.\n  expected ${MODEL_SHA256}\n  got      ${actual}\n` +
      'If you replaced the model on purpose, update MODEL_SHA256 here and THIRD_PARTY.md.',
  );
  process.exit(1);
}
console.log('Hand Landmarker model OK.');
