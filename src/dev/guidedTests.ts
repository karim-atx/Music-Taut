/**
 * The guided recordings of the dev tools (?dev=1), each under 7 minutes,
 * with the total time on the first card. Pure: steps and timing; the screen
 * side is pinchTestUi.ts. Every frame is labelled with its card.
 *
 * - Pinch test (pinchTest.ts): the first recording (training data).
 * - Pinch test 2 (training data): side-on pinches with the little finger
 *   towards the camera, every finger and both hands, twice each; pinching
 *   palm-facing and slowly turning side-on while holding; palm and back
 *   pinches once more; fast point-and-flick and whole-hand swipes.
 * - Guided play (TEST data, never used for training or tuning): cards ask
 *   for specific strings in random order, as in real play ("Make a Violin
 *   string", "Now pluck it"), palm-on, side-on and back-on, some while
 *   moving the hands. Each card is labelled with the instrument asked for;
 *   the decision log records which string was actually made.
 * - Quality check (about 1 minute): still hands, for comparing camera
 *   resolutions and GPU/CPU (landmark jitter and frame rate).
 */
import { INSTRUMENTS, instrument, type Finger, type InstrumentId } from '../model/instruments';
import { PINCH_TEST_STEPS, withTotal, type PinchTestStep } from './pinchTest';
import type { HandAngle } from '../tracking/types';

export type GuidedTestId = 'pinch-test' | 'pinch-test-2' | 'guided-play' | 'quality' | 'angles';

export interface GuidedTest {
  id: GuidedTestId;
  /** Shown on the card and in messages. */
  name: string;
  steps: readonly PinchTestStep[];
  /** Guided play: seed of the random order. */
  seed?: number;
  /** Guided play: how instruments are chosen while it runs. */
  mode?: 'fingers' | 'picker';
}

const ORIENT_TEXT = {
  palm: 'palm to the camera',
  side: 'side-on (little finger towards the camera)',
  back: 'back of the hand to the camera',
} as const;
type Orient = keyof typeof ORIENT_TEXT;
const FINGERS: readonly Finger[] = ['index', 'middle', 'ring', 'pinky'];
const HANDS = ['right', 'left'] as const;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const intro = (title: string): PinchTestStep => ({ kind: 'intro', hand: 'both', orientation: null, finger: null, ms: 5000, title, detail: '' });

export const PINCH_TEST: GuidedTest = { id: 'pinch-test', name: 'Pinch test', steps: PINCH_TEST_STEPS };

/** Pinch test 2 (training data), about 5 minutes. */
export function pinchTest2(): GuidedTest {
  const steps: PinchTestStep[] = [intro('Pinch test 2')];
  const ready = (hand: PinchTestStep['hand'], orientation: Orient | null, title: string, detail: string): PinchTestStep => ({ kind: 'get-ready', hand, orientation, finger: null, ms: 3000, title, detail });
  const triple = (hand: 'right' | 'left', orientation: Orient, finger: Finger, note = '') => {
    const where = `${cap(hand)} hand · ${finger} · ${ORIENT_TEXT[orientation]}${note}`;
    steps.push({ kind: 'open', hand, orientation, finger, ms: 2000, title: 'Open hand', detail: where });
    steps.push({ kind: 'pinch', hand, orientation, finger, ms: 2000, title: `Pinch ${finger} now and hold`, detail: where });
    steps.push({ kind: 'release', hand, orientation, finger, ms: 1000, title: 'Release', detail: where });
  };
  // 1. Side-on, little finger towards the camera: every finger, both hands, twice.
  for (const hand of HANDS) {
    steps.push(ready(hand, 'side', `${cap(hand)} hand, side-on`, 'Little finger towards the camera. Keep your other hand down, out of view.'));
    for (const round of [1, 2]) for (const finger of FINGERS) triple(hand, 'side', finger, round === 2 ? ' · again' : '');
  }
  // 2. Pinch palm-facing, then slowly turn side-on while holding the pinch.
  for (const hand of HANDS) {
    steps.push(ready(hand, 'palm', `${cap(hand)} hand: pinch, then turn`, 'Pinch with your palm to the camera, then slowly turn side-on while you keep pinching.'));
    for (const finger of FINGERS) {
      const where = `${cap(hand)} hand · ${finger}`;
      steps.push({ kind: 'open', hand, orientation: 'palm', finger, ms: 2000, title: 'Open hand', detail: `${where} · palm to the camera` });
      steps.push({ kind: 'pinch', hand, orientation: 'palm', finger, ms: 2000, title: `Pinch ${finger} now and hold`, detail: `${where} · palm to the camera` });
      steps.push({ kind: 'turn', hand, orientation: 'side', finger, ms: 3000, title: 'Keep pinching and slowly turn side-on', detail: `${where} · little finger ends towards the camera` });
      steps.push({ kind: 'release', hand, orientation: 'side', finger, ms: 1000, title: 'Release', detail: where });
    }
  }
  // 3. Palm and back pinches once more.
  for (const hand of HANDS)
    for (const orientation of ['palm', 'back'] as const) {
      steps.push(ready(hand, orientation, `${cap(hand)} hand, ${ORIENT_TEXT[orientation]}`, 'Get ready. Keep your other hand down, out of view.'));
      for (const finger of FINGERS) triple(hand, orientation, finger);
    }
  // 4. Fast moves.
  steps.push(ready('both', null, 'Both hands', 'Get ready to move fast. Do not pinch.'));
  steps.push({ kind: 'point-flick', hand: 'both', orientation: null, finger: null, ms: 8000, title: 'Point and flick quickly back and forth', detail: 'Index finger pointing · fast, like plucking hard' });
  steps.push({ kind: 'swipe', hand: 'both', orientation: null, finger: null, ms: 8000, title: 'Swipe your whole hand quickly', detail: 'Up and down and side to side' });
  steps.push({ kind: 'come-back', hand: 'both', orientation: null, finger: null, ms: 2000, title: 'Done', detail: 'Saving…' });
  return { id: 'pinch-test-2', name: 'Pinch test 2', steps: withTotal(steps) };
}

/** A small seeded random generator (mulberry32), so a guided-play order can be reproduced from its seed. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(list: readonly T[], rnd: () => number): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/** How long a guided-play card gives to make a string, and to pluck it. */
export const GUIDED = { makeMs: 5000, pluckMs: 2500 };

/**
 * Guided play (test data), about 5½ minutes: three blocks (palm, side-on,
 * back, in random order). Each block asks for all six instruments twice, in
 * random order; the palm block adds three more while moving the hands, and
 * the side-on block one more. Each string is plucked after it is made.
 */
export function guidedPlay(seed: number, mode: 'fingers' | 'picker' = 'fingers'): GuidedTest {
  const rnd = seededRandom(seed);
  const steps: PinchTestStep[] = [intro('Guided play')];
  const how = (id: InstrumentId) => {
    if (mode === 'picker') return `Choose ${instrument(id).name} on the palette (point at it), then pinch both index fingers`;
    const [a, b] = instrument(id).fingers;
    return a === b ? `${cap(a)} finger on both hands` : `${cap(a)} finger on one hand, ${b} on the other`;
  };
  for (const orientation of shuffle(['palm', 'side', 'back'] as const, rnd)) {
    steps.push({
      kind: 'get-ready',
      hand: 'both',
      orientation,
      finger: null,
      ms: 4000,
      title: `Both hands, ${ORIENT_TEXT[orientation]}`,
      detail: 'Make each string as you would when playing: pinch both hands, stretch, let go, then pluck it.',
    });
    const tasks: { id: InstrumentId; moving: boolean }[] = [...INSTRUMENTS, ...INSTRUMENTS].map((i) => ({ id: i.id, moving: false }));
    const extra = orientation === 'palm' ? 3 : orientation === 'side' ? 1 : 0;
    for (const i of shuffle(INSTRUMENTS, rnd).slice(0, extra)) tasks.push({ id: i.id, moving: true });
    for (const task of shuffle(tasks, rnd)) {
      const name = instrument(task.id).name;
      steps.push({
        kind: 'make',
        hand: 'both',
        orientation,
        finger: null,
        instrument: task.id,
        ...(task.moving ? { moving: true } : {}),
        ms: GUIDED.makeMs,
        title: task.moving ? `Make a ${name} string while moving your hands` : `Make a ${name} string`,
        detail: `${how(task.id)} · ${ORIENT_TEXT[orientation]}`,
      });
      steps.push({ kind: 'pluck', hand: 'both', orientation, finger: null, instrument: task.id, ms: GUIDED.pluckMs, title: 'Now pluck it', detail: 'Point and flick, or swipe across it' });
    }
  }
  steps.push({ kind: 'come-back', hand: 'both', orientation: null, finger: null, ms: 2000, title: 'Done', detail: 'Saving…' });
  return {
    id: 'guided-play',
    name: 'Guided play',
    steps: withTotal(steps, 'Make each string the cards ask for, at your normal playing speed.'),
    seed,
    mode,
  };
}

/** Quality check (about 1 minute): still hands for comparing camera settings and GPU/CPU. */
export function qualityCheck(): GuidedTest {
  const steps: PinchTestStep[] = [intro('Quality check')];
  for (const orientation of ['palm', 'side', 'back'] as const) {
    const where = `Right hand · ${ORIENT_TEXT[orientation]} · hold still`;
    steps.push({ kind: 'get-ready', hand: 'right', orientation, finger: null, ms: 3000, title: `Right hand, ${ORIENT_TEXT[orientation]}`, detail: 'Keep your left hand down.' });
    steps.push({ kind: 'open', hand: 'right', orientation, finger: 'index', ms: 6000, title: 'Open hand, hold still', detail: where });
    steps.push({ kind: 'pinch', hand: 'right', orientation, finger: 'index', ms: 6000, title: 'Pinch index and hold still', detail: where });
    steps.push({ kind: 'release', hand: 'right', orientation, finger: 'index', ms: 1000, title: 'Release', detail: where });
  }
  return { id: 'quality', name: 'Quality check', steps: withTotal(steps, 'Hold each pose still.') };
}

/** What each angle card asks for. */
const ANGLE_TEXT: Record<HandAngle, { title: string; detail: string; orientation: PinchTestStep['orientation'] }> = {
  palm: { title: 'Palm to the camera', detail: 'Fingers up.', orientation: 'palm' },
  'thumb-side': { title: 'Slowly turn: thumb towards the camera', detail: 'Thumb side facing the camera, like a thumbs-up.', orientation: 'side' },
  back: { title: 'Keep turning: back of the hand', detail: 'Back of the hand to the camera.', orientation: 'back' },
  'pinky-side': { title: 'Keep turning: little finger towards the camera', detail: 'Little finger side facing the camera.', orientation: 'side' },
  'fingers-at-camera': { title: 'Point your fingers at the camera', detail: 'Palm down, fingertips towards the lens.', orientation: null },
  'tilt-up': { title: 'Tilt your fingers up and back', detail: 'Palm to the camera, fingers leaning back.', orientation: 'palm' },
  'tilt-down': { title: 'Tilt your fingers down', detail: 'Palm to the camera, fingers pointing down.', orientation: 'palm' },
};

/**
 * Angles test (Round 1.5; about 2 minutes): for each hand, a slow full turn
 * (palm → thumb side → back → little-finger side → palm), then fingers at the
 * camera and tilted up and down; once with an open hand and once holding an
 * index pinch. Each card is labelled with its angle (kind 'angle'), so the
 * recording measures the share of frames with the hand tracked per angle,
 * identity changes, pinches held through the turn and jitter per angle.
 */
export function anglesTest(): GuidedTest {
  const steps: PinchTestStep[] = [intro('Angles test')];
  const order: HandAngle[] = ['palm', 'thumb-side', 'back', 'pinky-side', 'palm', 'fingers-at-camera', 'tilt-up', 'tilt-down'];
  for (const hand of ['right', 'left'] as const) {
    const Hand = hand === 'right' ? 'Right' : 'Left';
    const other = hand === 'right' ? 'left' : 'right';
    for (const pinch of [false, true]) {
      const how = pinch ? ' · keep pinching your index' : ' · open hand';
      steps.push({
        kind: pinch ? 'pinch' : 'get-ready',
        hand,
        orientation: 'palm',
        finger: pinch ? 'index' : null,
        ms: pinch ? 2500 : 3000,
        title: pinch ? `${Hand} hand: pinch your index and hold it` : `${Hand} hand up, palm to the camera`,
        detail: pinch ? 'Keep the pinch closed through every turn.' : `Keep your ${other} hand down. Move slowly.`,
      });
      for (const angle of order) {
        const a = ANGLE_TEXT[angle];
        steps.push({ kind: 'angle', hand, orientation: a.orientation, finger: pinch ? 'index' : null, angle, ms: angle === 'palm' ? 2000 : 2500, title: a.title, detail: `${Hand} hand${how}` });
      }
    }
  }
  return { id: 'angles', name: 'Angles test', steps: withTotal(steps, 'Turn slowly; the camera may lose your fingers at some angles, that is what this measures.') };
}

/** e.g. taut-guided-play-2026-12-17-1530.json (local time). */
export function guidedFileName(id: GuidedTestId, date: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `taut-${id}-${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}.json`;
}
