/**
 * Measuring rendered audio in tests: the fundamental frequency and the peak
 * level. Pure; used by unit tests (Node) and the browser self-test
 * (OfflineAudioContext).
 */

/** Strength of frequency f in the signal (Hann-windowed DFT at one frequency). */
function power(x: Float32Array, sr: number, f: number): number {
  const n = x.length;
  const w = (2 * Math.PI * f) / sr;
  let re = 0;
  let im = 0;
  for (let i = 0; i < n; i++) {
    const h = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
    re += x[i]! * h * Math.cos(w * i);
    im -= x[i]! * h * Math.sin(w * i);
  }
  return re * re + im * im;
}

/**
 * The fundamental near `expected` Hz (searched within ±80 cents), to a small
 * fraction of a cent: a scan in 1-cent steps, then a parabola through the
 * peak and its neighbours.
 */
export function measureFrequency(x: Float32Array, sr: number, expected: number): number {
  const cents = (c: number) => expected * 2 ** (c / 1200);
  let bestC = 0;
  let bestP = -1;
  for (let c = -80; c <= 80; c += 1) {
    const p = power(x, sr, cents(c));
    if (p > bestP) {
      bestP = p;
      bestC = c;
    }
  }
  const a = Math.log(power(x, sr, cents(bestC - 1)) + 1e-30);
  const b = Math.log(bestP + 1e-30);
  const c = Math.log(power(x, sr, cents(bestC + 1)) + 1e-30);
  const den = a - 2 * b + c;
  const off = den !== 0 ? (0.5 * (a - c)) / den : 0;
  return cents(bestC + Math.max(-1, Math.min(1, off)));
}

export function centsOff(measured: number, expected: number): number {
  return 1200 * Math.log2(measured / expected);
}

export function peak(...channels: Float32Array[]): number {
  let p = 0;
  for (const ch of channels) for (let i = 0; i < ch.length; i++) p = Math.max(p, Math.abs(ch[i]!));
  return p;
}

/** RMS level of a stereo pair between two samples. */
export function rms(left: Float32Array, right: Float32Array, from = 0, to = left.length): number {
  let e = 0;
  for (let i = from; i < to; i++) e += left[i]! ** 2 + right[i]! ** 2;
  return Math.sqrt(e / Math.max(1, to - from));
}

/** How loud a sound is at its loudest: the highest RMS over any `seconds` long window. */
export function loudest(left: Float32Array, right: Float32Array, sr: number, seconds = 0.4): number {
  const w = Math.min(left.length, Math.round(sr * seconds));
  let m = 0;
  for (let i = 0; i + w <= left.length; i += Math.round(sr * 0.05)) m = Math.max(m, rms(left, right, i, i + w));
  return m;
}
