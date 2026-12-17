/**
 * Taut, Phase 1a: make, pin and pluck strings with sound (Simple mode:
 * single-finger pinches), the hand skeleton coloured by instrument, phone
 * portrait and landscape, and the main player when several people are on
 * camera. Plus the dev tools (landmark recorder and replayer, debug readout).
 *
 * Dev tools show in `npm run dev`, or on any build with `?dev` (or `?dev=1`)
 * in the URL. The D key shows or hides the debug readout on any build.
 */
import './styles/fonts';
import './styles/app.css';
import { CameraError, checkFrameRate, onEachVideoFrame, screenIsPortrait, startCamera, type CameraSession } from './camera';
import { AdaptiveResolution } from './camera/adaptiveResolution';
import { AudioEngine } from './audio/engine';
import { TICK, TWANG, VOICING } from './audio/voicing';
import { PlayEngine, pinchTips, type EngineOutput } from './gestures/engine';
import { pinchPoint } from './gestures/pinch';
import { GESTURES } from './gestures/config';
import { FINGERS, instrumentForSingleFinger, type Finger } from './model/instruments';
import { personAt } from './model/players';
import { midiToHz, noteName } from './model/pitch';
import type { StringEvent, TautString } from './model/strings';
import { Vibration, tauFromT60, visibleFrequency } from './model/vibration';
import { HandPersistence } from './tracking/coasting';
import { DistanceHint } from './tracking/distanceHint';
import { FarHint } from './tracking/farHint';
import { handSize, type ZoomRect } from './tracking/zoom';
import { CameraFpsHint } from './tracking/cameraFpsHint';
import { TRACKING } from './tracking/config';
import { canvasToSpace, clipSegment, spaceToCanvas, type Pt } from './tracking/space';
import type { PoseFrame } from './tracking/workerProtocol';
import { FrameStats, formatDebug } from './dev/debugOverlay';
import { LandmarkRecorder, downloadRecording } from './dev/recorder';
import { Replayer, loadRecordingFile } from './dev/replayer';
import { PinchTestRunner } from './dev/pinchTestUi';
import { CalibrationRunner } from './ui/calibrationUi';
import { clearCalibration, loadCalibration, markOffered, saveCalibration, wasOffered } from './ui/calibrationStore';
import { baseThresholds } from './gestures/pinch';
import {
  PULSE_MS,
  VideoLayer,
  drawHandOverlay,
  drawPickDots,
  drawPinchBars,
  drawPinchRings,
  drawStrings,
  drawTag,
  mixToCss,
  onThemeChange,
  readTheme,
  type BarHand,
  type DrawableString,
  type OverlayHand,
  type PickDot,
  type PinchPulse,
  type PinchRing,
} from './render';
import { coverTransform, type HandFrame, type SourceInfo, type ViewTransform } from './tracking';
import { LM } from './tracking/types';
import type { Tracker } from './tracking/handLandmarker';

const devMode = import.meta.env.DEV || new URLSearchParams(location.search).has('dev');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

function $<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} missing from index.html`);
  return el as T;
}

const canvas = $<HTMLCanvasElement>('stage');
const ctx = canvas.getContext('2d', { alpha: false })!;
const video = $<HTMLVideoElement>('camera');
const startCard = $<HTMLElement>('start-card');
const startButton = $<HTMLButtonElement>('start-button');
const startError = $<HTMLElement>('start-error');
const debugReadout = $<HTMLElement>('debug-readout');
const devPanel = $<HTMLElement>('dev-panel');
const devDetails = $<HTMLDetailsElement>('dev-details');
const recordButton = $<HTMLButtonElement>('record-button');
const loadButton = $<HTMLButtonElement>('load-button');
const loadInput = $<HTMLInputElement>('load-input');
const stopReplayButton = $<HTMLButtonElement>('stop-replay-button');
const devStatus = $<HTMLOutputElement>('dev-status');
const calibrateButton = $<HTMLButtonElement>('calibrate-button');
const resetCalibrationButton = $<HTMLButtonElement>('reset-calibration-button');
const calibrateOffer = $<HTMLElement>('calibrate-offer');
const offerCalibrate = $<HTMLButtonElement>('offer-calibrate');
const offerLater = $<HTMLButtonElement>('offer-later');
const distanceHintEl = $<HTMLElement>('distance-hint');
const farHintEl = $<HTMLElement>('far-hint');
const cameraFpsHintEl = $<HTMLElement>('camera-fps-hint');
const toastEl = $<HTMLElement>('toast');
const lookingEl = $<HTMLElement>('looking');
const hud = $<HTMLElement>('hud');
const switchButton = $<HTMLButtonElement>('switch-button');
const clearButton = $<HTMLButtonElement>('clear-button');
const stringCount = $<HTMLOutputElement>('string-count');
const confirmEl = $<HTMLElement>('confirm');
const confirmSwitch = $<HTMLButtonElement>('confirm-switch');
const confirmCancel = $<HTMLButtonElement>('confirm-cancel');
const pinchTestButton = $<HTMLButtonElement>('pinch-test-button');
const pinchBars = $<HTMLCanvasElement>('pinch-bars');

type Mode = 'idle' | 'starting' | 'live' | 'replay';

const state = {
  mode: 'idle' as Mode,
  hands: [] as HandFrame[],
  source: null as SourceInfo | null,
  camera: null as CameraSession | null,
  tracker: null as Tracker | null,
  replayer: null as Replayer | null,
  replayFrameIndex: -1,
  /** Hands on screen, including coasting ones. */
  shown: 0,
  coasting: 0,
  stopFrameLoop: null as (() => void) | null,
  /** The last play engine output (hands, colours, tags). */
  play: null as EngineOutput | null,
  poseMs: null as number | null,
  /** The zoomed-in crop for far-away hands on the last frame, or null. */
  zoom: null as ZoomRect | null,
  /** Timings for "time to first hand", ms from the Start tap. */
  timing: { pageToTrackerReady: null as number | null, startToLive: null as number | null, startToFirstResult: null as number | null, startToFirstHand: null as number | null },
  startedAt: 0,
  foundHand: false,
};

const stats = new FrameStats();
/** Hand identity, bad-frame rejection, smoothing and coasting (see tracking/coasting.ts). */
const persistence = new HandPersistence({
  imageSize: () => ({ width: state.source?.width ?? 1280, height: state.source?.height ?? 720 }),
});
const engine = new PlayEngine();
const distanceHint = new DistanceHint();
const farHint = new FarHint();
/** Last time the pose tracker saw a second body (for going back to tracking 2 hands). */
let lastMultiBody = -Infinity;
const cameraFpsHint = new CameraFpsHint();
let adaptive = new AdaptiveResolution();
let audio: AudioEngine | null = null;
const vibrations = new Map<number, Vibration>();

/** Starts sound. Must run inside a tap or click handler. */
function ensureAudio(): void {
  if (!audio) audio = new AudioEngine();
  else audio.resume();
}

// ---------- preload: model and warm-up while the start screen shows ----------

const pageStart = performance.now();
const trackerReady: Promise<Tracker> = import('./tracking/handLandmarker')
  .then((m) => m.createTracker())
  .then((t) => {
    state.tracker = t;
    state.timing.pageToTrackerReady = performance.now() - pageStart;
    return t;
  });
trackerReady.catch(() => {
  /* reported when Start is pressed */
});

// ---------- each detection result ----------

/** Feeds one detection result (live or replayed) through tracking and the play engine. */
function onHands(hands: HandFrame[], nowMs: number, poses: PoseFrame[] | null = null): void {
  state.hands = hands;
  const tracked = persistence.update(hands, nowMs);
  distanceHintEl.hidden = !distanceHint.update(hands, nowMs, persistence.justLost);
  const src = state.source ?? { width: 1280, height: 720 };
  // "Come a bit closer" (never together with "Move your hand back a little").
  farHintEl.hidden = !farHint.update(hands, poses, nowMs, src.width / src.height) || !distanceHintEl.hidden;
  if (hands.length > 0 && !state.foundHand) {
    state.foundHand = true;
    if (state.mode === 'live') state.timing.startToFirstHand = performance.now() - state.startedAt;
    lookingEl.hidden = true;
  }
  const source = state.source ?? { width: 1280, height: 720, mirrored: true };
  const view = currentView();
  const out = engine.update({
    t: nowMs,
    hands: tracked,
    size: source,
    mirrored: source.mirrored,
    poses,
    visible: (s) => {
      const seg = screenSegment(s, view);
      return seg ? [canvasToSpace(seg[0], source, view), canvasToSpace(seg[1], source, view)] : null;
    },
  });
  state.play = out;
  if (calibration.isRunning) {
    // The main player's tracked hand that scores highest: the pinching hand (or, open, the safer high reading).
    const ok = new Set(tracked.filter((h) => h.status === 'tracked').map((h) => h.id));
    const main = out.hands
      .filter((h) => h.main && ok.has(h.id))
      .sort((a, b) => Math.max(...Object.values(b.pinch.scores)) - Math.max(...Object.values(a.pinch.scores)))[0];
    calibration.tick(nowMs, main ? main.pinch.scores : null);
  }
  // One person: the tracker looks for 2 hands (it can then skip its palm detector); several: up to 6.
  const tracker = state.tracker;
  if (state.mode === 'live' && tracker && !tracker.fixedHands) {
    if (engine.multiBody(nowMs)) lastMultiBody = nowMs;
    tracker.setMaxHands(nowMs - lastMultiBody < TRACKING.soloAfterMs ? TRACKING.maxHands : TRACKING.soloHands);
  }
  handleOutput(out, nowMs);
}

function handleOutput(out: Pick<EngineOutput, 'strings' | 'plucks' | 'player'>, nowMs: number): void {
  handleStringEvents(out.strings, nowMs);
  for (const p of out.plucks) {
    const s = p.string;
    audio?.play({ instrument: s.instrument, freq: midiToHz(s.note), strength: p.strength, position: p.position, direction: p.direction, pan: p.pan, stringId: s.id });
    vibrationFor(s).excite(nowMs, p.strength, p.position);
  }
  for (const e of out.player) {
    if (e.type === 'confirm') showConfirm(e.reason);
    else if (e.type === 'reset') {
      audio?.stop(120);
      for (const v of vibrations.values()) v.stop();
      showToast('New player — strings cleared');
    } else if (e.type === 'released') showToast('Player left — the next person to pinch plays');
  }
  updateHud();
}

function handleStringEvents(events: readonly StringEvent[], nowMs: number): void {
  for (const e of events) {
    if (e.type === 'note') {
      // A soft tick at each new note, like frets.
      audio?.play({ instrument: e.string.instrument, freq: midiToHz(e.string.note), strength: TICK.strength, position: 0.5, direction: 1, pan: 0, kind: 'tick' });
    } else if (e.type === 'pinned') {
      maybeOfferCalibration();
      // Snaps into place with a small twang and one quick wobble.
      audio?.play({ instrument: e.string.instrument, freq: midiToHz(e.string.note), strength: TWANG.strength, position: 0.5, direction: 1, pan: 0, stringId: e.string.id });
      vibrationFor(e.string).excite(nowMs, 0.35, 0.5);
    } else if (e.type === 'removed') {
      audio?.stop(150, e.id);
      if (e.reason === 'limit') showToast('Six strings is the limit — the oldest one faded away');
    } else if (e.type === 'no-instrument') {
      showToast(`${cap(e.fingers[0])} + ${e.fingers[1]} makes no instrument — try matching fingers`);
    }
  }
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function vibrationFor(s: TautString): Vibration {
  let v = vibrations.get(s.id);
  if (!v) {
    v = new Vibration(visibleFrequency(midiToHz(s.note)), tauFromT60(VOICING[s.instrument].t60));
    vibrations.set(s.id, v);
  }
  return v;
}

function resetHands(): void {
  state.hands = [];
  state.play = null;
  persistence.reset();
  distanceHint.reset();
  distanceHintEl.hidden = true;
  farHint.reset();
  farHintEl.hidden = true;
  state.zoom = null;
  lastMultiBody = -Infinity;
  cameraFpsHint.reset();
  cameraFpsHintEl.hidden = true;
  engine.reset();
  vibrations.clear();
  hideConfirm();
  updateHud();
}

const recorder = new LandmarkRecorder();
const videoLayer = new VideoLayer();
let theme = readTheme();
onThemeChange((t) => (theme = t));

// ---------- canvas sizing and the video-to-screen transform ----------

const dprNow = () => Math.min(window.devicePixelRatio || 1, 2);

function resizeCanvas(): void {
  const dpr = dprNow();
  const w = Math.round(canvas.clientWidth * dpr);
  const h = Math.round(canvas.clientHeight * dpr);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
}
window.addEventListener('resize', resizeCanvas);
window.addEventListener('orientationchange', resizeCanvas);
resizeCanvas();

/** The one transform from the camera image to the screen: video, hands, strings and taps all use it. */
function currentView(): ViewTransform {
  const source = state.source ?? { width: 1280, height: 720, mirrored: true };
  return coverTransform(source, canvas.width, canvas.height);
}

/**
 * A string's ends on screen. Strings live in camera space; after a rotation
 * part of one can fall outside the screen. It is then clipped to the screen
 * edge (never deleted); one that is entirely off-screen is pulled in to lie
 * along the nearest edge.
 */
function screenSegment(s: TautString, view: ViewTransform): [Pt, Pt] | null {
  const source = state.source ?? { width: 1280, height: 720, mirrored: true };
  const a = spaceToCanvas(s.a, source, view);
  const b = spaceToCanvas(s.b, source, view);
  const m = 10 * dprNow();
  const rect = { x0: m, y0: m, x1: canvas.width - m, y1: canvas.height - m };
  const clipped = clipSegment(a, b, rect);
  if (clipped) return clipped;
  const clamp = (p: Pt) => ({ x: Math.min(rect.x1, Math.max(rect.x0, p.x)), y: Math.min(rect.y1, Math.max(rect.y0, p.y)) });
  const ca = clamp(a);
  const cb = clamp(b);
  return Math.hypot(ca.x - cb.x, ca.y - cb.y) > 4 ? [ca, cb] : null;
}

// ---------- draw loop (once per display frame) ----------

function draw(now: number): void {
  resizeCanvas();
  if (state.mode === 'replay' && state.replayer) {
    const r = state.replayer.frameAt(now);
    if (r && r.index !== state.replayFrameIndex) {
      // Feed frames the screen skipped (a slow frame or a stall) in order, at
      // their recorded spacing, so a replay always gives the same gestures.
      const frames = state.replayer.recording.frames;
      const from = r.index > state.replayFrameIndex ? state.replayFrameIndex + 1 : r.index;
      const end = frames[r.index]?.t ?? 0;
      for (let i = from; i <= r.index; i++) {
        const f = frames[i];
        onHands(f?.hands ?? [], now - (end - (f?.t ?? end)), f?.poses ?? null);
      }
      state.replayFrameIndex = r.index;
      stats.add(now, r.frame?.detectionMs);
    }
  }
  const view = currentView();
  const dpr = dprNow();
  const t0 = performance.now();
  videoLayer.draw(ctx, state.mode === 'live' ? video : null, view, theme);

  // Strings.
  const drawable: DrawableString[] = [];
  for (const s of engine.board.strings) {
    const seg = screenSegment(s, view);
    if (!seg) continue;
    const fade = s.state === 'removing' ? Math.max(0, 1 - (now - (s.removedAt ?? now)) / 450) : 1;
    const v = vibrations.get(s.id) ?? null;
    v?.prune(now);
    drawable.push({ a: seg[0], b: seg[1], colour: theme.instrument[s.instrument], alpha: fade, label: noteName(s.note), vibration: v, live: s.state === 'live' });
  }
  drawStrings(ctx, drawable, theme, dpr, now, reducedMotion.matches);

  // Hands, coloured by instrument.
  const shown = persistence.view(now);
  state.shown = shown.length;
  state.coasting = shown.filter((h) => h.status === 'coasting').length;
  const playHands = new Map((state.play?.hands ?? []).map((h) => [h.id, h]));
  const othersVisible = engine.persons.filter((p) => p.handIds.length > 0).length > 1;
  const overlay: OverlayHand[] = shown.map((h) => {
    const ph = playHands.get(h.id);
    const mix = engine.colourAt(h.id, now);
    const item: OverlayHand = {
      hand: h.hand,
      opacity: h.opacity,
      colour: mixToCss(mix, theme),
      palmColour: mixToCss(mix, { ...theme, ink: theme.muted }),
      other: othersVisible && engine.player.id !== null && ph !== undefined && !ph.main,
      pinch: ph?.pinch.finger ? `${ph.pinch.finger.toUpperCase()} PINCH` : null,
      pinchTips: pinchTips(ph?.pinch.finger ?? null),
    };
    return item;
  });
  const boxes = drawHandOverlay(ctx, overlay, view, theme, dpr);

  // Tags: instrument names near pinching hands, "Main player" when others are visible.
  shown.forEach((h, i) => {
    const ph = playHands.get(h.id);
    const box = boxes[i];
    if (!ph || !box || overlay[i]!.other) return;
    if (ph.tag) {
      const at = ph.tagAt ? toCanvasPt(ph.tagAt, view) : { x: (box.x0 + box.x1) / 2, y: box.y0 };
      const key = ph.tagKey;
      const fill = key !== 'default' && key !== 'grey' ? theme.instrument[key] : theme.memphisPaper;
      drawTag(ctx, ph.tag, at.x, Math.max(16 * dpr, at.y - 30 * dpr), { fill, text: theme.memphisInk, shadow: theme.memphisInk, size: 12 }, theme, dpr, h.opacity);
    }
    if (othersVisible && ph.main) {
      drawTag(ctx, 'Main player', (box.x0 + box.x1) / 2, box.y1 + 16 * dpr, { fill: '#FFC93C', text: theme.memphisInk, shadow: '#FF6B5B', size: 11 }, theme, dpr, h.opacity);
    }
  });

  drawPinchFeedback(shown, playHands, overlay, view, dpr, now);
  // Pointing: a glowing pick dot on the index fingertip, ready to pluck.
  const dots: PickDot[] = [];
  shown.forEach((h, i) => {
    const ph = playHands.get(h.id);
    if (ph?.pinch.pointing && !overlay[i]!.other) dots.push({ ...toCanvasPt(h.hand.landmarks[LM.INDEX_TIP]!, view), alpha: h.opacity });
  });
  feedback.pickDots = dots.length;
  if (dots.length) feedback.pickDotsSeen++;
  drawPickDots(ctx, dots, theme, dpr);
  stats.addDraw(performance.now() - t0);
  if (devMode && devDetails.open) drawDevBars(shown, playHands);
  pinchTest.tick(now);
  calibration.tick(now, null);
  if (state.mode === 'live') cameraFpsHintEl.hidden = !cameraFpsHint.update(now);
  updateDebug(now);
  requestAnimationFrame(draw);
}
requestAnimationFrame(draw);

// ---------- pinch feedback: a ring that fills as a pinch builds, a pulse when it triggers ----------

const ringFill = new Map<number, number>();
/** Counts of drawn rings and pulses (read by the browser tests). */
const feedback = { rings: 0, pulses: 0, ringsSeen: 0, pulsesSeen: 0, pickDots: 0, pickDotsSeen: 0 };
const lastSerial = new Map<number, number>();
const pulses = new Map<number, PinchPulse & { t0: number }>();

type ShownHand = ReturnType<typeof persistence.view>[number];
type PlayHand = EngineOutput['hands'][number];
const fingerColour = (f: Finger) => theme.instrument[instrumentForSingleFinger(f)];

function drawPinchFeedback(shown: readonly ShownHand[], playHands: Map<number, PlayHand>, overlay: readonly OverlayHand[], view: ViewTransform, dpr: number, now: number): void {
  const rings: PinchRing[] = [];
  const seen = new Set<number>();
  shown.forEach((h, i) => {
    const ph = playHands.get(h.id);
    if (!ph || overlay[i]!.other) return;
    seen.add(h.id);
    const p = ph.pinch;
    // A new pinch: one short pulse at the pinch point.
    const before = lastSerial.get(h.id);
    lastSerial.set(h.id, p.serial);
    if (before !== undefined && p.serial > before && p.finger) {
      const at = toCanvasPt(pinchPoint(h.hand, p.finger), view);
      pulses.set(h.id, { ...at, colour: fingerColour(p.finger), age: 0, t0: now });
    }
    // Building up: the best finger's score from `ringFrom` up to its `on` threshold.
    let target = 0;
    let finger: Finger | null = null;
    if (!p.finger && h.status === 'tracked') {
      finger = p.pending?.finger ?? p.best;
      if (finger) {
        const on = p.thresholds[finger].on;
        target = p.pending ? 1 : Math.max(0, Math.min(1, (p.scores[finger] - GESTURES.pinch.ringFrom) / (on - GESTURES.pinch.ringFrom)));
      }
    }
    const shownFill = (ringFill.get(h.id) ?? 0) * 0.6 + target * 0.4;
    ringFill.set(h.id, shownFill);
    if (finger && shownFill > 0.04) {
      rings.push({ ...toCanvasPt(pinchPoint(h.hand, finger), view), fill: shownFill, colour: fingerColour(finger), alpha: h.opacity * Math.min(1, shownFill * 3) });
    }
  });
  for (const id of [...ringFill.keys()]) if (!seen.has(id)) ringFill.delete(id);
  const live: PinchPulse[] = [];
  for (const [id, q] of pulses) {
    const age = now - q.t0;
    if (age > PULSE_MS) pulses.delete(id);
    else live.push({ ...q, age });
  }
  feedback.rings = rings.length;
  feedback.pulses = live.length;
  if (rings.length) feedback.ringsSeen++;
  if (live.length) feedback.pulsesSeen++;
  drawPinchRings(ctx, rings, live, theme, dpr, reducedMotion.matches);
}

/** Dev view: live pinch scores of the hands in view, left to right. */
function drawDevBars(shown: readonly ShownHand[], playHands: Map<number, PlayHand>): void {
  const hands: BarHand[] = [];
  const sorted = [...shown].sort((a, b) => (a.hand.landmarks[0]!.x - b.hand.landmarks[0]!.x) * (state.source?.mirrored === false ? 1 : -1));
  sorted.forEach((h) => {
    const ph = playHands.get(h.id);
    if (!ph) return;
    const p = ph.pinch;
    hands.push({
      name: `HAND ${String.fromCharCode(65 + hands.length)}${ph.main ? '' : ' (other)'}`,
      orientation: p.orientation,
      facing: p.facing,
      scores: p.scores,
      thresholds: p.thresholds,
      held: p.finger,
      pending: p.pending?.finger ?? null,
      colours: Object.fromEntries(FINGERS.map((f) => [f, fingerColour(f)])) as Record<Finger, string>,
    });
  });
  drawPinchBars(pinchBars, hands.slice(0, 4), dprNow());
}

function toCanvasPt(p: { x: number; y: number }, view: ViewTransform): Pt {
  const nx = view.mirrored ? 1 - p.x : p.x;
  return { x: view.offsetX + nx * view.drawWidth, y: view.offsetY + p.y * view.drawHeight };
}

let lastDebugUpdate = 0;
function updateDebug(now: number): void {
  if (debugReadout.hidden || now - lastDebugUpdate < 250) return;
  lastDebugUpdate = now;
  const s = state.source;
  const info: Parameters<typeof formatDebug>[0] = {
    mode: state.mode,
    fps: stats.fps,
    detectionMs: stats.detectionMs,
    drawMs: stats.drawMs,
    hands: state.shown,
    coasting: state.coasting,
    rejected: persistence.rejectedFrames,
  };
  if (s) info.source = `${s.width}×${s.height}${s.frameRate ? ` @${Math.round(s.frameRate)}` : ''}${s.mirrored ? ' mirrored' : ''}`;
  if (state.mode === 'live' && state.camera) {
    // What the camera says it is doing right now (track.getSettings()).
    const cs = state.camera.settings();
    info.source = `${cs.width ?? '?'}×${cs.height ?? '?'}${cs.frameRate ? ` @${Math.round(cs.frameRate)}` : ''} mirrored`;
  }
  if (state.mode === 'live') {
    info.cameraFps = stats.cameraFps;
    info.lagMs = stats.lagMs;
  }
  if (state.mode === 'live' && state.tracker) {
    info.delegate = state.tracker.delegate;
    info.thread = state.tracker.thread;
    info.maxHands = state.tracker.maxHands;
    if (state.poseMs !== null) info.poseMs = state.poseMs;
  } else if (state.mode === 'replay' && s) {
    // What the recording was made with, if it says.
    if (s.delegate) info.delegate = s.delegate;
    if (s.thread) info.thread = s.thread;
  }
  info.people = engine.persons.filter((p) => p.handIds.length > 0).length;
  const orients = (state.play?.hands ?? []).map((h, i) => `${String.fromCharCode(65 + i)} ${h.pinch.orientation} ${h.pinch.facing >= 0 ? '+' : ''}${h.pinch.facing.toFixed(2)}`);
  if (orients.length && devMode) info.orient = orients.join(' ');
  // Each hand's size as a share of the frame (how far it is), and whether the far-away zoom is on.
  if (state.hands.length || state.zoom) {
    const aspect = s ? s.width / s.height : 16 / 9;
    const sizes = state.hands.map((h, i) => `${String.fromCharCode(65 + i)} ${Math.round(handSize(h, aspect) * 100)}%${h.source === 'zoom' ? ' zoom' : ''}`);
    info.size = `${sizes.join(' ')}${state.zoom ? `${sizes.length ? ' · ' : ''}zoom ${Math.round(state.zoom.w * 100)}%` : ''}`;
  }
  debugReadout.textContent = formatDebug(info);
  if (recorder.isRecording) {
    devStatus.textContent = `Recording… ${(recorder.elapsed(performance.now()) / 1000).toFixed(1)} s, ${recorder.frameCount} frames`;
  }
}

// ---------- HUD: string count, Clear all, Switch player; toast; confirm ----------

function updateHud(): void {
  const n = engine.board.pinnedCount;
  stringCount.value = `${n}/6`;
  clearButton.disabled = engine.board.strings.every((s) => s.state === 'removing');
  const people = engine.persons.filter((p) => p.handIds.length > 0);
  switchButton.hidden = people.length < 2;
}

let toastTimer = 0;
function showToast(text: string): void {
  toastEl.textContent = text;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (toastEl.hidden = true), 3200);
}

function showConfirm(reason: 'switch' | 'takeover'): void {
  confirmEl.hidden = false;
  confirmEl.dataset.reason = reason;
  confirmCancel.textContent = reason === 'takeover' ? 'Keep strings' : 'Cancel';
  confirmSwitch.focus({ preventScroll: true });
}

function hideConfirm(): void {
  confirmEl.hidden = true;
}

function answerConfirm(accept: boolean): void {
  hideConfirm();
  const now = performance.now();
  const r = engine.confirm(accept, now);
  handleOutput({ strings: r.strings, plucks: [], player: r.player }, now);
}

confirmSwitch.addEventListener('click', () => {
  ensureAudio();
  answerConfirm(true);
});
confirmCancel.addEventListener('click', () => answerConfirm(false));

clearButton.addEventListener('click', () => {
  ensureAudio();
  const now = performance.now();
  audio?.stop(150);
  for (const v of vibrations.values()) v.stop();
  handleStringEvents(engine.clear(now), now);
  updateHud();
});

function switchTo(personId: number): void {
  const now = performance.now();
  const r = engine.requestSwitch(personId, now);
  handleOutput({ strings: r.strings, plucks: [], player: r.player }, now);
}

/** "Switch player" cycles through the people on camera. */
switchButton.addEventListener('click', () => {
  ensureAudio();
  const people = engine.persons.filter((p) => p.handIds.length > 0).sort((a, b) => a.centre.x - b.centre.x);
  if (people.length < 2) return;
  const i = people.findIndex((p) => p.id === engine.player.id);
  switchTo(people[(i + 1) % people.length]!.id);
});

/** Tap or click on another person (near their hands or body) to make them the main player. */
canvas.addEventListener('pointerdown', (e) => {
  if (state.mode !== 'live' && state.mode !== 'replay') return;
  const dpr = dprNow();
  const view = currentView();
  const source = state.source ?? { width: 1280, height: 720, mirrored: true };
  const p = canvasToSpace({ x: e.offsetX * dpr, y: e.offsetY * dpr }, source, view);
  const who = personAt(engine.persons.filter((q) => q.handIds.length > 0), p);
  if (who !== null && who !== engine.player.id) {
    ensureAudio();
    switchTo(who);
  }
});

// ---------- live camera ----------

function cameraSource(cam: CameraSession, tracker: Tracker): SourceInfo {
  const s: SourceInfo = { width: cam.width, height: cam.height, mirrored: true };
  if (cam.frameRate !== undefined) s.frameRate = cam.frameRate;
  s.delegate = tracker.delegate;
  s.thread = tracker.thread;
  return s;
}

async function startLive(): Promise<void> {
  // Sound needs this tap: start it before anything else.
  ensureAudio();
  state.mode = 'starting';
  state.startedAt = performance.now();
  state.foundHand = false;
  state.timing.startToLive = state.timing.startToFirstResult = state.timing.startToFirstHand = null;
  startButton.disabled = true;
  startButton.textContent = 'Starting…';
  startError.hidden = true;
  try {
    const [cam, tracker] = await Promise.all([state.camera ? Promise.resolve(state.camera) : startCamera(video), trackerReady]);
    state.camera = cam;
    state.tracker = tracker;
  } catch (err) {
    state.mode = 'idle';
    startButton.disabled = false;
    startButton.textContent = 'Try again';
    startError.hidden = false;
    startError.textContent =
      err instanceof CameraError ? err.message : `Hand tracking could not load (${err instanceof Error ? err.message : String(err)}).`;
    return;
  }
  enterLive();
  state.timing.startToLive = performance.now() - state.startedAt;
  // In the background: drop to 640×480 if this camera is too slow at 1280×720.
  void checkFrameRate(state.camera).then((switched) => {
    if (switched && state.camera && state.tracker && state.mode === 'live') state.source = cameraSource(state.camera, state.tracker);
  });
}

function enterLive(): void {
  const cam = state.camera;
  const tracker = state.tracker;
  if (!cam || !tracker) return;
  state.mode = 'live';
  state.source = cameraSource(cam, tracker);
  resetHands();
  stats.reset();
  adaptive = new AdaptiveResolution();
  startCard.hidden = true;
  hud.hidden = false;
  lookingEl.hidden = state.foundHand;
  recordButton.disabled = false;
  pinchTestButton.disabled = false;
  calibrateButton.disabled = false;
  state.stopFrameLoop?.();
  state.stopFrameLoop = onEachVideoFrame(video, (now) => {
    if (state.mode !== 'live') return;
    stats.addCameraFrame(now);
    cameraFpsHint.frame(now);
    videoLayer.markDirty();
    // One frame at a time: while the tracker is busy, newer camera frames are
    // skipped rather than queued, so the hands shown are never stale.
    if (tracker.busy) return;
    const sent = performance.now();
    const pose =
      tracker.canPose && engine.wantsPose(now, state.hands.length, { fps: TRACKING.poseFps, searchMs: TRACKING.poseSearchMs, censusMs: TRACKING.poseCensusMs });
    tracker.detect(video, now, { pose }).then(
      ({ hands, detectionMs, poses, poseMs, zoom }) => {
        if (state.mode !== 'live' || state.tracker !== tracker) return;
        const done = performance.now();
        if (state.timing.startToFirstResult === null) state.timing.startToFirstResult = done - state.startedAt;
        if (poseMs !== undefined) state.poseMs = poseMs;
        state.zoom = zoom ?? null;
        onHands(hands, now, poses ?? null);
        stats.add(done, detectionMs);
        stats.addLag(done - sent);
        recorder.add(hands, now, detectionMs, poses ?? null);
        // Detection slower than 30 ms for a few seconds: drop the camera to 640×480.
        if (adaptive.add(detectionMs, done)) void lowerCameraResolution(cam, tracker);
      },
      (err: unknown) => console.warn('Hand detection failed for one frame.', err),
    );
  });
}

async function lowerCameraResolution(cam: CameraSession, tracker: Tracker): Promise<void> {
  try {
    await cam.lowerResolution();
    if (state.mode === 'live' && state.camera === cam) state.source = cameraSource(cam, tracker);
    console.info(`Hand detection is slow: camera lowered to ${cam.width}×${cam.height}.`);
  } catch (err) {
    console.warn('Could not lower the camera resolution.', err);
  }
}

// The camera image size can change (rotation, lower resolution): keep the source in step.
video.addEventListener('resize', () => {
  if (state.mode !== 'live' || !state.camera || !state.tracker || video.videoWidth === 0) return;
  state.camera.width = video.videoWidth;
  state.camera.height = video.videoHeight;
  state.source = cameraSource(state.camera, state.tracker);
});

// Phones and tablets: ask the camera for a portrait or landscape image to match
// the screen. The stream keeps running and sound is not touched.
window.matchMedia('(orientation: portrait)').addEventListener('change', () => {
  resizeCanvas();
  const cam = state.camera;
  if (!cam || state.mode !== 'live') return;
  void cam.setOrientation(screenIsPortrait()).catch((err: unknown) => console.warn('Could not re-orient the camera.', err));
});

startButton.addEventListener('click', () => void startLive());

// ---------- dev tools ----------

if (devMode) {
  devPanel.hidden = false;
  debugReadout.hidden = false;
  // On small screens the panel starts folded, so it does not cover the playing area.
  devDetails.open = !window.matchMedia('(max-width: 640px), (max-height: 500px)').matches;
  setUpFilterSliders();
}

/** Dev panel sliders for the One Euro filter; they change TRACKING.oneEuro live. */
function setUpFilterSliders(): void {
  for (const input of devPanel.querySelectorAll<HTMLInputElement>('input[data-param]')) {
    const [space, key] = (input.dataset.param ?? '').split('.') as ['image' | 'world', 'minCutoff' | 'beta'];
    const out = devPanel.querySelector<HTMLOutputElement>(`output[data-for="${input.dataset.param}"]`);
    const show = () => {
      if (out) out.value = String(TRACKING.oneEuro[space][key]);
    };
    input.value = String(TRACKING.oneEuro[space][key]);
    show();
    input.addEventListener('input', () => {
      // Replace the object so every filter reads the new value on its next frame.
      TRACKING.oneEuro[space] = { ...TRACKING.oneEuro[space], [key]: Number(input.value) };
      show();
    });
  }
}

// D shows or hides the debug readout (fps, detect time, GPU/CPU, worker/main) on any build.
window.addEventListener('keydown', (e) => {
  if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.key.toLowerCase() !== 'd') return;
  const target = e.target as HTMLElement | null;
  if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
  debugReadout.hidden = !debugReadout.hidden;
  lastDebugUpdate = 0;
});

const pinchTest = new PinchTestRunner(
  {
    card: $('pinch-test'),
    count: $('pt-count'),
    title: $('pt-title'),
    detail: $('pt-detail'),
    seconds: $('pt-seconds'),
    progress: $<HTMLProgressElement>('pt-progress'),
    stop: $<HTMLButtonElement>('pt-stop'),
  },
  recorder,
  (message) => {
    devStatus.textContent = message;
    pinchTestButton.disabled = state.mode !== 'live';
    recordButton.disabled = state.mode !== 'live';
  },
);

// ---------- pinch calibration (optional, about 10 s) ----------

const calibration = new CalibrationRunner(
  {
    card: $('calibrate'),
    title: $('cal-title'),
    detail: $('cal-detail'),
    progress: $<HTMLProgressElement>('cal-progress'),
    cancel: $<HTMLButtonElement>('cal-cancel'),
  },
  (f) => baseThresholds(f),
  (result, cancelled) => {
    calibrateButton.disabled = state.mode !== 'live';
    if (result) {
      saveCalibration(result);
      engine.setCalibration(result);
      resetCalibrationButton.disabled = false;
      showToast('Pinch calibrated for your hand');
    } else if (!cancelled) showToast('I could not see your hand well enough — try the calibration again');
  },
);
engine.setCalibration(loadCalibration());
resetCalibrationButton.disabled = loadCalibration() === null;

function startCalibration(): void {
  if (state.mode !== 'live' || calibration.isRunning || pinchTest.isRunning) return;
  calibrateOffer.hidden = true;
  markOffered();
  calibrateButton.disabled = true;
  calibration.start(performance.now());
}

/** Offered once, after the first string is pinned (only live, and only without a stored calibration). */
function maybeOfferCalibration(): void {
  if (state.mode !== 'live' || wasOffered() || loadCalibration() || calibration.isRunning || pinchTest.isRunning) return;
  markOffered();
  calibrateOffer.hidden = false;
}

calibrateButton.addEventListener('click', startCalibration);
offerCalibrate.addEventListener('click', startCalibration);
offerLater.addEventListener('click', () => (calibrateOffer.hidden = true));
resetCalibrationButton.addEventListener('click', () => {
  clearCalibration();
  engine.setCalibration(null);
  resetCalibrationButton.disabled = true;
  showToast('Pinch calibration reset');
});

pinchTestButton.addEventListener('click', () => {
  if (state.mode !== 'live' || !state.source || recorder.isRecording) return;
  // A clean start: no strings to pluck by accident while moving around.
  const now = performance.now();
  audio?.stop(150);
  handleStringEvents(engine.clear(now), now);
  pinchTestButton.disabled = true;
  recordButton.disabled = true;
  devStatus.textContent = 'Pinch test running…';
  pinchTest.start(state.source, now);
});

recordButton.addEventListener('click', () => {
  if (!recorder.isRecording) {
    if (state.mode !== 'live' || !state.source) return;
    recorder.start(state.source, performance.now());
    recordButton.textContent = 'Stop and save';
    recordButton.setAttribute('aria-pressed', 'true');
    return;
  }
  const result = recorder.stop();
  recordButton.textContent = 'Record landmarks';
  recordButton.setAttribute('aria-pressed', 'false');
  if (result) {
    downloadRecording(result.recording, result.fileName);
    devStatus.textContent = `Saved ${result.fileName} (${result.recording.frames.length} frames).`;
  }
});

loadButton.addEventListener('click', () => {
  // A replay plays sound too, and this click is the tap browsers need.
  ensureAudio();
  loadInput.click();
});

loadInput.addEventListener('change', async () => {
  const file = loadInput.files?.[0];
  loadInput.value = '';
  if (!file) return;
  try {
    const recording = await loadRecordingFile(file);
    if (recorder.isRecording) recordButton.click();
    state.stopFrameLoop?.();
    state.stopFrameLoop = null;
    state.replayer = new Replayer(recording);
    state.replayer.start(performance.now());
    state.replayFrameIndex = -1;
    state.source = recording.source;
    state.mode = 'replay';
    resetHands();
    stats.reset();
    startCard.hidden = true;
    lookingEl.hidden = true;
    hud.hidden = false;
    recordButton.disabled = true;
    pinchTestButton.disabled = true;
    stopReplayButton.hidden = false;
    devStatus.textContent = `Replaying ${file.name}: ${recording.frames.length} frames, ${(state.replayer.duration / 1000).toFixed(1)} s, looping.`;
  } catch (err) {
    devStatus.textContent = `Could not load ${file.name}: ${err instanceof Error ? err.message : String(err)}`;
  }
});

stopReplayButton.addEventListener('click', () => {
  state.replayer = null;
  stopReplayButton.hidden = true;
  devStatus.textContent = 'Replay stopped.';
  if (state.camera && state.tracker) {
    enterLive();
  } else {
    state.mode = 'idle';
    state.source = null;
    resetHands();
    startCard.hidden = false;
    hud.hidden = true;
  }
});

// Test hook: read-only app state for Playwright (dev builds or ?dev only).
if (devMode) {
  (window as unknown as { __taut: unknown }).__taut = {
    state: () => {
      const view = currentView();
      const dpr = dprNow();
      const source = state.source ?? { width: 1280, height: 720, mirrored: true };
      const now = performance.now();
      return {
        mode: state.mode,
        hands: state.shown,
        detectedHands: state.hands.length,
        coasting: state.coasting,
        distanceHint: !distanceHintEl.hidden,
        cameraFpsHint: !cameraFpsHintEl.hidden,
        looking: !lookingEl.hidden,
        rejected: persistence.rejectedFrames,
        cameraSettings: state.camera?.settings() ?? null,
        oneEuro: TRACKING.oneEuro,
        readout: !debugReadout.hidden,
        source: state.source,
        fps: stats.fps,
        cameraFps: stats.cameraFps,
        drawMs: stats.drawMs,
        delegate: state.tracker?.delegate ?? null,
        thread: state.tracker?.thread ?? null,
        maxHands: state.tracker?.maxHands ?? null,
        trackerLoadMs: state.tracker?.loadMs ?? null,
        trackerWarmupMs: state.tracker?.warmupMs ?? null,
        trackerReady: state.tracker !== null,
        timing: state.timing,
        replayFrameIndex: state.replayFrameIndex,
        audio: audio ? { state: audio.ctx.state, silentSwitchFix: audio.silentSwitchFix } : null,
        strings: engine.board.strings.map((s) => {
          const seg = screenSegment(s, view);
          return {
            id: s.id,
            instrument: s.instrument,
            note: noteName(s.note),
            midi: s.note,
            state: s.state,
            a: s.a,
            b: s.b,
            screen: seg ? seg.map((p) => ({ x: p.x / dpr, y: p.y / dpr })) : null,
          };
        }),
        pinches: (state.play?.hands ?? []).map((h) => ({ id: h.id, finger: h.pinch.finger, best: h.pinch.best, scores: h.pinch.scores, orientation: h.pinch.orientation, facing: h.pinch.facing, serial: h.pinch.serial, pointing: h.pinch.pointing })),
        farHint: !farHintEl.hidden,
        zoom: state.zoom,
        handSources: state.hands.map((h) => h.source ?? 'full'),
        pinchTestRunning: pinchTest.isRunning,
        calibrating: calibration.isRunning,
        calibrationOffer: !calibrateOffer.hidden,
        calibration: loadCalibration(),
        pinchFeedback: { ...feedback },
        handColours: (state.play?.hands ?? []).map((h) => ({ id: h.id, main: h.main, personId: h.personId, finger: h.pinch.finger, tag: h.tag, colour: mixToCss(engine.colourAt(h.id, now), theme) })),
        instrumentColours: theme.instrument,
        inkColour: theme.ink,
        mainPlayer: engine.player.id,
        confirming: engine.player.confirming,
        people: engine.persons
          .filter((p) => p.handIds.length > 0)
          .map((p) => {
            const c = spaceToCanvas(p.centre, source, view);
            return { id: p.id, hands: p.handIds.length, screen: { x: c.x / dpr, y: c.y / dpr } };
          }),
      };
    },
    audioSelfTest: () => import('./audio/selfTest').then((m) => m.audioSelfTest()),
    /** Sets every pinned string vibrating hard (for measuring render time). */
    pluckAll: () => {
      const now = performance.now();
      for (const s of engine.board.strings) if (s.state === 'pinned') vibrationFor(s).excite(now, 1, 0.3);
    },
    /** Runs the pinch test faster (for the browser tests). */
    pinchTestSpeed: (speed: number) => {
      pinchTest.speed = speed;
    },
    /** Shows a message (for the layout tests). */
    toast: (text: string) => showToast(text),
    /** Changes how many hands the tracker looks for, as a second person would (for the browser tests). */
    setMaxHands: (n: number) => state.tracker?.setMaxHands(n),
  };
}
