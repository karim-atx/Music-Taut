import { describe, expect, it } from 'vitest';
import { NO_WEBGL_MESSAGE, checkSupport, checkTracking, hasWebGL, wasmSimd } from '../../src/tracking/support';

describe('browser support check (Round 3)', () => {
  it('Node has WebAssembly SIMD, as every browser Taut supports does', () => {
    expect(wasmSimd()).toBe(true);
  });

  it('no SIMD (Safari before 16.4): asks to update', () => {
    const noSimd = { validate: () => false } as unknown as typeof WebAssembly;
    const s = checkSupport({ wasm: noSimd, secure: true, camera: true });
    expect(s.ok).toBe(false);
    expect(s.message).toMatch(/update/);
    // Cannot unpack the models (Firefox before 113): the same.
    expect(checkTracking({ unpack: false }).message).toBe(s.message);
  });

  it('no WebAssembly, an insecure page, no camera API: each says what to do', () => {
    expect(checkSupport({ wasm: undefined, secure: true, camera: true }).message).toMatch(/WebAssembly/);
    expect(checkSupport({ secure: false, camera: true }).message).toMatch(/https/);
    expect(checkSupport({ secure: true, camera: false }).message).toMatch(/camera/);
    expect(checkSupport({ secure: true, camera: true })).toEqual({ ok: true });
  });
});

describe('WebGL check: MediaPipe reads every image through WebGL, even on the CPU', () => {
  it('no WebGL: says so and what to do, before the camera or the model', () => {
    const t = checkTracking({ webgl: false });
    expect(t.ok).toBe(false);
    expect(t.message).toBe(NO_WEBGL_MESSAGE);
    expect(t.message).toMatch(/hardware acceleration/);
    expect(checkSupport({ webgl: false, secure: true, camera: true }).message).toBe(NO_WEBGL_MESSAGE);
  });

  it('WebGL present, or no canvas to ask (Node): no WebGL message', () => {
    expect(checkTracking({ webgl: true })).toEqual({ ok: true });
    expect(checkTracking({ webgl: undefined })).toEqual({ ok: true });
    expect(hasWebGL()).toBeUndefined();
  });
});
