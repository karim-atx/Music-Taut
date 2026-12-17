/**
 * AudioWorklet: runs the Extended Karplus–Strong voices (dsp.ts) on the audio
 * thread, with the 32-voice cap and the limiter.
 */
import { Mixer, type PluckParams } from './dsp';
import { TICK, VOICING } from './voicing';
import type { NoteMessage, ToWorklet, WorkletOptions } from './protocol';

// Minimal declarations for the AudioWorklet global scope (not in TypeScript's DOM lib).
declare const sampleRate: number;
declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor(options?: { processorOptions?: unknown });
}

function params(m: NoteMessage): PluckParams {
  const p: PluckParams = {
    freq: m.freq,
    strength: m.strength,
    position: m.position,
    direction: m.direction,
    pan: m.pan,
    voicing: VOICING[m.instrument],
  };
  if (m.stringId !== undefined) p.stringId = m.stringId;
  if (m.kind === 'tick') {
    p.t60 = TICK.t60;
    p.level = TICK.gain;
  }
  return p;
}

class StringProcessor extends AudioWorkletProcessor {
  private readonly mixer = new Mixer(sampleRate);

  constructor(options?: { processorOptions?: WorkletOptions }) {
    super(options);
    for (const m of options?.processorOptions?.initial ?? []) this.mixer.pluck(params(m));
    this.port.onmessage = (e: MessageEvent<ToWorklet>) => {
      const m = e.data;
      if (m.type === 'pluck') this.mixer.pluck(params(m));
      else if (m.type === 'stop') this.mixer.stop(m.fadeMs, m.stringId);
      else if (m.type === 'master') this.mixer.master = m.gain;
    };
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0];
    const left = out?.[0];
    const right = out?.[1] ?? left;
    if (!left || !right) return true;
    if (left === right) {
      const tmp = new Float32Array(left.length);
      this.mixer.render(left, tmp);
      for (let i = 0; i < left.length; i++) left[i] = (left[i]! + tmp[i]!) * 0.5;
    } else this.mixer.render(left, right);
    return true;
  }
}

registerProcessor('taut-strings', StringProcessor);
