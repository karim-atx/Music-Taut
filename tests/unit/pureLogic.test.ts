/**
 * `src/gestures` and `src/model` are pure logic (CLAUDE.md, PLAN.md Tech stack): landmark frames in, events out,
 * no DOM, camera, canvas or audio, so they can be tested without hardware. This test reads every file in those
 * folders, and every file they import (relatively, transitively), and fails on a browser API or on an import from
 * a folder that is about the screen, the camera or the sound.
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const PURE = ['src/gestures', 'src/model'];

/** Browser globals and types for the DOM, camera, canvas and audio. Property access (`x.window`) does not count. */
const FORBIDDEN = [
  'document', 'window', 'navigator', 'localStorage', 'sessionStorage', 'globalThis.document',
  'HTMLElement', 'HTMLVideoElement', 'HTMLCanvasElement', 'HTMLAudioElement', 'HTMLImageElement', 'Element', 'Node',
  'CanvasRenderingContext2D', 'OffscreenCanvas', 'OffscreenCanvasRenderingContext2D', 'Path2D', 'ImageBitmap', 'ImageData', 'VideoFrame',
  'AudioContext', 'OfflineAudioContext', 'BaseAudioContext', 'AudioNode', 'AudioParam', 'AudioBuffer', 'AudioWorkletNode', 'GainNode',
  'MediaStream', 'MediaStreamTrack', 'MediaRecorder', 'getUserMedia',
  'requestAnimationFrame', 'cancelAnimationFrame', 'requestVideoFrameCallback', 'matchMedia', 'Worker',
];
const FORBIDDEN_RE = new RegExp(`(?<![.\\w$])(${FORBIDDEN.map((w) => w.replace('.', '\\.')).join('|')})(?![\\w$])`);
/** Folders a pure file may not import from. */
const IMPURE_DIRS = ['src/camera', 'src/audio', 'src/render', 'src/ui', 'src/dev', 'src/landing', 'src/record'];
/** Packages that touch the browser. */
const IMPURE_PACKAGES = ['@mediapipe/'];

function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
}

function filesIn(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? filesIn(join(dir, e.name)) : /\.ts$/.test(e.name) && !e.name.endsWith('.d.ts') ? [join(dir, e.name)] : [],
  );
}

/**
 * Imports that run code: `import … from`, `export … from` and `import('…')` calls. Type-only imports (`import type`,
 * `export type`, and `import('…').Name` in a type) are erased by the compiler, so they are not followed.
 */
function importsOf(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/(?:^|\n)\s*(import|export)\s+(type\s)?[^'"]*?from\s+['"]([^'"]+)['"]/g)) if (!m[2]) out.push(m[3]!);
  for (const m of src.matchAll(/import\(\s*['"]([^'"]+)['"]\s*\)(?!\s*\.)/g)) out.push(m[1]!);
  return out;
}

/** Names a file declares itself (a local `window` is not the browser's). */
function ownNames(src: string): Set<string> {
  return new Set([...src.matchAll(/\b(?:const|let|var|function|class)\s+([A-Za-z_$][\w$]*)/g)].map((m) => m[1]!));
}

function resolveTs(from: string, spec: string): string | null {
  const base = join(dirname(from), spec);
  for (const p of [base, `${base}.ts`, join(base, 'index.ts')]) if (/\.ts$/.test(p) && existsSync(join(ROOT, p))) return p;
  return null; // JSON and other assets
}

interface Problem { file: string; what: string }

/** Every file reachable from the pure folders, with what each does wrong. */
function check(): { files: string[]; problems: Problem[] } {
  const seen = new Set<string>();
  const queue = PURE.flatMap(filesIn);
  const problems: Problem[] = [];
  while (queue.length) {
    const file = queue.shift()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const code = stripComments(readFileSync(join(ROOT, file), 'utf8'));
    const own = ownNames(code);
    for (const line of code.split('\n')) {
      const re = new RegExp(FORBIDDEN_RE.source, 'g');
      for (const m of line.matchAll(re)) if (!own.has(m[1]!)) problems.push({ file, what: `uses ${m[1]}: ${line.trim().slice(0, 80)}` });
    }
    for (const spec of importsOf(code)) {
      if (IMPURE_PACKAGES.some((p) => spec.startsWith(p))) problems.push({ file, what: `imports ${spec}` });
      if (!spec.startsWith('.')) continue;
      const target = resolveTs(file, spec);
      if (!target) continue;
      const dir = IMPURE_DIRS.find((d) => !relative(d, target).startsWith('..'));
      if (dir) problems.push({ file, what: `imports ${target} (${dir})` });
      else queue.push(target);
    }
  }
  return { files: [...seen], problems };
}

describe('pure logic: src/gestures and src/model', () => {
  it('use no DOM, camera, canvas or audio, directly or through what they import', () => {
    const { files, problems } = check();
    expect(files.length).toBeGreaterThan(15);
    expect(problems).toEqual([]);
  });

  it('the check catches each kind of breach', () => {
    for (const bad of ['const c = document.createElement("canvas");', 'new AudioContext()', 'navigator.mediaDevices.getUserMedia({})', 'let x: CanvasRenderingContext2D;', 'requestAnimationFrame(f)']) {
      expect(FORBIDDEN_RE.test(stripComments(bad)), bad).toBe(true);
    }
    for (const fine of ['// draws on the canvas with document order', 'state.window = 3', 'const windowMs = 300', 'performance.now()', '/* new AudioContext() */']) {
      expect(FORBIDDEN_RE.test(stripComments(fine)), fine).toBe(false);
    }
    expect(importsOf("import { x } from '../render/strings';\nexport { y } from './z';\nimport type { T } from './t';\nlet a: import('./u').U;\nconst b = await import('./v');")).toEqual(['../render/strings', './z', './v']);
    expect(ownNames('const window = 5;').has('window')).toBe(true);
  });
});
