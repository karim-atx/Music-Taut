import { describe, expect, it } from 'vitest';
import { checkSupport, wasmSimd } from '../../src/tracking/support';

describe('browser support check (Round 3)', () => {
  it('Node has WebAssembly SIMD, as every browser Taut supports does', () => {
    expect(wasmSimd()).toBe(true);
  });

  it('no SIMD (Safari before 16.4): asks to update', () => {
    const noSimd = { validate: () => false } as unknown as typeof WebAssembly;
    const s = checkSupport({ wasm: noSimd, secure: true, camera: true });
    expect(s.ok).toBe(false);
    expect(s.message).toMatch(/update/);
  });

  it('no WebAssembly, an insecure page, no camera API: each says what to do', () => {
    expect(checkSupport({ wasm: undefined, secure: true, camera: true }).message).toMatch(/WebAssembly/);
    expect(checkSupport({ secure: false, camera: true }).message).toMatch(/https/);
    expect(checkSupport({ secure: true, camera: false }).message).toMatch(/camera/);
    expect(checkSupport({ secure: true, camera: true })).toEqual({ ok: true });
  });
});
