/**
 * Browser audio self-test (dev builds and ?dev): renders notes through the
 * real AudioWorklet with an OfflineAudioContext and measures them. Used by the
 * Playwright tests (PLAN.md, Testing: audio tests).
 */
import { INSTRUMENTS, type InstrumentId } from '../model/instruments';
import { midiToHz, noteWindow } from '../model/pitch';
import { STYLES, type StyleId } from '../model/styles';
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

export async function audioSelfTest(): Promise<{ pitches: PitchResult[]; polyphony: { voices: number; peak: number; peakDb: number }; styles: { style: StyleId; peak: number; endPeak: number }[] }> {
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
  // Every playing style through the worklet: it sounds, and only the drone is still loud after 3.5 s.
  const styles = [];
  for (const { id } of STYLES) {
    const b = await render([{ type: 'pluck', instrument: 'violin', freq: midiToHz(69), midi: 69, strength: 0.7, position: 0.3, direction: 1, pan: 0, stringId: 1, style: id }], 4);
    const [l, r] = [b.getChannelData(0), b.getChannelData(1)];
    styles.push({ style: id, peak: peak(l, r), endPeak: peak(l.subarray(SR * 3.5), r.subarray(SR * 3.5)) });
  }
  return { pitches, styles, polyphony: { voices: many.length, peak: p, peakDb: 20 * Math.log10(p) } };
}
