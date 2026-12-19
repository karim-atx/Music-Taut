/**
 * Can this browser run hand tracking at all? (Round 3, browsers.) Checked
 * before the camera starts, so an old browser gets a clear message instead
 * of a failure deep inside MediaPipe.
 *
 * - WebAssembly with SIMD: Taut bundles only MediaPipe's SIMD build. Safari
 *   before 16.4 has no wasm SIMD (Chrome 91+, Firefox 89+ and Safari 16.4+ do).
 * - A camera API (navigator.mediaDevices.getUserMedia), which browsers give
 *   only on secure pages (https or localhost).
 */

/** The smallest module that uses a SIMD instruction (the probe from wasm-feature-detect). */
const SIMD_PROBE = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);

export interface Support {
  ok: boolean;
  /** Shown to the player when not ok. */
  message?: string;
}

export function wasmSimd(wasm: typeof WebAssembly | undefined = globalThis.WebAssembly): boolean {
  try {
    return !!wasm && typeof wasm.validate === 'function' && wasm.validate(SIMD_PROBE);
  } catch {
    return false;
  }
}

export function checkSupport(env: { wasm?: typeof WebAssembly | undefined; secure?: boolean; camera?: boolean } = {}): Support {
  const wasm = 'wasm' in env ? env.wasm : globalThis.WebAssembly;
  const secure = env.secure ?? globalThis.isSecureContext !== false;
  const camera = env.camera ?? (typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia);
  if (!wasm) return { ok: false, message: 'This browser cannot run hand tracking (no WebAssembly). Please use a recent Chrome, Edge, Firefox or Safari.' };
  if (!wasmSimd(wasm)) {
    return { ok: false, message: 'This browser is too old for hand tracking. Please update it (Safari 16.4 or later, or a recent Chrome, Edge or Firefox).' };
  }
  if (!secure) return { ok: false, message: 'The camera only works on a secure page. Please open Taut with https://.' };
  if (!camera) return { ok: false, message: 'This browser does not let pages use the camera. Please use a recent Chrome, Edge, Firefox or Safari.' };
  return { ok: true };
}
