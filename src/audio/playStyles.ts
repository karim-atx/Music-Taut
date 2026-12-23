/**
 * The playing styles as notes (PLAN.md, Sound design: Styles). Pure: turns one
 * flick into a list of notes with exact times, which the mixer (dsp.ts) plays
 * to the sample.
 */
import { instrument, type InstrumentId } from '../model/instruments';
import type { ScaleId } from '../model/pitch';
import type { StyleId } from '../model/styles';

/**
 * Semitones above the string's note that sound good with it, all in C major pentatonic, by the note's pitch class.
 * D has no triad in that scale: it gets an open fifth and octave, as do notes outside it.
 */
const OPEN = [0, 7, 12] as const;
const CHORDS: Record<number, readonly [number, number, number]> = {
  0: [0, 4, 7], // C E G
  2: OPEN, // D A D
  4: [0, 3, 8], // E G C
  7: [0, 5, 9], // G C E
  9: [0, 3, 7], // A C E
};
/** The same in C minor, where C E G would clash with the other strings' E flat. */
const MINOR_CHORDS: typeof CHORDS = {
  0: [0, 3, 7], // C E♭ G
  2: [0, 3, 8], // D F B♭
  3: [0, 4, 7], // E♭ G B♭
  5: [0, 3, 7], // F A♭ C
  7: [0, 3, 7], // G B♭ D
  8: [0, 4, 7], // A♭ C E♭
  10: [0, 4, 7], // B♭ D F
};

/**
 * The three notes of a string's chord, low to high. The string's own note is always one of them, normally the lowest;
 * near the top of the instrument's range, notes that would go past it move down an octave.
 */
export function chordNotes(midi: number, id: InstrumentId, scale: ScaleId = 'pentatonic'): [number, number, number] {
  const hi = Math.max(midi, instrument(id).range[1]);
  const out: number[] = [];
  for (const step of (scale === 'minor' ? MINOR_CHORDS : CHORDS)[((midi % 12) + 12) % 12] ?? OPEN) {
    let n = midi + step;
    while (n > hi || out.includes(n)) n -= 12;
    out.push(n);
  }
  return out.sort((a, b) => a - b) as [number, number, number];
}

/** One note of a style. */
export interface StyleNote {
  /** Seconds after the flick. */
  at: number;
  /** MIDI note; a fraction is a detune (0.03 = 3 cents). */
  midi: number;
  /** Level against a single note. */
  level: number;
  /** Which way the string is struck (tremolo alternates). */
  direction: 1 | -1;
  /** 'pure': bell-like overtone; 'drone': keeps sounding until stopped. */
  voice: 'string' | 'pure' | 'drone';
  /** Added to the stereo position, so notes of one string spread a little. */
  spread: number;
  /** Damps what this string is still sounding, as a new pick stroke does. */
  damps: boolean;
}

/**
 * Levels that make every style about as loud as Single (tests/unit/playStyles.test.ts measures them). The drone is
 * softer on purpose: it stays under the other strings.
 */
const LEVEL = { harmonic: 0.64, arpeggio: 0.68, tremolo: 0.8, double: 0.85, chord: 0.68, drone: 0.8, droneStart: 0.35 };

export const DRONE = {
  /** Seconds in which the hand's swing back does not toggle the drone. */
  settle: 0.6,
  /** Fade when a flick stops it, ms. */
  fadeMs: 700,
};

export const TREMOLO = { rate: 14, seconds: 1.5 };

export function styleNotes(style: StyleId, n: { midi: number; instrument: InstrumentId; direction: number; strength: number; scale?: ScaleId | undefined }): StyleNote[] {
  const { midi } = n;
  const strength = Math.min(1, Math.max(0, n.strength));
  const down = n.direction >= 0;
  const direction = down ? 1 : -1;
  const note = (over: Partial<StyleNote>): StyleNote => ({ at: 0, midi, level: 1, direction, voice: 'string', spread: 0, damps: false, ...over });
  switch (style) {
    case 'single':
      return [note({ damps: true })];
    case 'harmonic':
      return [note({ midi: midi + 12, voice: 'pure', level: LEVEL.harmonic, damps: true })];
    case 'double':
      // The upper string of the pair is a hair sharp, so the two shimmer.
      return doubled(midi, n.instrument).map((m, i) => note({ midi: m, at: i * 0.004, level: LEVEL.double * (i ? 0.75 : 1), spread: i ? 0.12 : -0.12, damps: i === 0 }));
    case 'arpeggio':
    case 'chord': {
      const notes = chordNotes(midi, n.instrument, n.scale);
      // A downward flick plays low to high, like a guitarist's down-stroke; harder is quicker.
      if (!down) notes.reverse();
      const gap = style === 'arpeggio' ? 0.12 - 0.03 * strength : 0.025 - 0.015 * strength;
      return notes.map((m, i) => note({ midi: m, at: i * gap, level: LEVEL[style], spread: (i - 1) * 0.15, damps: i === 0 }));
    }
    case 'tremolo': {
      const count = Math.round(TREMOLO.rate * TREMOLO.seconds);
      return Array.from({ length: count }, (_, i) => {
        const u = i / count;
        // A few milliseconds early or late, the back stroke a little softer: a hand, not a machine.
        const at = i === 0 ? 0 : i / TREMOLO.rate + 0.004 * Math.sin(i * 2.4);
        return note({ at, level: LEVEL.tremolo * (1 - u) ** 1.3 * (i % 2 ? 0.85 : 1), direction: (i % 2 ? -direction : direction) as 1 | -1, damps: true });
      });
    }
    case 'drone':
      // A soft pluck answers the flick at once; the held note swells up under it.
      return [note({ level: LEVEL.droneStart, damps: true }), note({ voice: 'drone', level: LEVEL.drone })];
  }
}

function doubled(midi: number, id: InstrumentId): [number, number] {
  return midi + 12 <= instrument(id).range[1] ? [midi, midi + 12.03] : [midi - 12, midi + 0.03];
}
