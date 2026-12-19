/**
 * Tracking configurations (recognition audit, Round 2): every tracking
 * mechanism behind a flag, and three presets.
 *
 * - `baseline`: MediaPipe as it comes. Default confidences (0.5), VIDEO mode,
 *   2 hands, no crops, light smoothing, short coasting, no bad-frame rules, no
 *   matching extras, no hold for hidden fingers, no drawing prediction.
 * - `current`: the Round 1.5 build, unchanged (for comparison).
 * - `tuned`: baseline plus only the mechanisms that measurably helped on the
 *   Round 2 recordings without adding phantom hands (`npm run ablation`;
 *   PLAN.md, Tracking configuration). The app's default.
 *
 * In dev, `?config=baseline|current|tuned` picks a preset and
 * `?mech=+name,-name` switches single mechanisms on top of it, for example
 * `?config=tuned&mech=+refindCrops`. Pure: no DOM.
 */
import { GESTURES } from '../gestures/config';
import { TRACKING, type OneEuroParams } from './config';

export type ProfileName = 'baseline' | 'current' | 'tuned' | 'new';
/** `new` is the app's default (Round 2b). */
export const DEFAULT_PROFILE: ProfileName = 'new';
export const PROFILE_NAMES: readonly ProfileName[] = ['baseline', 'current', 'tuned', 'new'];

type Features = typeof TRACKING.features;

export interface Profile {
  confidence: { detection: number; presence: number; tracking: number };
  /** Coasting window: at least `minMs`, or `frames` processed frames, at most `maxMs`. */
  coasting: { minMs: number; frames: number; maxMs: number };
  /** Display One Euro filter (image landmarks). */
  oneEuro: OneEuroParams;
  features: Features;
  /** Hold a pinch or point while fingers are hidden (GESTURES.pinch.uncertain). */
  hiddenHold: boolean;
  /** A hand cut off at the image edge is not read for gestures (GESTURES.pinch.uncertain.edgeCut). */
  edgeCut: boolean;
  /** Draw hands predicted between detections (renderPredict.ts). */
  predict: boolean;
  /** Pose timing (TRACKING.poseSearchMs, poseCensusMs); left out: the defaults (250 ms, 1000 ms). */
  pose?: { searchMs: number; censusMs: number };
}

const DEFAULT_POSE = { searchMs: 250, censusMs: 1000 };

/** Mechanisms that can be switched one by one (ablation, ?mech=). */
export type Mechanism =
  | keyof Features
  | 'loweredThresholds'
  | 'longCoast'
  | 'smoothing'
  | 'hiddenHold'
  | 'edgeCut'
  | 'predict';

const LIGHT_EURO: OneEuroParams = { minCutoff: 2.5, beta: 20, dCutoff: 1 };
const DISPLAY_EURO: OneEuroParams = { minCutoff: 0.3, beta: 12, dCutoff: 1 };
/**
 * Round 2b display filter: steadier than LIGHT_EURO for a still hand (drawn motion −10%, bone wobble −6%) for
 * almost no lag (+0.002 hand sizes), where 0.3/12 lags +8% (npm run audit:display).
 */
export const STEADY_EURO: OneEuroParams = { minCutoff: 1.5, beta: 5, dCutoff: 1 };
/**
 * Round 3 display filter (QA-1 F1): beta 5 lagged 40–45 ms behind a moving hand (baseline 20 ms), and plucks and
 * string ends read the same points; beta 20 is as steady for a still hand (5.3 vs 5.2 thousandths of a hand per
 * frame) and lags 20–25 ms (scripts/qa/qa1-filter-sweep.txt).
 */
const RESPONSIVE_EURO: OneEuroParams = { minCutoff: 1.5, beta: 20, dCutoff: 1 };

const OFF: Features = {
  refindCrops: false,
  poseSeeds: false,
  zoomCrop: false,
  rejection: false,
  fastCoast: false,
  stableSize: false,
  stalls: false,
  duplicates: false,
  strayGuard: false,
  labelTiebreak: false,
  confirmFrames: 1,
  plausibility: false,
};

export const PROFILES: Record<ProfileName, Profile> = {
  baseline: {
    confidence: { detection: 0.5, presence: 0.5, tracking: 0.5 },
    coasting: { minMs: 200, frames: 3, maxMs: 400 },
    oneEuro: LIGHT_EURO,
    features: { ...OFF },
    hiddenHold: false,
    edgeCut: false,
    predict: false,
  },
  current: {
    confidence: { detection: 0.35, presence: 0.3, tracking: 0.5 },
    coasting: { minMs: 300, frames: 5, maxMs: 450 },
    oneEuro: DISPLAY_EURO,
    features: {
      refindCrops: true,
      poseSeeds: true,
      zoomCrop: true,
      rejection: true,
      fastCoast: true,
      stableSize: true,
      stalls: true,
      duplicates: true,
      strayGuard: true,
      labelTiebreak: false,
      confirmFrames: 1,
      plausibility: false,
    },
    hiddenHold: true,
    edgeCut: true,
    predict: true,
  },
  // From the Round 2 ablation (npm run ablation; PLAN.md, Tracking configuration).
  tuned: {
    // Not measurable from recordings (they hold only what the tracker returned at 0.35 / 0.3). Kept: they help
    // find and keep hands, and the full-frame phantoms they may add are caught by confirmation and plausibility.
    confidence: { detection: 0.35, presence: 0.3, tracking: 0.5 },
    coasting: { minMs: 200, frames: 3, maxMs: 400 },
    oneEuro: DISPLAY_EURO,
    features: { ...OFF, duplicates: true, stalls: true, confirmFrames: 3, plausibility: true, labelTiebreak: true },
    hiddenHold: false,
    edgeCut: true,
    predict: true,
  },
  // Round 2b, the default: plain MediaPipe (baseline), plus only what costs no smoothness (npm run audit:display):
  // duplicate dropping, the left/right tie-break, motion-aware coasting, and a steadier light display filter. No display prediction
  // (it made the still hand move 24–28% more and wobble 14–26% more, for no lag gain). Everything else: ?mech=.
  new: {
    confidence: { detection: 0.5, presence: 0.5, tracking: 0.5 },
    coasting: { minMs: 200, frames: 3, maxMs: 400 },
    oneEuro: RESPONSIVE_EURO,
    // Motion-aware coasting: a hand lost while moving fast is kept up to 650 ms (fast moves lost 12 → 4 laptop,
    // 8 → 6 phone; wrong finger unchanged with the 3D pinch check; npm run audit:fast).
    // Round 3: plausibility on (synthesis conflict 3): phantom copies of a hand made false pinches and false
    // strings on the phone; the Round 2b display audit measured no smoothness cost.
    features: { ...OFF, duplicates: true, labelTiebreak: true, fastCoast: true, plausibility: true },
    hiddenHold: false,
    edgeCut: true, // a pinch rule only (no effect on the drawing): no pinch from a hand cut off at the image edge
    predict: false,
    // Round 3 (QA-1 F2): a pose result made the hand result it overlapped 34–44 ms later. `new` uses pose only to
    // tell people apart (pose seeds and zoom are off), so once every 2 s is enough to notice a second person; with
    // more than 2 hands in view it still runs at TRACKING.poseFps.
    pose: { searchMs: 2000, censusMs: 2000 },
  },
};

/** A copy of `p` with one mechanism switched on or off. */
export function withMechanism(p: Profile, m: Mechanism, on: boolean): Profile {
  const cur = PROFILES.current;
  const base = PROFILES.baseline;
  const q: Profile = { ...p, confidence: { ...p.confidence }, coasting: { ...p.coasting }, oneEuro: { ...p.oneEuro }, features: { ...p.features } };
  switch (m) {
    case 'loweredThresholds':
      q.confidence = on ? { ...cur.confidence } : { ...base.confidence };
      break;
    case 'longCoast':
      q.coasting = on ? { ...cur.coasting } : { ...base.coasting };
      break;
    case 'smoothing':
      q.oneEuro = on ? { ...DISPLAY_EURO } : { ...LIGHT_EURO };
      break;
    case 'hiddenHold':
      q.hiddenHold = on;
      break;
    case 'edgeCut':
      q.edgeCut = on;
      break;
    case 'predict':
      q.predict = on;
      break;
    case 'confirmFrames':
      q.features.confirmFrames = on ? 3 : 1;
      break;
    default:
      q.features[m] = on;
  }
  return q;
}

/** Every mechanism, in the order the ablation adds them. */
export const MECHANISMS: readonly Mechanism[] = [
  'loweredThresholds',
  'refindCrops',
  'poseSeeds',
  'zoomCrop',
  'longCoast',
  'fastCoast',
  'rejection',
  'stableSize',
  'stalls',
  'duplicates',
  'strayGuard',
  'labelTiebreak',
  'confirmFrames',
  'plausibility',
  'smoothing',
  'hiddenHold',
  'edgeCut',
  'predict',
];

/** Mechanisms that only act in the live worker (a recording holds only what the worker returned). */
export const LIVE_ONLY: ReadonlySet<Mechanism> = new Set<Mechanism>(['loweredThresholds', 'refindCrops', 'poseSeeds', 'zoomCrop']);

/** Sets the app's tracking and gesture settings from a profile (before the tracker starts, and in offline tests). */
export function applyProfile(p: Profile): void {
  const c = TRACKING.confidence;
  c.minHandDetectionConfidence = p.confidence.detection;
  c.minHandPresenceConfidence = p.confidence.presence;
  c.minTrackingConfidence = p.confidence.tracking;
  Object.assign(TRACKING.coasting, p.coasting);
  TRACKING.oneEuro.image = { ...p.oneEuro };
  Object.assign(TRACKING.features, p.features);
  GESTURES.pinch.uncertain.enabled = p.hiddenHold;
  GESTURES.pinch.uncertain.edgeCut = p.edgeCut;
  TRACKING.poseSearchMs = (p.pose ?? DEFAULT_POSE).searchMs;
  TRACKING.poseCensusMs = (p.pose ?? DEFAULT_POSE).censusMs;
}

/** The profile a URL asks for: `?config=` (default `tuned`) and `?mech=+a,-b`. Unknown names are ignored. */
export function profileFromParams(params: URLSearchParams): { name: ProfileName; profile: Profile; changed: string[] } {
  const asked = params.get('config');
  const name: ProfileName = PROFILE_NAMES.includes(asked as ProfileName) ? (asked as ProfileName) : DEFAULT_PROFILE;
  let profile = PROFILES[name];
  const changed: string[] = [];
  for (const part of (params.get('mech') ?? '').split(',')) {
    const s = part.trim();
    if (!s) continue;
    const on = !s.startsWith('-');
    const m = s.replace(/^[+-]/, '') as Mechanism;
    if (!MECHANISMS.includes(m)) continue;
    profile = withMechanism(profile, m, on);
    changed.push(`${on ? '+' : '-'}${m}`);
  }
  return { name, profile, changed };
}
