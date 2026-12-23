/**
 * Sound for the landing page: the app's own string model (audio/mixer.ts),
 * rendered into short buffers instead of an AudioWorklet, because the page
 * only ever plays a few single notes. Silent until the first tap or key,
 * as browsers require.
 */
import { renderNote, roomImpulse } from '../audio/mixer';
import { VOICING } from '../audio/voicing';
import type { InstrumentId } from '../model/instruments';

export const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

let ctx: AudioContext | null = null;
let out: GainNode | null = null;
let muted = false;
const cache = new Map<string, AudioBuffer>();

function unlock(): void {
  if (!ctx) {
    // Play even when an iPhone's silent switch is on, as the app does.
    const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
    if (session) session.type = 'playback';
    ctx = new AudioContext({ latencyHint: 'interactive' });
    out = ctx.createGain();
    out.gain.value = muted ? 0 : 0.9;
    const limit = ctx.createDynamicsCompressor();
    limit.threshold.value = -8;
    limit.ratio.value = 12;
    out.connect(limit).connect(ctx.destination);
    // The app's small room, quietly behind every note.
    const ir = ctx.createBuffer(2, ctx.sampleRate, ctx.sampleRate);
    roomImpulse(ctx.sampleRate).forEach((ch, i) => ir.copyToChannel(ch, i));
    const room = ctx.createConvolver();
    room.normalize = false;
    room.buffer = ir;
    const wet = ctx.createGain();
    wet.gain.value = 0.2;
    out.connect(room).connect(wet).connect(limit);
  }
  if (ctx.state !== 'running') void ctx.resume();
}
for (const type of ['pointerdown', 'pointerup', 'keydown']) addEventListener(type, unlock, { capture: true, passive: true });

export function setMuted(m: boolean): void {
  muted = m;
  if (ctx && out) out.gain.setTargetAtTime(m ? 0 : 0.9, ctx.currentTime, 0.02);
}

export interface Pluck {
  instrument: InstrumentId;
  midi: number;
  /** 0..1 */
  strength: number;
  /** Where along the string, 0..1. */
  position?: number;
  /** −1 left … 1 right. */
  pan?: number;
  /** Seconds from now. */
  delay?: number;
  /** A short, soft tick: the string passing a note while it stretches. */
  tick?: boolean;
}

export function pluck(p: Pluck): void {
  if (!ctx || !out || muted) return;
  const strength = Math.round(Math.min(1, Math.max(0.1, p.strength)) * 5) / 5;
  const position = Math.round(Math.min(0.9, Math.max(0.1, p.position ?? 0.3)) * 5) / 5;
  const key = [p.instrument, p.midi, strength, position, p.tick].join();
  let buffer = cache.get(key);
  if (!buffer) {
    const voicing = VOICING[p.instrument];
    const sr = ctx.sampleRate;
    const n = Math.round(sr * (p.tick ? 0.15 : Math.min(3.2, voicing.t60)));
    const left = renderNote({ freq: hz(p.midi), strength, position, direction: 1, pan: 0, voicing, ...(p.tick ? { t60: 0.08, level: 0.3 } : {}) }, sr, n / sr, 0.75);
    const tail = Math.min(n, Math.round(sr * 0.1));
    for (let i = 0; i < tail; i++) left[n - 1 - i]! *= i / tail;
    buffer = ctx.createBuffer(1, n, sr);
    buffer.copyToChannel(left, 0);
    if (cache.size > 120) cache.clear();
    cache.set(key, buffer);
  }
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const pan = ctx.createStereoPanner();
  pan.pan.value = Math.max(-0.7, Math.min(0.7, p.pan ?? 0));
  src.connect(pan).connect(out);
  src.start(ctx.currentTime + (p.delay ?? 0));
}
