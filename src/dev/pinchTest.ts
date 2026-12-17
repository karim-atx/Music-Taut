/**
 * The guided pinch test (dev tools, ?dev=1): about 3 minutes of on-screen
 * instructions, recorded with a label on every frame, so pinch detection can
 * be measured and tuned per finger, orientation and device. Pure: the steps
 * and timing. The screen side is in pinchTestUi.ts.
 *
 * For each hand (right, then left), for each orientation (palm, side-on,
 * back of the hand to the camera), for each finger: "Open hand" 2 s, "Pinch
 * now and hold" 2 s, "Release" 1 s. Then "Move your hands around without
 * pinching" for 10 s in each orientation, to count false pinches.
 */
import type { FrameLabel } from '../tracking/types';

export interface PinchTestStep {
  kind: FrameLabel['kind'];
  hand: FrameLabel['hand'];
  orientation: FrameLabel['orientation'];
  finger: FrameLabel['finger'];
  ms: number;
  /** Big instruction. */
  title: string;
  /** Smaller line under it. */
  detail: string;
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
      ms: 4000,
      title: 'Pinch test',
      detail: 'About 3 minutes. Follow each card; keep your hands in view.',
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
  return steps;
}

export const PINCH_TEST_STEPS: readonly PinchTestStep[] = buildSteps();

/** Total length at normal speed, ms. */
export const PINCH_TEST_MS = PINCH_TEST_STEPS.reduce((s, x) => s + x.ms, 0);

/** The step at `elapsedMs` into the test (`speed` > 1 runs faster, for tests), or null once finished. */
export function stepAt(elapsedMs: number, speed = 1): { index: number; step: PinchTestStep; remainingMs: number } | null {
  let t = elapsedMs * speed;
  for (let i = 0; i < PINCH_TEST_STEPS.length; i++) {
    const step = PINCH_TEST_STEPS[i]!;
    if (t < step.ms) return { index: i, step, remainingMs: (step.ms - t) / speed };
    t -= step.ms;
  }
  return null;
}

export function labelOf(index: number): FrameLabel {
  const s = PINCH_TEST_STEPS[index]!;
  return { step: index, kind: s.kind, hand: s.hand, orientation: s.orientation, finger: s.finger };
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
  steps: (FrameLabel & { startMs: number; endMs: number })[];
}
