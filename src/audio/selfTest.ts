/**
 * Browser audio self-test (dev builds and ?dev): renders notes through the
 * real AudioWorklet with an OfflineAudioContext and measures them. Used by the
 * Playwright tests (PLAN.md, Testing: audio tests).
 */
import { INSTRUMENTS, type InstrumentId } from '../model/instruments';
import { midiToHz, noteWindow } from '../model/pitch';
import { centsOff, measureFrequency, peak } from './analysis';
import { createStringNode } from './engine';
import type { NoteMessage } from './protocol';

const SR = 48000;

async function render(notes: NoteMessage[], seconds: number): Promise<AudioBuffer> {
  const ctx = new OfflineAudioContext(2, Math.round(SR * seconds), SR);
  const node = await createStringNode(ctx, { initial: notes });
  node.connect(ctx.destination);
  return ctx.startRendering();
}

export interface PitchResult {
  instrument: InstrumentId;
  midi: number;
  expectedHz: number;
  measuredHz: number;
  cents: number;
}

export async function audioSelfTest(): Promise<{ pitches: PitchResult[]; polyphony: { voices: number; peak: number; peakDb: number } }> {
  const pitches: PitchResult[] = [];
  for (const inst of INSTRUMENTS) {
    const w = noteWindow(inst.id);
    for (const midi of [w[0]!, w[w.length - 1]!]) {
      const hz = midiToHz(midi);
      const buf = await render([{ type: 'pluck', instrument: inst.id, freq: hz, strength: 0.7, position: 0.3, direction: 1, pan: 0 }], 1);
      const x = buf.getChannelData(0).slice(Math.round(SR * 0.05));
      const measured = measureFrequency(x, SR, hz);
      pitches.push({ instrument: inst.id, midi, expectedHz: hz, measuredHz: measured, cents: centsOff(measured, hz) });
    }
  }
  // 40 hard plucks at once (more than the 32-voice cap), low notes with long decays: the limiter must hold −1 dBFS.
  const many: NoteMessage[] = [];
  for (let i = 0; i < 40; i++) {
    const inst = INSTRUMENTS[i % INSTRUMENTS.length]!;
    const w = noteWindow(inst.id);
    many.push({ type: 'pluck', instrument: inst.id, freq: midiToHz(w[i % 3]!), strength: 1, position: 0.5, direction: 1, pan: 0 });
  }
  const buf = await render(many, 1.5);
  const p = peak(buf.getChannelData(0), buf.getChannelData(1));
  return { pitches, polyphony: { voices: many.length, peak: p, peakDb: 20 * Math.log10(p) } };
}
