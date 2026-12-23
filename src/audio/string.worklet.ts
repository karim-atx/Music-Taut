/**
 * AudioWorklet: runs the string voices (dsp.ts) and the playing styles
 * (player.ts) on the audio thread, with the 32-voice cap and the limiter.
 */
import { Player } from './player';
import type { FromWorklet, ToWorklet, WorkletOptions } from './protocol';

// Minimal declarations for the AudioWorklet global scope (not in TypeScript's DOM lib).
declare const sampleRate: number;
declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor(options?: { processorOptions?: unknown });
}

class StringProcessor extends AudioWorkletProcessor {
  private readonly player = new Player(sampleRate);
  private droning = '';
  private loop = 'off,0,0';

  constructor(options?: { processorOptions?: WorkletOptions }) {
    super(options);
    this.player.onLooped = (m) => {
      if (m.stringId === undefined || m.midi === undefined || m.style === 'drone') return;
      this.port.postMessage({ type: 'looped', stringId: m.stringId, midi: m.midi, strength: m.strength, position: m.position, direction: m.direction } satisfies FromWorklet);
    };
    for (const m of options?.processorOptions?.initial ?? []) this.player.handle(m);
    this.port.onmessage = (e: MessageEvent<ToWorklet>) => {
      this.player.handle(e.data);
      this.report();
      // At once: the button answers even while the sound is still starting.
      this.reportLoop();
    };
  }

  /** Tells the page which strings drone, when that changes. */
  private report(): void {
    const ids = this.player.droning();
    const key = ids.join();
    if (key === this.droning) return;
    this.droning = key;
    this.port.postMessage({ type: 'droning', ids } satisfies FromWorklet);
  }

  /** And how the loop is, when that changes: it closes by itself too. */
  private reportLoop(): void {
    const { state, layers, seconds, at } = this.player.loop;
    const key = `${state},${layers},${seconds}`;
    if (key === this.loop) return;
    this.loop = key;
    this.port.postMessage({ type: 'loop', state, layers, seconds, at } satisfies FromWorklet);
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0];
    const left = out?.[0];
    const right = out?.[1] ?? left;
    if (!left || !right) return true;
    if (left === right) {
      const tmp = new Float32Array(left.length);
      this.player.render(left, tmp);
      for (let i = 0; i < left.length; i++) left[i] = (left[i]! + tmp[i]!) * 0.5;
    } else this.player.render(left, right);
    this.reportLoop();
    return true;
  }
}

registerProcessor('taut-strings', StringProcessor);
