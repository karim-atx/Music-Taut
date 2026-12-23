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

/** Level of one partial (relative; compare two from the same sound). */
export function toneLevel(x: Float32Array, sr: number, f: number): number {
  return Math.sqrt(power(x, sr, f));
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

/** Loudness as heard, in dB: the highest level over 0.4 s after the K-weighting of ITU-R BS.1770 (for 48 kHz). */
export function loudness(x: Float32Array, sr: number): number {
  const biquad = (x: Float32Array, b0: number, b1: number, b2: number, a1: number, a2: number) => {
    let [x1, x2, y1, y2] = [0, 0, 0, 0];
    return x.map((v) => {
      const y = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      [x2, x1, y2, y1] = [x1, v, y1, y];
      return y;
    });
  };
  const shelf = biquad(x, 1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585);
  const k = biquad(shelf, 1, -2, 1, -1.99004745483398, 0.99007225036621);
  return 20 * Math.log10(loudest(k, new Float32Array(k.length), sr) + 1e-12);
}

/** Brightness: the average frequency of the sound, weighted by magnitude, over 4096 samples from `at`. */
export function spectralCentroid(x: Float32Array, sr: number, at = 0): number {
  const n = 4096;
  let sum = 0;
  let weighted = 0;
  // Every fourth DFT bin is plenty for an average, and keeps this simple.
  for (let bin = 2; bin < n / 2; bin += 4) {
    const w = (2 * Math.PI * bin) / n;
    const c = 2 * Math.cos(w);
    let s1 = 0;
    let s2 = 0;
    for (let i = 0; i < n; i++) {
      const s = (x[at + i] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n)) + c * s1 - s2;
      s2 = s1;
      s1 = s;
    }
    const m = Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - c * s1 * s2));
    sum += m;
    weighted += (m * bin * sr) / n;
  }
  return weighted / sum;
}
