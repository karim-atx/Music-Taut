/**
 * Landmark data shared by live tracking, the recorder, the replayer and
 * (from Phase 1) the gesture engine. Pure data: no DOM types.
 */

/** A MediaPipe landmark. */
export interface Point3 {
  x: number;
  y: number;
  z: number;
}

/**
 * One detected hand in one frame.
 * - `landmarks`: 21 points normalised to the *unmirrored* camera image (0..1).
 * - `worldLandmarks`: the same 21 points in metres, centred on the hand.
 * - `handedness`: MediaPipe's own label and score. Taut never uses the label
 *   to decide which hand is which (see PLAN.md); it is recorded for analysis.
 */
export interface HandFrame {
  landmarks: Point3[];
  worldLandmarks: Point3[];
  handedness: { label: string; score: number };
  /**
   * Where a hand came from when not the full-frame tracker, mapped back to the full image:
   * 'zoom': a zoomed-in crop around a far-away person (tracking/zoom.ts);
   * 'refind': a crop where a lost hand was predicted to be (tracking/refind.ts);
   * 'seed': a crop where the pose showed a hand the hand tracker had not found (refind.ts).
   */
  source?: 'zoom' | 'refind' | 'seed';
}

/** One person's body from the Pose Landmarker, in normalised image coordinates. */
export interface PoseFrame {
  /** Left and right wrist (pose landmarks 15 and 16), null if not visible. */
  wrists: ({ x: number; y: number } | null)[];
  /** Between the shoulders. */
  centre: { x: number; y: number };
  /** Bounding box of the visible body points. */
  box: { x0: number; y0: number; x1: number; y1: number };
  /** Distance between the shoulders (normalised x units), if both are visible. */
  shoulderWidth?: number;
  /**
   * Where each hand is, from the pose's wrist, pinky, index and thumb points
   * (left 15/17/19/21, right 16/18/20/22): centre and rough size (image
   * height units), null if the wrist is not visible. Seeds re-find crops for
   * a hand the hand tracker has not found (refind.ts): the pose finds the
   * arm whichever way the palm faces.
   */
  hands?: ({ x: number; y: number; size: number } | null)[];
}

/** All hands seen in one camera frame. */
export interface LandmarkFrame {
  /** Milliseconds since the start of the session or recording. */
  t: number;
  /** How long hand detection took for this frame, in ms (if measured). */
  detectionMs?: number;
  hands: HandFrame[];
  /** What the person was asked to do at this moment (pinch test recordings only). */
  label?: FrameLabel;
  /** Bodies from the Pose Landmarker, on the frames where it ran. */
  poses?: PoseFrame[];
  /** Live loop timings for this frame (dev/loopStats.ts). */
  loop?: import('../dev/loopStats').FrameLoop;
  /** The camera image size from this frame on, when it changed (rotation, lower resolution). */
  size?: { width: number; height: number };
  /** The screen from this frame on, when it changed (decision log; which part of a string can be plucked). */
  screen?: { width: number; height: number; margin: number } | null;
  /** What the app decided on this frame (decision log, dev tools). */
  decision?: import('../dev/decisionLog').FrameDecision;
}

/** One instruction of the guided pinch test (dev/pinchTest.ts). */
export interface FrameLabel {
  /** Index of the step in the test. */
  step: number;
  kind: 'intro' | 'get-ready' | 'open' | 'pinch' | 'release' | 'move' | 'point' | 'point-flick' | 'swipe' | 'come-back' | 'turn' | 'make' | 'pluck' | 'angle';
  hand: 'right' | 'left' | 'both';
  orientation: 'palm' | 'side' | 'back' | null;
  finger: 'index' | 'middle' | 'ring' | 'pinky' | null;
  /** True on the steps done standing back, about 1.5–2 m from the camera. */
  far?: boolean;
  /** Guided play: the instrument the card asks for ("Make a Violin string"). */
  instrument?: import('../model/instruments').InstrumentId;
  /** Guided play: the card asks to keep the hands moving while making the string. */
  moving?: boolean;
  /** Angles test: the angle the hand is held at (kind 'angle'; `finger` 'index' while holding a pinch). */
  angle?: HandAngle;
}

/** Angles test (Round 1.5): the hand angles it asks for. */
export type HandAngle = 'palm' | 'thumb-side' | 'back' | 'pinky-side' | 'fingers-at-camera' | 'tilt-up' | 'tilt-down';
export const HAND_ANGLES: readonly HandAngle[] = ['palm', 'thumb-side', 'back', 'pinky-side', 'fingers-at-camera', 'tilt-up', 'tilt-down'];

/** The camera image the landmarks refer to. */
export interface SourceInfo {
  /** Camera resolution in pixels. */
  width: number;
  height: number;
  /** True when the view was drawn mirrored, like a mirror (left is left). */
  mirrored: boolean;
  /** The frame rate the camera reported, if known. */
  frameRate?: number;
  /** MediaPipe delegate that ran detection when this was recorded. */
  delegate?: 'GPU' | 'CPU';
  /** Where detection ran when this was recorded: a Web Worker or the main thread. */
  thread?: 'worker' | 'main';
  /** What the camera supports (focus, exposure, frame rate) and what the app set (camera/blur.ts). */
  camera?: string;
  /** Capability tier when recording started (tiers.ts), and the device as the browser describes it (Round 3). */
  tier?: string;
  device?: string;
}

/** Number of landmarks MediaPipe returns per hand. */
export const LANDMARKS_PER_HAND = 21;

/** Landmark indices (MediaPipe hand model). */
export const LM = {
  WRIST: 0,
  THUMB_TIP: 4,
  INDEX_MCP: 5,
  INDEX_TIP: 8,
  MIDDLE_MCP: 9,
  MIDDLE_TIP: 12,
  RING_MCP: 13,
  RING_TIP: 16,
  PINKY_MCP: 17,
  PINKY_TIP: 20,
} as const;

export const FINGERTIPS = [4, 8, 12, 16, 20] as const;

/** Bones along each finger, as pairs of landmark indices. */
export const FINGER_CONNECTIONS: ReadonlyArray<readonly [number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4], // thumb
  [5, 6], [6, 7], [7, 8], // index
  [9, 10], [10, 11], [11, 12], // middle
  [13, 14], [14, 15], [15, 16], // ring
  [17, 18], [18, 19], [19, 20], // pinky
];

/** Lines across the palm. */
export const PALM_CONNECTIONS: ReadonlyArray<readonly [number, number]> = [
  [0, 5], [5, 9], [9, 13], [13, 17], [0, 17],
];
