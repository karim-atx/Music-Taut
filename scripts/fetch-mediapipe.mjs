// Prepares the MediaPipe files that Taut serves from public/, so the app never
// loads anything from a CDN at runtime.
//
// - wasm: copied from the installed @mediapipe/tasks-vision package into
//   public/wasm/ (git-ignored), so the wasm always matches the JS version.
// - models: public/models/hand_landmarker.task and
//   public/models/pose_landmarker_lite.task are committed to the repo. They are
//   not part of the npm package. This script only checks their checksums, and
//   downloads a missing one from Google's official URL.
//
// Runs automatically before `npm run dev`, `npm run build` and `npm run test:e2e`.

import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const WASM_SRC = join(root, 'node_modules/@mediapipe/tasks-vision/wasm');
const WASM_DEST = join(root, 'public/wasm');
// Only the ES module build: src/tracking/files.ts loads it with import(), in the workers and on the page.
const WASM_FILES = ['vision_wasm_module_internal.js', 'vision_wasm_module_internal.wasm'];

// Both models are committed to the repo (not part of the npm package). This
// script checks their checksums, and downloads a missing one from Google's
// official URL.
const MODELS = [
  {
    path: join(root, 'public/models/hand_landmarker.task'),
    url: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
    sha256: 'fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1',
  },
  {
    // Pose Landmarker (lite): tells whose hands are whose when several people are on camera.
    path: join(root, 'public/models/pose_landmarker_lite.task'),
    url: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
    sha256: '59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a',
  },
];

function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

// (Empty first: an older checkout had other files here, which would end up in the site.)
rmSync(WASM_DEST, { recursive: true, force: true });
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

for (const model of MODELS) {
  if (!existsSync(model.path)) {
    console.log(`Model missing, downloading from ${model.url}`);
    const res = await fetch(model.url);
    if (!res.ok) {
      console.error(`Download failed: HTTP ${res.status}`);
      process.exit(1);
    }
    mkdirSync(dirname(model.path), { recursive: true });
    writeFileSync(model.path, Buffer.from(await res.arrayBuffer()));
  }
  const actual = sha256(readFileSync(model.path));
  if (actual !== model.sha256) {
    console.error(
      `${model.path} has an unexpected checksum.\n  expected ${model.sha256}\n  got      ${actual}\n` +
        'If you replaced the model on purpose, update its sha256 here and in THIRD_PARTY.md.',
    );
    process.exit(1);
  }
}
console.log('MediaPipe models OK.');
