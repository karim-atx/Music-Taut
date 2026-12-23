/**
 * Sound for the landing page: the app's own string model (audio/mixer.ts),
 * rendered into short buffers instead of an AudioWorklet, because the page
 * only ever plays a few single notes. Browsers keep a page silent until the
 * first click, tap or key; until then the sound button says so (`onSound`).
 */
import { renderNote, roomImpulse } from '../audio/mixer';
import { VOICING } from '../audio/voicing';
import type { InstrumentId } from '../model/instruments';

export const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

let ctx: AudioContext | null = null;
let out: GainNode | null = null;
let muted = false;
const cache = new Map<string, AudioBuffer>();

export type SoundState = 'waiting' | 'on' | 'off';
let heard: (s: SoundState) => void = () => {};

/** 'waiting': the browser wants a click first. */
export function soundState(): SoundState {
  return muted ? 'off' : ctx?.state === 'running' ? 'on' : 'waiting';
}
const tell = () => heard(soundState());

/** Calls back now and whenever the page can or cannot be heard. */
export function onSound(f: (s: SoundState) => void): void {
  heard = f;
  tell();
}

let asked = -Infinity;
let waking = false;

/** Whether the press now going on is the one that turned the waiting sound on (so the button must not turn it off). */
export const woken = () => waking;

function unlock(e: Event): void {
  asked = performance.now();
  if (e.type === 'pointerdown' || e.type === 'keydown') waking = ctx?.state !== 'running';
  if (!ctx) {
    // Play even when an iPhone's silent switch is on, as the app does.
    const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
    if (session) session.type = 'playback';
    ctx = new AudioContext({ latencyHint: 'interactive' });
    ctx.addEventListener('statechange', tell);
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
  // An iPhone may refuse one kind of touch event and accept the next, and calls it 'interrupted' after a phone call.
  if (ctx.state !== 'running') ctx.resume().catch(() => {});
}
for (const type of ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown']) addEventListener(type, unlock, { capture: true, passive: true });

export function setMuted(m: boolean): void {
  muted = m;
  if (ctx && out) out.gain.setTargetAtTime(m ? 0 : 0.9, ctx.currentTime, 0.02);
  tell();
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
  // Not while it waits: the notes would pile up and all sound at once. (The click that starts it may pluck at once.)
  if (!ctx || !out || muted || (ctx.state !== 'running' && performance.now() - asked > 600)) return;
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
