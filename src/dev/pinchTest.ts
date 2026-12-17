/**
 * The guided pinch test (dev tools, ?dev=1): about 4 minutes of on-screen
 * instructions, recorded with a label on every frame, so pinch, point and
 * pluck detection can be measured and tuned per finger, orientation, distance
 * and device. Pure: the steps and timing. The screen side is in pinchTestUi.ts.
 *
 * 1. For each hand (right, then left), for each orientation (palm, side-on,
 *    back of the hand to the camera), for each finger: "Open hand" 2 s,
 *    "Pinch now and hold" 2 s, "Release" 1 s. (The back-of-hand rounds cover
 *    index and middle, among the others.)
 * 2. "Move your hands around without pinching" for 10 s in each orientation,
 *    to count false pinches.
 * 3. Pointing, palm-on and side-on: "Point your index finger" (hold), then
 *    "Point and flick through the air". No pinch should be detected.
 * 4. "Swipe your whole hand quickly", a few times (no pinch; for plucking).
 * 5. Far away: step back to about 1.5–2 m, then open, pinch the index and
 *    release (labelled `far`), and come back.
 */
import type { FrameLabel } from '../tracking/types';

export interface PinchTestStep {
  /** Done standing back, about 1.5–2 m from the camera. */
  far?: boolean;
  kind: FrameLabel['kind'];
  hand: FrameLabel['hand'];
  orientation: FrameLabel['orientation'];
  finger: FrameLabel['finger'];
  ms: number;
  /** Big instruction. */
  title: string;
  /** Smaller line under it. */
  detail: string;
  /** Guided play: the instrument the card asks for. */
  instrument?: FrameLabel['instrument'];
  /** Guided play: make the string while moving the hands. */
  moving?: boolean;
  /** Angles test: the angle to hold. */
  angle?: FrameLabel['angle'];
}

const HANDS = ['right', 'left'] as const;
const ORIENTATIONS = ['palm', 'side', 'back'] as const;
const FINGERS = ['index', 'middle', 'ring', 'pinky'] as const;

const ORIENTATION_TEXT: Record<(typeof ORIENTATIONS)[number], string> = {
  palm: 'palm to the camera',
  side: 'side-on (little finger towards the camera)',
  back: 'back of the hand to the camera',
};

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function buildSteps(): PinchTestStep[] {
  const steps: PinchTestStep[] = [
    {
      kind: 'intro',
      hand: 'both',
      orientation: null,
      finger: null,
      ms: 5000,
      title: 'Pinch test',
      // The total time and step count are filled in below, once every step is known.
      detail: '',
    },
  ];
  for (const hand of HANDS) {
    for (const orientation of ORIENTATIONS) {
      steps.push({
        kind: 'get-ready',
        hand,
        orientation,
        finger: null,
        ms: 4000,
        title: `${cap(hand)} hand, ${ORIENTATION_TEXT[orientation]}`,
        detail: 'Get ready. Keep your other hand down, out of view.',
      });
      for (const finger of FINGERS) {
        const where = `${cap(hand)} hand · ${finger} · ${ORIENTATION_TEXT[orientation]}`;
        steps.push({ kind: 'open', hand, orientation, finger, ms: 2000, title: 'Open hand', detail: where });
        steps.push({ kind: 'pinch', hand, orientation, finger, ms: 2000, title: `Pinch ${finger} now and hold`, detail: where });
        steps.push({ kind: 'release', hand, orientation, finger, ms: 1000, title: 'Release', detail: where });
      }
    }
  }
  for (const orientation of ORIENTATIONS) {
    steps.push({
      kind: 'get-ready',
      hand: 'both',
      orientation,
      finger: null,
      ms: 3000,
      title: `Both hands, ${ORIENTATION_TEXT[orientation]}`,
      detail: 'Get ready to move around. Do not pinch.',
    });
    steps.push({
      kind: 'move',
      hand: 'both',
      orientation,
      finger: null,
      ms: 10000,
      title: 'Move your hands around without pinching',
      detail: `Both hands · ${ORIENTATION_TEXT[orientation]} · wave, turn, open and close`,
    });
  }
  // Pointing: "play", never a pinch.
  for (const orientation of ['palm', 'side'] as const) {
    const where = `Both hands · ${ORIENTATION_TEXT[orientation]}`;
    steps.push({ kind: 'get-ready', hand: 'both', orientation, finger: null, ms: 3000, title: `Both hands, ${ORIENTATION_TEXT[orientation]}`, detail: 'Get ready to point. Do not pinch.' });
    steps.push({ kind: 'point', hand: 'both', orientation, finger: null, ms: 4000, title: 'Point your index finger', detail: `${where} · other fingers curled or relaxed · hold still` });
    steps.push({ kind: 'point-flick', hand: 'both', orientation, finger: null, ms: 5000, title: 'Point and flick through the air', detail: `${where} · flick up and down like plucking` });
  }
  // Whole-hand swipes (plucking with the whole hand).
  steps.push({ kind: 'get-ready', hand: 'both', orientation: null, finger: null, ms: 3000, title: 'Both hands, open', detail: 'Get ready to swipe. Do not pinch.' });
  steps.push({ kind: 'swipe', hand: 'both', orientation: null, finger: null, ms: 8000, title: 'Swipe your whole hand quickly', detail: 'A few times, up and down and side to side' });
  // Far away.
  steps.push({ kind: 'get-ready', hand: 'right', orientation: 'palm', finger: null, ms: 8000, title: 'Step back to about 1.5–2 m', detail: 'Keep your right hand up, palm to the camera', far: true });
  steps.push({ kind: 'open', hand: 'right', orientation: 'palm', finger: 'index', ms: 2000, title: 'Open hand', detail: 'Far away · right hand · index', far: true });
  steps.push({ kind: 'pinch', hand: 'right', orientation: 'palm', finger: 'index', ms: 2000, title: 'Pinch index now and hold', detail: 'Far away · right hand · index', far: true });
  steps.push({ kind: 'release', hand: 'right', orientation: 'palm', finger: 'index', ms: 1000, title: 'Release', detail: 'Far away · right hand · index', far: true });
  steps.push({ kind: 'come-back', hand: 'both', orientation: null, finger: null, ms: 4000, title: 'Come back to the screen', detail: 'Almost done' });

  return withTotal(steps);
}

/** Fills in the first card's detail: the step count and total time. */
export function withTotal(steps: PinchTestStep[], extra = 'Follow each card; keep your hands in view.'): PinchTestStep[] {
  const total = steps.reduce((sum, x) => sum + x.ms, 0);
  const min = Math.floor(total / 60000);
  const sec = Math.round((total % 60000) / 1000);
  steps[0]!.detail = `${steps.length} steps, ${min} min ${sec} s. ${extra}`;
  return steps;
}

export const PINCH_TEST_STEPS: readonly PinchTestStep[] = buildSteps();

/** Total length at normal speed, ms. */
export const PINCH_TEST_MS = PINCH_TEST_STEPS.reduce((s, x) => s + x.ms, 0);

/** The step at `elapsedMs` into the test (`speed` > 1 runs faster, for tests), or null once finished. */
export function stepAt(elapsedMs: number, speed = 1, steps: readonly PinchTestStep[] = PINCH_TEST_STEPS): { index: number; step: PinchTestStep; remainingMs: number } | null {
  let t = elapsedMs * speed;
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i]!;
    if (t < step.ms) return { index: i, step, remainingMs: (step.ms - t) / speed };
    t -= step.ms;
  }
  return null;
}

export function labelOf(index: number, steps: readonly PinchTestStep[] = PINCH_TEST_STEPS): FrameLabel {
  const s = steps[index]!;
  const label: FrameLabel = { step: index, kind: s.kind, hand: s.hand, orientation: s.orientation, finger: s.finger };
  if (s.far) label.far = true;
  if (s.instrument) label.instrument = s.instrument;
  if (s.moving) label.moving = true;
  if (s.angle) label.angle = s.angle;
  return label;
}

/** e.g. taut-pinch-test-2026-12-17-1530.json (local time). */
export function pinchTestFileName(date: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `taut-pinch-test-${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}.json`;
}

/** Saved with the recording: the steps and when each ran (ms from the start of the recording). */
export interface PinchTestInfo {
  version: 1;
  /** Speed factor the test ran at (1 = real time). */
  speed: number;
  /** Which guided test: 'pinch-test' (missing in older files), 'pinch-test-2' or 'guided-play'. */
  test?: string;
  /** Guided play: the seed of the random order. */
  seed?: number;
  /** Guided play: how instruments were chosen while it ran (finger pairs or the instrument picker). */
  mode?: 'fingers' | 'picker';
  steps: (FrameLabel & { startMs: number; endMs: number })[];
}
