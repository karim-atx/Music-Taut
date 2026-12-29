/**
 * Taut: make, pin and pluck strings with sound (single-finger pinches), the hand skeleton coloured by instrument, phone
 * portrait and landscape, and the main player when several people are on
 * camera. Plus the dev tools (landmark recorder and replayer, debug readout).
 *
 * Dev tools show in `npm run dev`, or on any build with `?dev` (or `?dev=1`)
 * in the URL. The D key shows or hides the debug readout on any build.
 */
import './styles/fonts.css';
import './styles/app.css';
import { CameraError, checkFrameRate, onEachVideoFrame, prefersLowFrameRate, screenIsPortrait, startCamera, type CameraSession } from './camera';
import { applyBlurSettings, measureLuma } from './camera/blur';
import { FAR_SIZE, FarSize } from './camera/farSize';
import { HandGlide, StringGlide, type Holder } from './render/glide';
import { AudioEngine } from './audio/engine';
import type { LoopInfo } from './audio/protocol';
import type { OtherString } from './audio/sympathy';
import { TICK, TWANG } from './audio/voicing';
import { pinchTips, type EngineOutput } from './gestures/engine';
import { TIP, pinchPoint } from './gestures/pinch';
import { PlayPipeline, type PlayAction } from './gestures/pipeline';
import { DWELL, DwellSelector, type DwellTarget } from './gestures/dwell';
import { GESTURES } from './gestures/config';
import { FINGERS, INSTRUMENTS, instrument, instrumentForSingleFinger, type Finger, type InstrumentId } from './model/instruments';
import { personAt } from './model/players';
import { midiToHz, noteWindow, stepPosition } from './model/pitch';
import { SongPlay, forInstrument, songLayout, songStrings, type Song } from './model/songs';
import type { StringEvent, TautString } from './model/strings';
import { DEFAULT_SCALE, noteName, type ScaleId } from './model/scales';
import { DEFAULT_STYLE, playingStyle, type StyleId } from './model/styles';
import { DistanceHint, sideShare } from './tracking/distanceHint';
import { FAR_HINT, FarHint } from './tracking/farHint';
import { checkSupport, checkTracking } from './tracking/support';
import { SlowHint } from './tracking/slowHint';
import { handSize } from './tracking/handBox';
import { CameraFpsHint } from './tracking/cameraFpsHint';
import { IdleWatch } from './tracking/idle';
import { TRACKING } from './tracking/config';
import { canvasToSpace, screenSegment as segmentOnScreen, spaceToCanvas, toSpace, type Pt, type ScreenInfo } from './tracking/space';
import type { PoseFrame } from './tracking/workerProtocol';
import { FrameStats, formatDebug } from './dev/debugOverlay';
import { LandmarkRecorder, downloadRecording } from './dev/recorder';
import { Replayer, loadRecordingFile } from './dev/replayer';
import { VideoRecording, outroCost, outroPicture } from './record';
import { VIDEO_THEME } from './record/compositor';
import { PinchTestRunner } from './dev/pinchTestUi';
import { PINCH_TEST, anglesTest, guidedPlay, pinchTest2, qualityCheck, type GuidedTest } from './dev/guidedTests';
import { decisionOf } from './dev/decisionLog';
import { LoopStats, formatLoop, type FrameLoop } from './dev/loopStats';
import { CalibrationRunner } from './ui/calibrationUi';
import { clearCalibration, loadCalibration, saveCalibration } from './ui/calibrationStore';
import { cameraChoice, fingerModeChoice, guideSeen, handLinesChoice, handToolsChoice, styleChoice } from './ui/choiceStore';
import './ui/theme';
import { SoundHint } from './ui/soundHint';
import { SoundSettings } from './ui/soundSettings';
import { StartCard } from './ui/startCard';
import { Coach } from './ui/coach';
import { Guide } from './ui/guide';
import { PlayTips } from './ui/playTips';
import { FadingControls } from './ui/controlsFade';
import { StylePicker } from './ui/stylePicker';
import { Extras } from './ui/extras';
import { Settings } from './ui/settings';
import { CameraPicker } from './ui/cameraPicker';
import { StringMenu } from './ui/stringMenu';
import { listenToStage } from './ui/stageInput';
import { TOUCH_PLAY, TouchPlay } from './gestures/touchPlay';
import { TouchGestures, type Rect, type TouchIntent, type TouchString } from './gestures/touch';
import { keepOffline, offline } from './offline/register';
import { ScreenWakeLock } from './ui/wakeLock';
import { baseThresholds } from './gestures/pinch';
import { SideOnHint } from './gestures/sideHint';
import {
  PULSE_MS, ringScale,
  StringMotions,
  VideoLayer,
  bandHeights,
  measureTag,
  noteLabelBox,
  placeTags,
  drawBands,
  drawEffects,
  drawHandOverlay,
  drawPickDots,
  drawPinchBars,
  drawPinchRings,
  drawStrings,
  feel,
  drawTag,
  mixToCss,
  onThemeChange,
  readTheme,
  textOn,
  type BarHand,
  type DrawableString,
  type NoteDial,
  type HandBox,
  type OverlayHand,
  type PickDot,
  type PinchPulse,
  type PinchRing,
} from './render';
import { viewTransform, visibleShare, type HandFrame, type SourceInfo, type ViewTransform } from './tracking';
import { FINGERTIPS, LM } from './tracking/types';
import type { Tracker } from './tracking/handLandmarker';
import { TIERS, TIER_CONFIG, TierController, initialTier, tierFromParams, type DeviceInfo, type Tier, type TierChange } from './tracking/tiers';
import { describeDevice, readDeviceInfo, watchPressure } from './tracking/deviceInfo';

const devMode = import.meta.env.DEV || new URLSearchParams(location.search).has('dev');
/** `?tier=` fixes the capability tier (testing). */
const fixedTier = tierFromParams(new URLSearchParams(location.search));
/**
 * `?detectfps=N` (dev): at most N hand detections a second, to test live whether a cap keeps
 * a phone cooler (detection is its main GPU load; no tier changes it). Off unless set.
 */
const detectCap = Math.max(0, Number(new URLSearchParams(location.search).get('detectfps')) || 0);
let lastDetectAt = -Infinity;
/** Nobody in front of the camera for a while: hands are looked for less often (tracking/idle.ts). */
const idle = new IdleWatch();
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

function $<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} missing from index.html`);
  return el as T;
}

const canvas = $<HTMLCanvasElement>('stage');
const ctx = canvas.getContext('2d', { alpha: false })!;
const video = $<HTMLVideoElement>('camera');
const startCard = new StartCard();
const touchHintEl = $<HTMLElement>('touch-hint');
const debugReadout = $<HTMLElement>('debug-readout');
const loopLine = document.createElement('span');
loopLine.className = 'loop-line';
const mainLine = document.createElement('span');
/** Live loop timings and long tasks (dev/loopStats.ts). */
const loopStats = new LoopStats();
loopStats.watchLongTasks();
const devPanel = $<HTMLElement>('dev-panel');
const devDetails = $<HTMLDetailsElement>('dev-details');
const recordButton = $<HTMLButtonElement>('record-button');
const loadButton = $<HTMLButtonElement>('load-button');
const loadInput = $<HTMLInputElement>('load-input');
const stopReplayButton = $<HTMLButtonElement>('stop-replay-button');
const devStatus = $<HTMLOutputElement>('dev-status');
const sideHintEl = $<HTMLElement>('side-hint');
const sideHint = new SideOnHint();
const distanceHintEl = $<HTMLElement>('distance-hint');
const slowHintEl = $<HTMLElement>('slow-hint');
const slowHint = new SlowHint();
const soundHintEl = $<HTMLElement>('sound-hint');
const soundHint = new SoundHint();
const farHintEl = $<HTMLElement>('far-hint');
const cameraFpsHintEl = $<HTMLElement>('camera-fps-hint');
const toastEl = $<HTMLElement>('toast');
const lookingEl = $<HTMLElement>('looking');
const hud = $<HTMLElement>('hud');
const switchButton = $<HTMLButtonElement>('switch-button');
const undoButton = $<HTMLButtonElement>('undo-button');
/** Scale, octaves and volume (ui/soundSettings.ts). */
const soundSettings = new SoundSettings({
  get board() {
    return engine.board;
  },
  act: (a, now) => doAction(a, now),
  volume: (v) => audio?.setVolume(v),
  space: (s) => {
    audio?.setSpace(s);
    motion.echo = s === 'echo';
  },
});
const settings = new Settings({
  sound: soundSettings,
  opened: () => {
    stylePicker.close();
    stringMenu.close();
    extras.close();
  },
  handLines: (on) => {
    choice.handLines = on;
    handLinesChoice.save(on);
  },
  handTools: (on) => {
    choice.handTools = on;
    handToolsChoice.save(on);
    doAction({ type: 'tools', on });
  },
  fingerMode: (on) => setFingerMode(on),
  calibrate: () => startCalibration(),
  resetCalibration: () => {
    clearCalibration();
    doAction({ type: 'calibration', calibration: null });
    syncPickerUi();
    showToast('Your pinch is forgotten');
  },
  guide: () => guide.start(),
  useCamera: () => {
    toStartCard();
    void startLive();
  },
});
// Recording starts: nothing in front of the Stop button (the pointer closes the panel; a keyboard does not).
$('video-button').addEventListener('click', () => settings.setOpen(false));
const clearButton = $<HTMLButtonElement>('clear-button');
const stringCount = $<HTMLOutputElement>('string-count');
const confirmEl = $<HTMLElement>('confirm');
const confirmSwitch = $<HTMLButtonElement>('confirm-switch');
const confirmCancel = $<HTMLButtonElement>('confirm-cancel');
const pinchTestButton = $<HTMLButtonElement>('pinch-test-button');
const pinchTest2Button = $<HTMLButtonElement>('pinch-test-2-button');
const guidedPlayButton = $<HTMLButtonElement>('guided-play-button');
const qualityButton = $<HTMLButtonElement>('quality-button');
const anglesButton = $<HTMLButtonElement>('angles-button');
const decisionLogToggle = $<HTMLInputElement>('decision-log-toggle');
/** Debug view (?dev=1): draw MediaPipe's raw output only. */
const rawOnlyToggle = $<HTMLInputElement>('raw-only-toggle');
const choiceSelect = $<HTMLSelectElement>('choice-select');
const intendedSelect = $<HTMLSelectElement>('intended-select');
const wrongInstrumentButton = $<HTMLButtonElement>('wrong-instrument-button');
const paletteEl = $<HTMLElement>('palette');
const paletteChips = [...paletteEl.querySelectorAll<HTMLButtonElement>('button[data-instrument]')];
/** Buttons that start a recording; enabled while live (and, for re-logging a replay, while replaying). */
const testButtons = [pinchTestButton, anglesButton, pinchTest2Button, guidedPlayButton, qualityButton];
const pinchBars = $<HTMLCanvasElement>('pinch-bars');
/** The first-visit guide, the tips when Taut cannot see well, and the card that shows them. */
const guide = new Guide(() => guideSeen.save(true));
const playTips = new PlayTips();
const coach = new Coach(() => guide.end());
if (!guideSeen.load()) guide.start();
/** Brightness of the camera picture, looked at every 2 s while hands are missing. */
let luma: { at: number; value: number } | null = null;

/** 'touch': played with fingers or the mouse, no camera. */
type Mode = 'idle' | 'starting' | 'live' | 'replay' | 'touch';

const state = {
  mode: 'idle' as Mode,
  hands: [] as HandFrame[],
  source: null as SourceInfo | null,
  camera: null as CameraSession | null,
  tracker: null as Tracker | null,
  /** Why hand tracking could not load, once it has failed (shown on the start card). */
  trackerError: null as string | null,
  replayer: null as Replayer | null,
  replayFrameIndex: -1,
  /** Capture time of the newest live result not drawn yet (for the capture → drawn latency), or null. */
  undrawnCapture: null as number | null,
  /** Hands on screen, including coasting ones. */
  shown: 0,
  coasting: 0,
  stopFrameLoop: null as (() => void) | null,
  /** The last play engine output (hands, colours, tags). */
  play: null as EngineOutput | null,
  poseMs: null as number | null,
  /** Timings for "time to first hand", ms from the Start tap. */
  timing: { pageToTrackerReady: null as number | null, startToLive: null as number | null, startToFirstResult: null as number | null, startToFirstHand: null as number | null },
  startedAt: 0,
  foundHand: false,
};

const stats = new FrameStats();
/**
 * Hand persistence and the play engine, as one pipeline (gestures/pipeline.ts):
 * live play, replays and the offline tests run the same code, so a decision
 * log replays to the same decisions.
 */
const pipeline = new PlayPipeline(() => ({ width: state.source?.width ?? 1280, height: state.source?.height ?? 720 }));
const persistence = pipeline.persistence;
const engine = pipeline.engine;
/**
 * Pipeline time = performance time − timeOrigin. A decision log starts play
 * fresh with its own time origin, so the times it saves are exactly the
 * times the pipeline saw (a replay then gets the same numbers).
 */
let timeOrigin = 0;
const pt = (now: number) => now - timeOrigin;
/** The screen, for which part of a string can be plucked (canvas pixels). */
const screenInfo = (): ScreenInfo => ({ width: canvas.width, height: canvas.height, margin: 10 * dprNow() });
const distanceHint = new DistanceHint();
let farHint = new FarHint();
/** Last time the pose tracker saw a second body (for going back to tracking 2 hands). */
let lastMultiBody = -Infinity;
const cameraFpsHint = new CameraFpsHint();
/** Capability tier (tiers.ts): set when live play starts, then adjusted from the worker's time per frame. */
let tiers = new TierController(fixedTier ?? 'high', TIER_CONFIG, fixedTier !== null);
let device: DeviceInfo | null = null;
let stopPressure: () => void = () => {};
/** Last screen frame drawn (for the low tier's 30 fps cap). */
let lastDrawAt = -Infinity;

/** Applies a capability tier's settings (pose, display filter; frame rate and glow are read where used). */
function applyTier(tier: Tier): void {
  const s = TIERS[tier];
  audio?.setLight(tier === 'low');
  TRACKING.poseSearchMs = s.poseSearchMs;
  TRACKING.poseCensusMs = s.poseCensusMs;
  if (!filterTouched) {
    TRACKING.oneEuro.image = { ...s.oneEuro };
    syncFilterSliders();
  }
}

function onTierChange(ch: TierChange): void {
  console.info(`Capability tier ${ch.from} → ${ch.to}: ${ch.why}.`);
  applyTier(ch.to);
  if (state.source) state.source.tier = ch.to;
}
let audio: AudioEngine | null = null;
/** How the strings move and what flies off them (render/stringMotion.ts). */
const handGlide = new HandGlide();
const stringGlide = new StringGlide();
/** The camera picture the glides are in: another one starts them over. */
let glidePicture = '';

/** The pinching hands' pinch points, as measured (where the strings' ends are) and as drawn. */
function holdersOf(measured: readonly ShownHand[], drawn: readonly ShownHand[]): Holder[] {
  const size = state.source ?? { width: 1280, height: 720 };
  return (state.play?.hands ?? []).flatMap((ph) => {
    const i = measured.findIndex((h) => h.id === ph.id);
    if (i < 0 || !ph.pinch.finger) return [];
    return [{ measured: toSpace(pinchPoint(measured[i]!.hand, ph.pinch.finger), size), drawn: toSpace(pinchPoint(drawn[i]!.hand, ph.pinch.finger), size) }];
  });
}

const motion = new StringMotions((id) => engine.board.strings.find((s) => s.id === id));
motion.echo = soundSettings.space === 'echo';

const wakeLock = new ScreenWakeLock();

/**
 * Coming back to the page (another app, the lock screen): the browser may have suspended the sound, paused the
 * camera picture and let go of the screen lock; take them back. Any tap tries again (iOS often allows it only inside
 * a tap: for a finger that is its end, pointerup or touchend, not pointerdown).
 */
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  audio?.resume();
  void wakeLock.onVisible();
  resumeCamera();
});
for (const type of ['pointerdown', 'pointerup', 'touchend', 'keydown'] as const) {
  window.addEventListener(type, () => {
    audio?.resume();
    void wakeLock.onVisible();
    soundHint.tapped(performance.now());
  }, { capture: true, passive: true });
}

/** The camera after a break: a paused picture plays again; a camera that ended meanwhile brings the start card back. */
function resumeCamera(): void {
  const cam = state.camera;
  if (!cam) return;
  if (cam.stream.getVideoTracks()[0]?.readyState === 'ended') cameraEnded(cam);
  else if (video.paused) video.play().catch((err: unknown) => console.warn('The camera picture could not start again.', err));
}

/** Starts sound. Must run inside a tap or click handler. */
function ensureAudio(): void {
  if (audio) return audio.resume();
  audio = new AudioEngine();
  audio.setVolume(soundSettings.volume);
  audio.setSpace(soundSettings.space);
  audio.onLoop = () => loopChanged(audio!.loop);
  // The loop's notes move their strings, while those are still there and tuned the same.
  audio.onLooped = (m) => {
    const s = engine.board.strings.find((x) => x.id === m.stringId && x.state === 'pinned' && x.note === m.midi);
    if (!s) return;
    videoRecording.played(instrument(s.instrument).name, null);
    motion.pluck(s, m, [], performance.now());
  };
}

// ---------- preload: model and warm-up while the start screen shows ----------

const pageStart = performance.now();
// No WebGL (or no wasm SIMD): MediaPipe cannot run, so the model is not loaded and the start card says why at once.
const trackingSupport = checkTracking();
/** Loads hand tracking; again on "Try again" after a failure (a network hiccup, a GPU that was busy). */
function loadTracker(): Promise<Tracker> {
  const p = (trackingSupport.ok ? import('./tracking/handLandmarker').then((m) => m.createTracker()) : Promise.reject(new Error(trackingSupport.message))).then((t) => {
    state.tracker = t;
    state.timing.pageToTrackerReady = performance.now() - pageStart;
    return t;
  });
  p.catch((err: unknown) => {
    // Shown at once, not only when Start is pressed, so nobody waits for hand tracking that will never come.
    state.trackerError = trackingSupport.ok
      ? `Hand tracking could not load (${err instanceof Error ? err.message : String(err)}).`
      : (trackingSupport.message ?? 'This browser cannot run hand tracking.');
    if (state.mode !== 'idle') return; // Start's own error handling reports it
    if (trackingSupport.ok) startCard.problem('tracker', state.trackerError);
    else startCard.problem('browser', state.trackerError, 'Start camera');
  });
  return p;
}
let trackerReady: Promise<Tracker> = loadTracker();
keepOffline(trackerReady);

// ---------- each detection result ----------

/** Feeds one detection result (live or replayed) through tracking and the play engine (`nowMs`: performance time). */
function onHands(hands: HandFrame[], nowMs: number, poses: PoseFrame[] | null = null): EngineOutput {
  state.hands = hands;
  const source = state.source ?? { width: 1280, height: 720, mirrored: true };
  const out = pipeline.frame({ t: pt(nowMs), hands, poses, size: { width: source.width, height: source.height }, mirrored: source.mirrored, screen: screenInfo() });
  const tracked = pipeline.tracked;
  const src = state.source ?? { width: 1280, height: 720 };
  distanceHintEl.hidden = !distanceHint.update(hands, nowMs, persistence.justLost, src.width / src.height);
  // "Come a bit closer" (never together with "Move your hand back a little").
  farHintEl.hidden = !farHint.update(hands, poses, nowMs, src.width / src.height) || !distanceHintEl.hidden;
  if (hands.length > 0 && !state.foundHand) {
    state.foundHand = true;
    if (state.mode === 'live') state.timing.startToFirstHand = performance.now() - state.startedAt;
    lookingEl.hidden = true;
  }
  state.play = out;
  // "Turn your palm a little towards the camera": after 2 near-miss pinches in a row side-on (at most every 3 min).
  const trackedIds = new Set(tracked.filter((h) => h.status === 'tracked').map((h) => h.id));
  const sideOn = sideHint.update(nowMs, out.hands.filter((h) => (h.main || engine.player.id === null) && trackedIds.has(h.id)));
  sideHintEl.hidden = !sideOn || !distanceHintEl.hidden || !farHintEl.hidden;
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
    if (engine.multiBody(pt(nowMs))) lastMultiBody = nowMs;
    tracker.setMaxHands(nowMs - lastMultiBody < TRACKING.soloAfterMs ? TRACKING.maxHands : TRACKING.soloHands);
  }
  handleOutput(out, nowMs);
  handleBows(out.bows, nowMs);
  return out;
}

/**
 * A player action (Clear all, switching player, calibration, the instrument
 * picker, fixing a string's instrument): through the pipeline, and into the
 * decision log when it is on.
 */
function doAction(a: PlayAction, now = performance.now()): void {
  const r = pipeline.act(a, pt(now));
  recorder.addAction(a, now);
  if (a.type === 'picker' || a.type === 'style' || a.type === 'tools') syncPickerUi();
  handleOutput({ strings: r.strings, plucks: [], player: r.player }, now);
  if (r.plucked && a.type === 'pluck') {
    touchPlucks++;
    sound(r.plucked, a);
  }
}

/** Strings plucked by touch or mouse so far (read by the browser tests). */
let touchPlucks = 0;
/** Volume 0 is remembered, so a returning player hears nothing: said once a visit. */
let saidSilent = false;

/** A plucked string sounds and swings. `pan`: left on screen is left in the mix (default: from where it was plucked). */
function sound(s: TautString, p: { strength: number; position: number; direction: 1 | -1; pan?: number }): void {
  const tune = song && !song.play.done && song.play.owns(s.id) ? song.play.song.name : null;
  if (song && !song.play.done && song.play.owns(s.id)) {
    // In a song only the lit string sounds, and never too softly to hear the tune.
    if (!song.play.hit(s.id, performance.now())) return;
    p = { ...p, strength: Math.max(0.35, p.strength) };
    if (song.play.done) songDone();
  }
  const pan = p.pan ?? panOf(s.a.x + (s.b.x - s.a.x) * p.position);
  const others = otherStrings(s);
  guide.played(performance.now());
  controls.played();
  videoRecording.played(instrument(s.instrument).name, tune);
  audio?.play({ instrument: s.instrument, freq: midiToHz(s.note), strength: p.strength, position: p.position, direction: p.direction, pan, stringId: s.id, style: s.style, midi: s.note, scale: s.scale, others });
  if (soundSettings.volume === 0 && !saidSilent) {
    saidSilent = true;
    showToast('Volume is off. Turn it up in Settings.');
  }
  // Moves as it sounds: from now, not from when the camera saw it.
  motion.pluck(s, p, others, performance.now());
}

/** Where a point sounds, −1 (left) … 1 (right), as for a pluck there (gestures/engine.ts). */
const panOf = (x: number) => Math.max(-1, Math.min(1, ((state.source?.mirrored ?? true) ? -x : x) / 0.9));

/** The other pinned strings, for the ones that ring along with a pluck (audio/sympathy.ts). */
function otherStrings(s: TautString): OtherString[] {
  return engine.board.strings
    .filter((o) => o.id !== s.id && o.state === 'pinned')
    .map((o) => ({ stringId: o.id, instrument: o.instrument, midi: o.note, pan: panOf((o.a.x + o.b.x) / 2) }));
}

function handleOutput(out: Pick<EngineOutput, 'strings' | 'plucks' | 'player'>, nowMs: number): void {
  handleStringEvents(out.strings, nowMs);
  for (const p of out.plucks) sound(p.string, p);
  for (const e of out.player) {
    if (e.type === 'confirm') showConfirm(e.reason);
    else if (e.type === 'reset') {
      audio?.stop(120);
      motion.rest(nowMs);
      showToast('New player — strings cleared');
    } else if (e.type === 'released') {
      // Nobody is left to stop a drone.
      audio?.stop(600);
      motion.rest(performance.now(), 600);
      showToast('Player left — the next person to pinch plays');
    }
  }
  // The question was settled without an answer (the app switched by itself, or the person left): close it.
  if (!confirmEl.hidden && !engine.player.confirming) hideConfirm();
  updateHud();
}

/** The strings a bow is on. */
const bowing = new Set<number>();

/** Bowed violin strings: the sound follows the bow, and the string keeps quivering. */
function handleBows(bows: EngineOutput['bows'], nowMs: number): void {
  for (const b of bows) {
    if (b.type === 'end' || !b.string) {
      audio?.bowEnd(b.stringId);
      bowing.delete(b.stringId);
      motion.bowEnd(b.stringId, nowMs);
      continue;
    }
    controls.played();
    if (!bowing.has(b.stringId)) videoRecording.played(instrument(b.string.instrument).name, null);
    bowing.add(b.stringId);
    audio?.bow({ stringId: b.stringId, instrument: b.string.instrument, freq: midiToHz(b.string.note), pan: b.pan, speed: b.strength });
    motion.bow(b.string, b.strength, nowMs);
  }
}

function handleStringEvents(events: readonly StringEvent[], nowMs: number): void {
  motion.events(events, performance.now());
  for (const e of events) {
    // Changed under a drone: the old sound ends; the next flick plays the new one.
    if (e.type === 'style' || e.type === 'instrument') audio?.stop(150, e.string.id);
    if (e.type === 'note') {
      // A soft tick at each new note, like frets.
      audio?.play({ instrument: e.string.instrument, freq: midiToHz(e.string.note), strength: TICK.strength, position: 0.5, direction: 1, pan: 0, kind: 'tick' });
      // Re-tuning a pinned string: what still rings is the old note.
      if (e.string.state === 'pinned') audio?.stop(80, e.string.id);
    } else if (e.type === 'edited') {
      if (e.what === 'retune') {
        audio?.play({ instrument: e.string.instrument, freq: midiToHz(e.string.note), strength: TWANG.strength, position: 0.5, direction: 1, pan: 0, stringId: e.string.id, kind: 'twang' });
      }
    } else if (e.type === 'undone') {
      // "Changed to …" is no longer true.
      if (toastEl.textContent?.startsWith('Changed to')) toastEl.hidden = true;
      // What was ringing was the string as it no longer is.
      for (const id of e.changed) audio?.stop(150, id);
    } else if (e.type === 'muted') {
      audio?.stop(150, e.string.id);
    } else if (e.type === 'pinned') {
      guide.pinned();
      // Snaps into place with a small twang (a song's strings all come at once: silently).
      if (!arranging) audio?.play({ instrument: e.string.instrument, freq: midiToHz(e.string.note), strength: TWANG.strength, position: 0.5, direction: 1, pan: 0, stringId: e.string.id, kind: 'twang' });
      // Guided play's stretch-and-pin tasks wait for this.
      pinchTest.stringPinned(e.string.id, e.string.note, nowMs);
    } else if (e.type === 'removed') {
      audio?.stop(150, e.id);
      if (e.reason === 'limit') showToast('Six strings is the limit — the oldest one faded away');
    } else if (e.type === 'created') {
      lastCreated = { id: e.string.id, instrument: e.string.instrument, fingers: [...e.string.fingers] };
      updateWrongButton();
      // Guided play waits for the string it asked for.
      pinchTest.stringMade(e.string.instrument, nowMs, e.string.id);
    } else if (e.type === 'instrument') {
      showToast(`Changed to ${instrument(e.string.instrument).name}`);
    } else if (e.type === 'style') {
      audio?.stop(150, e.string.id);
      showToast(`Changed to ${playingStyle(e.string.style).name}`);
    } else if (e.type === 'no-instrument') {
      showToast(`${cap(e.fingers[0])} + ${e.fingers[1]} makes no instrument — try matching fingers`);
    }
  }
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Hands start over; `keepStrings`: the pinned strings stay (the camera stopped, started or changed). */
function resetHands(keepStrings = false): void {
  // Nothing the strings were sounding (a drone) may go on by itself.
  audio?.stop(150);
  state.hands = [];
  state.play = null;
  touchGestures.reset();
  touchPlay.endDraw();
  stringMenu.close();
  dragged = null;
  dragHintEl.hidden = true;
  if (keepStrings) pipeline.resetHands(pt(performance.now()));
  else pipeline.reset();
  lastCreated = null;
  updateWrongButton();
  distanceHint.reset();
  distanceHintEl.hidden = true;
  farHint.reset();
  farHintEl.hidden = true;
  lastMultiBody = -Infinity;
  cameraFpsHint.reset();
  cameraFpsHintEl.hidden = true;
  playTips.reset();
  currentTip = null;
  motion.clear();
  hideConfirm();
  updateHud();
}

const recorder = new LandmarkRecorder();
/** The player's own videos (src/record); `recorder` above is the dev tools' landmark recorder. */
const videoRecording = new VideoRecording({
  playing: () => state.mode === 'live' || state.mode === 'touch',
  sound: async () => {
    ensureAudio();
    await audio!.ready;
    return audio!.recordingStream();
  },
  source: () => state.source,
  screen: () => ({ width: canvas.width, height: canvas.height }),
  weak: () => tiers.tier === 'low',
  quiet: () => audio?.stop(200),
  music: async (url) => {
    ensureAudio();
    const buffer = await audio!.load(url);
    return (offset) => audio!.playSound(buffer, offset);
  },
  message: (text) => showToast(text),
});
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
  return viewTransform(source, canvas.width, canvas.height);
}

/**
 * Upright phones: the room above and below the camera image, in CSS pixels, as --band-top and --band-bottom, and
 * the .upright-fit class while there is room, so the logo, messages, palette and confetti can sit there (app.css).
 */
let lastBands = '';
function setBandVars(view: ViewTransform): void {
  const dpr = dprNow();
  // No image yet (the start card): the background fills the screen, no bands.
  const b = state.source ? bandHeights(view, canvas.height) : { top: 0, bottom: 0 };
  const top = Math.round(b.top / dpr);
  const bottom = Math.round(b.bottom / dpr);
  const key = `${top},${bottom}`;
  if (key === lastBands) return;
  lastBands = key;
  const root = document.documentElement;
  root.style.setProperty('--band-top', `${top}px`);
  root.style.setProperty('--band-bottom', `${bottom}px`);
  // Too little room under the image for the round Record button above the controls: it joins their row (record.css).
  root.classList.toggle('short-band', bottom < 158);
  root.classList.toggle('upright-fit', top >= 24 || bottom >= 24);
}

/** A string's ends on screen, clipped to the screen edge after a rotation (tracking/space.ts). */
function screenSegment(s: { a: Pt; b: Pt }, view: ViewTransform): [Pt, Pt] | null {
  const source = state.source ?? { width: 1280, height: 720, mirrored: true };
  return segmentOnScreen(s, source, view, screenInfo());
}

// ---------- draw loop (once per display frame) ----------

function draw(now: number): void {
  // Low capability tier: at most 30 screen frames a second (the drawing competes with detection for the GPU).
  const cap = state.mode === 'live' && device?.mobile ? TIERS[tiers.tier].drawFps : 60;
  if (cap < 60 && now - lastDrawAt < 1000 / cap - 4) {
    requestAnimationFrame(draw);
    return;
  }
  lastDrawAt = now;
  resizeCanvas();
  loopStats.draw(now);
  if (state.mode === 'replay' && state.replayer) {
    const r = state.replayer.frameAt(now);
    if (r && r.index !== state.replayFrameIndex) {
      // Feed frames the screen skipped (a slow frame or a stall) in order, at
      // their recorded spacing, so a replay always gives the same gestures.
      const frames = state.replayer.recording.frames;
      const from = r.index > state.replayFrameIndex ? state.replayFrameIndex + 1 : r.index;
      const end = frames[r.index]?.t ?? 0;
      const logged = state.replayer.recording.decisionLog?.actions ?? [];
      for (let i = from; i <= r.index; i++) {
        const f = frames[i];
        const frameNow = now - (end - (f?.t ?? end));
        // A decision log starts from its own logged state: no calibration or picker except as logged.
        if (i === 0 && state.replayer.recording.decisionLog) {
          doAction({ type: 'calibration', calibration: null }, frameNow);
          doAction({ type: 'picker', instrument: null }, frameNow);
          doAction({ type: 'style', style: DEFAULT_STYLE }, frameNow);
          soundSettings.standard(frameNow);
          doAction({ type: 'tools', on: false }, frameNow);
          for (const a of logged) if (a.afterFrame < 0) doAction(a.action, frameNow);
        }
        // The camera image size changed here (a rotation or lower resolution) when it was recorded.
        if (f?.size && state.source) state.source = { ...state.source, ...f.size };
        const out = onHands(f?.hands ?? [], frameNow, f?.poses ?? null);
        recordFrame(f?.hands ?? [], frameNow, f?.detectionMs, f?.poses ?? null, out);
        // Player actions logged after this frame (picker, fixes, Clear all…), replayed in place.
        for (const a of logged) if (a.afterFrame === i) doAction(a.action, frameNow);
      }
      state.replayFrameIndex = r.index;
      stats.add(now, r.frame?.detectionMs);
    }
  }
  if (state.mode === 'touch') touchFrame(now);
  const view = currentView();
  const dpr = dprNow();
  const t0 = performance.now();
  if (state.undrawnCapture !== null) {
    loopStats.drewResult(now, t0 - state.undrawnCapture);
    state.undrawnCapture = null;
  }
  videoLayer.draw(ctx, state.mode === 'live' ? video : null, view, theme);
  if (state.source) drawBands(ctx, view, theme, dpr);
  setBandVars(view);
  // Nobody to look for once there are strings to play, or one being drawn by touch.
  if (state.mode === 'live') lookingEl.hidden = !guiding();
  placeHintsBetweenSides(now);
  if (state.mode === 'live') placeLookingBelowHints(now);

  // Strings.
  const measured = persistence.view(pt(now));
  // Drawn smoothly between the measurements (render/glide.ts); gestures and notes use the measurements.
  const pictureKey = `${state.mode} ${state.source?.width}x${state.source?.height}`;
  if (pictureKey !== glidePicture) {
    glidePicture = pictureKey;
    handGlide.reset();
    stringGlide.reset();
  }
  const shown = handGlide.frame(measured, pt(now), state.source ?? { width: 1280, height: 720 });
  const holders = holdersOf(measured, shown);
  const drawable: DrawableString[] = [];
  /** What each entry of `drawable` is, with its ends in camera space (the video places them itself). */
  const drawnStrings: Pick<TautString, 'instrument' | 'a' | 'b'>[] = [];
  const glow = state.mode !== 'live' || !device?.mobile || TIERS[tiers.tier].glow;
  const size = state.source ?? { width: 1280, height: 720, mirrored: true };
  motion.reducedMotion = reducedMotion.matches;
  motion.rich = glow;
  motion.mirrored = size.mirrored;
  motion.scale = (view.drawHeight / dpr) * (Math.min(size.width, size.height) / size.height);
  motion.frame(now, audio?.droning);
  stringGlide.keep(new Set(engine.board.strings.map((s) => s.id)));
  songFrame(now);
  const near = fingersNear(shown, view);
  for (const s of engine.board.strings) {
    const ends = stringGlide.frame(s, holders, pt(now), state.mode === 'touch' || dragged?.id === s.id);
    const seg = screenSegment(ends, view);
    if (!seg) continue;
    const fade = s.state === 'removing' ? Math.max(0, 1 - (pt(now) - (s.removedAt ?? pt(now))) / 450) : 1;
    // Share of the slipping end's re-grab time left (the countdown ring).
    const left = (since: number | null, until: number | null) =>
      since === null || until === null || s.state !== 'live' ? null : Math.max(0, Math.min(1, (until - pt(now)) / Math.max(1, until - since)));
    drawable.push({ a: seg[0], b: seg[1], colour: theme.instrument[s.instrument], style: s.style, alpha: fade * songAlpha(s.id) * (s.id === dragged?.id && dragged.off ? 0.35 : 1), selected: s.id === stringMenu.selected || engine.board.held(s.id), label: noteName(s.note, s.scale) + songTimes(s.id), vibration: motion.vibration(s.id), fx: motion.fx(s.id), live: s.state === 'live', slipA: left(s.aSlip, s.aPinAt), slipB: left(s.bSlip, s.bPinAt) , cue: song?.play.next === s.id, touching: s.state === 'pinned' ? feel(seg[0], seg[1], near) : [], dial: s.state === 'live' ? dialOf(s.instrument, s.scale, s.octave, s.note, Math.hypot(ends.b.x - ends.a.x, ends.b.y - ends.a.y) / s.palm) : null });
    drawnStrings.push({ instrument: s.instrument, ...ends });
  }
  const drawing = touchPlay.preview && screenSegment(touchPlay.preview, view);
  if (touchPlay.preview && drawing) {
    const { instrument, note } = touchPlay.preview;
    drawable.push({ a: drawing[0], b: drawing[1], colour: theme.instrument[instrument], style: engine.board.style, alpha: 1, label: noteName(note, engine.board.scale), vibration: null, live: true, dial: dialOf(instrument, engine.board.scale, engine.board.octave(instrument), note, Math.hypot(touchPlay.preview.b.x - touchPlay.preview.a.x, touchPlay.preview.b.y - touchPlay.preview.a.y) / TOUCH_PLAY.palm) });
    drawnStrings.push(touchPlay.preview);
  }
  drawStrings(ctx, drawable, theme, dpr, now, reducedMotion.matches, glow);
  drawEffects(ctx, motion.particles, (p) => spaceToCanvas(p, size, view), theme, dpr, now);
  drawStringTags(view, dpr);
  if (touchPlay.preview && drawing) {
    const { instrument: id } = touchPlay.preview;
    drawTag(ctx, withStyle(instrument(id).name, engine.board.style), (drawing[0].x + drawing[1].x) / 2, (drawing[0].y + drawing[1].y) / 2 + 28 * dpr, { fill: theme.instrument[id], text: textOn(id, theme), shadow: theme.memphisInk, size: 12 }, theme, dpr);
  }
  updateStringMenu(view, dpr);
  if (audio) extras.progress(audio.loopProgress);

  // Hands, coloured by instrument.
  state.shown = shown.length;
  state.coasting = shown.filter((h) => h.status === 'coasting').length;
  const playHands = new Map((state.play?.hands ?? []).map((h) => [h.id, h]));
  const othersVisible = engine.persons.filter((p) => p.handIds.length > 0).length > 1;
  const rawOnly = devMode && rawOnlyToggle.checked;
  const overlay: OverlayHand[] = shown.map((h) => {
    const ph = playHands.get(h.id);
    const mix = engine.colourAt(h.id, pt(now));
    return {
      hand: h.hand,
      opacity: h.opacity,
      colour: mixToCss(mix, theme),
      palmColour: mixToCss(mix, { ...theme, ink: theme.muted }),
      other: othersVisible && engine.player.id !== null && ph !== undefined && !ph.main,
      pinch: ph?.pinch.finger ? `${ph.pinch.finger.toUpperCase()} PINCH` : null,
      pinchTips: pinchTips(ph?.pinch.finger ?? null),
    };
  });
  // Raw only: what MediaPipe returned for the newest frame, as it came (no smoothing or coasting).
  const raw: OverlayHand[] = rawOnly
    ? state.hands.map((h) => ({ hand: h, opacity: 1, colour: theme.instrument.harp, palmColour: theme.instrument.harp, note: 'raw' }))
    : [];
  const boxes = rawOnly ? (drawHandOverlay(ctx, raw, view, theme, dpr), []) : drawHandOverlay(ctx, overlay, view, theme, dpr, choice.handLines);

  // Tags: instrument names near pinching hands, "Main player" when others are visible.
  // A string being pulled has one tag, above its middle: one at each hand said the same twice and hid a short string.
  const pulling = engine.board.live ? shown.flatMap((h, i) => (playHands.get(h.id)?.tag && !overlay[i]!.other && boxes[i] ? [{ tag: playHands.get(h.id)!.tag, box: boxes[i]! }] : [])) : [];
  const single = pulling.length === 2 && pulling[0]!.tag === pulling[1]!.tag;
  let tagged = false;
  shown.forEach((h, i) => {
    const ph = playHands.get(h.id);
    const box = boxes[i];
    if (!ph || !box || overlay[i]!.other) return;
    if (ph.tag && !(single && tagged)) {
      tagged = true;
      const [one, two] = pulling;
      const at = single ? { x: (one!.box.x0 + one!.box.x1 + two!.box.x0 + two!.box.x1) / 4, y: Math.min(one!.box.y0, two!.box.y0) + 14 * dpr } : ph.tagAt && ph.pinch.finger ? toCanvasPt(pinchPoint(h.hand, ph.pinch.finger), view) : { x: (box.x0 + box.x1) / 2, y: box.y0 };
      const key = ph.tagKey;
      const known = key !== 'default' && key !== 'grey';
      const fill = known ? theme.instrument[key] : theme.memphisPaper;
      // The preview, e.g. "Oud · Tremolo".
      const text = key !== 'default' && key !== 'grey' ? withStyle(ph.tag, engine.board.live?.style ?? engine.board.style) : ph.tag;
      drawTag(ctx, text, at.x, Math.max(16 * dpr, at.y - 30 * dpr), { fill, text: known ? textOn(key, theme) : theme.memphisInk, shadow: theme.memphisInk, size: 12 }, theme, dpr, h.opacity);
    }
    if (othersVisible && ph.main) {
      drawTag(ctx, 'Main player', (box.x0 + box.x1) / 2, box.y1 + 16 * dpr, { fill: '#FFC93C', text: theme.memphisInk, shadow: '#FF6B5B', size: 11 }, theme, dpr, h.opacity);
    }
  });

  if (!rawOnly) drawPinchFeedback(shown, playHands, overlay, boxes, view, dpr, now);
  if (state.mode === 'live' && guiding()) drawFramingGuide(view, dpr);
  // Pointing: a glowing pick dot on the index fingertip, ready to pluck.
  const dots: PickDot[] = [];
  shown.forEach((h, i) => {
    const ph = playHands.get(h.id);
    if (ph?.pinch.pointing && !overlay[i]!.other && !rawOnly) dots.push({ ...toCanvasPt(h.hand.landmarks[LM.INDEX_TIP]!, view), alpha: h.opacity });
  });
  feedback.pickDots = dots.length;
  if (dots.length) feedback.pickDotsSeen++;
  drawPickDots(ctx, dots, theme, dpr);
  const tip = pointAtControls(measured, playHands, view, dpr, now);
  updateCoach(now, drawable, boxes, dpr);
  controls.update(now, tip && { x: tip.x / dpr, y: tip.y / dpr }, settings.isOpen || stylePicker.isOpen || extras.isOpen || (audio !== null && ['ready', 'recording', 'layer-ready', 'layering'].includes(audio.loop.state)) || stringMenu.selected !== null || !confirmEl.hidden || guide.step !== null || videoRecording.busy);
  stats.addDraw(performance.now() - t0);
  if (devMode && devDetails.open) drawDevBars(shown, playHands);
  pinchTest.tick(now);
  calibration.tick(now, null);
  if (state.mode === 'live') {
    cameraFpsHintEl.hidden = !cameraFpsHint.update(now);
    soundHintEl.hidden = !soundHint.update(!audio || audio.ctx.state === 'running', now);
    slowHintEl.hidden = !slowHint.update(stats.fps, state.hands.length, now) || !cameraFpsHintEl.hidden;
  }
  if (state.mode === 'live' && state.camera) cameraPicker.setBusy(recorder.isRecording);
  updateDebug(now);
  videoRecording.frame(now, () => ({
    video: state.camera ? video : null,
    source: state.source ?? { width: 1280, height: 720, mirrored: true },
    strings: drawable.map((d, i) => ({ ...d, selected: false, colour: VIDEO_THEME.instrument[drawnStrings[i]!.instrument], ends: drawnStrings[i]! })),
    hands: videoRecording.wantsHands ? shown.map((h) => ({ hand: h.hand, opacity: h.opacity, colour: mixToCss(engine.colourAt(h.id, pt(now)), VIDEO_THEME) })) : [],
    reducedMotion: reducedMotion.matches,
    glow: TIERS[tiers.tier].glow,
    particles: motion.particles,
  }));
  requestAnimationFrame(draw);
}
requestAnimationFrame(draw);

// ---------- the first-visit guide and tips (ui/guide.ts, ui/playTips.ts, ui/coach.ts); controls that step back ----------

const mouseOnly = window.matchMedia('(hover: hover) and (pointer: fine)');

function updateCoach(now: number, drawn: readonly DrawableString[], hands: readonly HandBox[], dpr: number): void {
  const playing = state.mode === 'live' || state.mode === 'touch';
  guide.update(now, { pulling: engine.board.live !== null || touchPlay.preview !== null, strings: engine.board.pinnedCount });
  // First the hands must be found ("Looking for your hands…"); a guided test or the calibration has its own card.
  const step = playing && !pinchTest.isRunning && !calibration.isRunning && !(state.mode === 'live' && guiding()) ? guide.step : null;
  const tip = state.mode === 'live' ? currentTip : null;
  const way = state.mode !== 'touch' ? 'hands' : mouseOnly.matches ? 'mouse' : 'touch';
  if (song) return coach.show(null);
  coach.show(tip ? { tip, skip: step !== null } : step ? { step, way, style: playingStyle(engine.board.style).name } : null);
  const css = (p: Pt) => ({ x: p.x / dpr, y: p.y / dpr });
  coach.behind(
    now,
    () => drawn.map((d) => [css(d.a), css(d.b)] as const),
    () => hands.map((h) => ({ x0: h.x0 / dpr, y0: h.y0 / dpr, x1: h.x1 / dpr, y1: h.y1 / dpr })),
  );
}

let currentTip: ReturnType<PlayTips['update']> = null;
/** Every hand result while playing with the camera. */
function updateTips(hands: readonly HandFrame[], now: number): void {
  if (hands.length >= 2) luma = null;
  else if (!luma || now - luma.at >= 2000) luma = { at: now, value: measureLuma(video) };
  const hinting = [distanceHintEl, farHintEl, sideHintEl, cameraFpsHintEl, slowHintEl, soundHintEl].some((e) => !e.hidden);
  const quiet = song !== null || hinting || settings.isOpen || !confirmEl.hidden || pinchTest.isRunning || calibration.isRunning || videoRecording.busy;
  currentTip = playTips.update(now, { luma: luma?.value ?? null, hands, strings: engine.board.strings.length, quiet });
}

const controls = new FadingControls([hud, paletteEl, $('style-picker'), $('extras'), $('video-button')], () => state.mode === 'touch');

// ---------- pinch feedback: a ring that fills as a pinch builds, a pulse when it triggers ----------

const ringFill = new Map<number, number>();
/** Counts of drawn rings and pulses (read by the browser tests). */
const feedback = { rings: 0, pulses: 0, ringsSeen: 0, pulsesSeen: 0, pickDots: 0, pickDotsSeen: 0 };
const lastSerial = new Map<number, number>();
const pulses = new Map<number, PinchPulse & { t0: number }>();

type ShownHand = ReturnType<typeof persistence.view>[number];

type PlayHand = EngineOutput['hands'][number];
/** The colour a pinch previews: the picker's instrument in picker mode (QA-2 F6), else the finger's own instrument. */
const fingerColour = (f: Finger) => theme.instrument[engine.board.picker ?? instrumentForSingleFinger(f)];

function drawPinchFeedback(shown: readonly ShownHand[], playHands: Map<number, PlayHand>, overlay: readonly OverlayHand[], boxes: ReturnType<typeof drawHandOverlay>, view: ViewTransform, dpr: number, now: number): void {
  const rings: PinchRing[] = [];
  const seen = new Set<number>();
  shown.forEach((h, i) => {
    const ph = playHands.get(h.id);
    if (!ph || overlay[i]!.other) return;
    seen.add(h.id);
    const p = ph.pinch;
    const box = boxes[i];
    const scale = box ? ringScale(Math.max(box.x1 - box.x0, box.y1 - box.y0) / dpr) : 1;
    // A new pinch: one short pulse at the pinch point.
    const before = lastSerial.get(h.id);
    lastSerial.set(h.id, p.serial);
    if (before !== undefined && p.serial > before && p.finger) {
      const at = toCanvasPt(pinchPoint(h.hand, p.finger), view);
      pulses.set(h.id, { ...at, scale, colour: fingerColour(p.finger), age: 0, t0: now });
    }
    // Held: a full ring at the pinch point; letting go: dashed, emptying over the release time (QA-2 F7).
    if (p.finger) {
      ringFill.set(h.id, 0);
      const slipping = p.releasing !== null || p.slipping;
      rings.push({
        ...toCanvasPt(pinchPoint(h.hand, p.finger), view),
        scale,
        fill: slipping ? 1 - (p.releasing ?? 0) : 1,
        colour: fingerColour(p.finger),
        alpha: h.opacity * (h.status === 'tracked' ? 1 : 0.6),
        state: slipping ? 'slipping' : 'holding',
      });
      return;
    }
    // Building up: the best finger's score from `ringFrom` up to its `on` threshold, or (picker mode, index) how
    // close the fingertips are (PinchState.closeness), whichever is further along.
    let target = 0;
    let finger: Finger | null = null;
    if (h.status === 'tracked') {
      finger = p.pending?.finger ?? p.best;
      if (finger) {
        const on = p.thresholds[finger].on;
        target = p.pending ? 1 : Math.max(0, Math.min(1, (p.scores[finger] - GESTURES.pinch.ringFrom) / (on - GESTURES.pinch.ringFrom)));
      }
      if (engine.board.picker && p.closeness > target) {
        finger = 'index';
        target = p.closeness;
      }
    }
    const shownFill = (ringFill.get(h.id) ?? 0) * 0.6 + target * 0.4;
    ringFill.set(h.id, shownFill);
    if (finger && shownFill > 0.04) {
      // The fingertip the app thinks is pinching gets a dot in the same colour, so a misread finger shows before the string is made.
      rings.push({
        ...toCanvasPt(pinchPoint(h.hand, finger), view),
        scale,
        fill: shownFill,
        colour: fingerColour(finger),
        alpha: h.opacity * Math.min(1, shownFill * 3),
        tip: toCanvasPt(h.hand.landmarks[TIP[finger]]!, view),
      });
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
  drawPinchRings(ctx, rings, live, theme, dpr, reducedMotion.matches, now);
  drawWaitingHint(shown, playHands, overlay, view, dpr, now);
}

/**
 * Framing guide (Round 3, QA-1 F5), until the first hand is found: two dashed outlines where the hands work best,
 * each about a third of the visible image's short side tall (tracking is steadiest with hands at 25–45% of it), on
 * the image (upright phones: not in the room above and below it). "Looking for your hands…" keeps clear of them.
 */
function guideRects(view: ViewTransform): { x: number; y: number; w: number; h: number }[] {
  const x0 = Math.max(0, view.offsetX);
  const y0 = Math.max(0, view.offsetY);
  const vw = Math.min(canvas.width, view.offsetX + view.drawWidth) - x0;
  const vh = Math.min(canvas.height, view.offsetY + view.drawHeight) - y0;
  const h = Math.min(vw, vh) / 3;
  const w = h * 0.75;
  const cy = y0 + vh * 0.52;
  // Upright phones: a little to the right, clear of the palette on the left.
  const at = canvas.height > canvas.width && canvas.clientWidth <= 640 ? [0.36, 0.78] : [0.3, 0.7];
  return at.map((f) => ({ x: x0 + vw * f - w / 2, y: cy - h / 2, w, h }));
}

/** "Looking for your hands…" and the outlines: until the first hand, or the first string made by touch. */
const guiding = () => !state.foundHand && !touchPlay.preview && !engine.board.strings.some((x) => x.state !== 'removing');

function drawFramingGuide(view: ViewTransform, dpr: number): void {
  ctx.save();
  ctx.strokeStyle = theme.ink;
  ctx.globalAlpha = 0.55;
  ctx.lineWidth = 2 * dpr;
  ctx.setLineDash([8 * dpr, 6 * dpr]);
  for (const r of guideRects(view)) {
    ctx.beginPath();
    // roundRect: Safari 16, Firefox 112 and later; a plain rectangle before.
    if (typeof ctx.roundRect === 'function') ctx.roundRect(r.x, r.y, r.w, r.h, 18 * dpr);
    else ctx.rect(r.x, r.y, r.w, r.h);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * One hand pinching, no string yet: a small hint under its pinch point, "now pinch with your other hand", for as
 * long as the arm window lasts (QA-2 F7: nothing showed that the first pinch was waiting for the second).
 */
function drawWaitingHint(shown: readonly ShownHand[], playHands: Map<number, PlayHand>, overlay: readonly OverlayHand[], view: ViewTransform, dpr: number, now: number): void {
  if (engine.board.live) return;
  const pinching = shown.filter((h, i) => !overlay[i]!.other && playHands.get(h.id)?.main && playHands.get(h.id)?.pinch.finger);
  if (pinching.length !== 1) return;
  const h = pinching[0]!;
  const p = playHands.get(h.id)!.pinch;
  if (p.since === null || pt(now) - p.since > GESTURES.string.armWindowMs) return;
  const at = toCanvasPt(pinchPoint(h.hand, p.finger!), view);
  drawTag(ctx, 'Now pinch with your other hand', at.x, at.y + 34 * dpr, { fill: theme.memphisPaper, text: theme.memphisInk, shadow: theme.memphisInk, size: 11 }, theme, dpr, h.opacity * 0.9);
}

// ---------- decision log, string tags, instrument picker ----------

/** The last string made (for "Wrong instrument?"). */
let lastCreated: { id: number; instrument: InstrumentId; fingers: [Finger, Finger] } | null = null;

/** Adds a frame to the recording (if one is running), with its decisions while the decision log is on. */
function recordFrame(hands: readonly HandFrame[], now: number, detectionMs: number | undefined, poses: readonly PoseFrame[] | null, out: EngineOutput, loop?: FrameLoop): void {
  if (!recorder.isRecording) return;
  const source = state.source ?? { width: 1280, height: 720 };
  const extra: Parameters<typeof recorder.add>[4] = { size: { width: source.width, height: source.height }, screen: screenInfo() };
  if (loop) extra.loop = loop;
  if (recorder.logsDecisions) extra.decision = decisionOf(pipeline, out);
  recorder.add(hands, now, detectionMs, poses, extra);
}

/** Settings saved at the start of a decision log (for reading it later). */
function logSettings(): Record<string, unknown> {
  return {
    gestures: JSON.parse(JSON.stringify(GESTURES)) as unknown,
    tracking: JSON.parse(JSON.stringify(TRACKING)) as unknown,
    mode: state.mode,
    picker: engine.board.picker,
    userAgent: navigator.userAgent,
    screen: screenInfo(),
    dpr: dprNow(),
  };
}

/**
 * Starts a recording. With the decision log, play starts fresh at `now`
 * (strings cleared, hands forgotten) with a new time origin, and the
 * calibration and instrument picker in use are logged as the first actions,
 * so a replay starts from exactly the same state.
 */
function startRecording(now: number, decisions: boolean, test: GuidedTest | null): void {
  if (!state.source) return;
  // The tests ask for notes of the standard scale.
  if (test) soundSettings.standard(now);
  if (decisions) {
    audio?.stop(150);
    resetHands();
    timeOrigin = now;
  }
  const settings = decisions ? { settings: logSettings() } : undefined;
  if (test) pinchTest.start(state.source, now, test, settings);
  else recorder.start(state.source, now, new Date(), settings);
  if (decisions) {
    const cal = loadCalibration();
    if (cal) doAction({ type: 'calibration', calibration: cal }, now);
    if (engine.board.picker) doAction({ type: 'picker', instrument: engine.board.picker }, now);
    doAction({ type: 'style', style: engine.board.style }, now);
    if (engine.board.scale !== DEFAULT_SCALE) doAction({ type: 'scale', scale: engine.board.scale }, now);
    for (const { id } of INSTRUMENTS) if (engine.board.octave(id)) doAction({ type: 'octave', instrument: id, octave: engine.board.octave(id) }, now);
    doAction({ type: 'tools', on: engine.tools.enabled }, now);
  }
  updateWrongButton();
}

function updateWrongButton(): void {
  wrongInstrumentButton.disabled = !(recorder.isRecording && recorder.logsDecisions && lastCreated);
}

wrongInstrumentButton.addEventListener('click', () => {
  if (!lastCreated || !recorder.logsDecisions) return;
  const intended = intendedSelect.value as InstrumentId;
  recorder.addWrongInstrument({ stringId: lastCreated.id, made: lastCreated.instrument, intended, fingers: lastCreated.fingers }, performance.now());
  devStatus.textContent = `Logged: string ${lastCreated.id} was ${instrument(lastCreated.instrument).name} (${lastCreated.fingers.join(' + ')}), you meant ${instrument(intended).name}.`;
});

/** Each pinned string's instrument tag, in canvas pixels (tap it for the string's menu; point at it to change the instrument). */
let stringTagBoxes: { id: number; box: { x0: number; y0: number; x1: number; y1: number } }[] = [];
/** The string tag a fingertip is pointing at, and how far towards changing it (0..1). */
let tagDwell: { id: number; progress: number } | null = null;

/** A string's name on its tag and preview: "Oud", or with a style other than Single, "Oud · Tremolo". */
const withStyle = (name: string, style: StyleId) => (style === DEFAULT_STYLE ? name : `${name} · ${playingStyle(style).name}`);

function drawStringTags(view: ViewTransform, dpr: number): void {
  stringTagBoxes = [];
  const onScreen = engine.board.strings.map((s) => ({ s, seg: screenSegment(s, view) }));
  // On the image, not in the room above and below it (upright phones), where no fingertip can point at it.
  const y0 = Math.max(0, view.offsetY);
  const y1 = Math.min(canvas.height, view.offsetY + view.drawHeight);
  // Every string's note name, so no tag covers one (tagLayout.ts).
  const notes = onScreen.filter((x) => x.seg).map((x) => noteLabelBox(x.seg![0], x.seg![1], noteName(x.s.note, x.s.scale), dpr));
  // A song's strings are all one instrument: their names would only be in the way.
  const pinned = onScreen.filter((x): x is { s: TautString; seg: [Pt, Pt] } => x.s.state === 'pinned' && x.seg !== null && !song?.play.owns(x.s.id));
  // Where a tag is not drawn there is nothing to tap or point at either.
  const tags = pinned.map(({ s, seg }) => ({ a: seg[0], b: seg[1], ...measureTag(ctx, withStyle(instrument(s.instrument).name, s.style), { size: 11 }, dpr) }));
  const m = 6 * dpr;
  const at = placeTags(tags, notes, { x0: m, y0: y0 + m, x1: canvas.width - m, y1: y1 - m }, dpr);
  pinned.forEach(({ s }, i) => {
    const spot = at[i];
    if (!spot) return;
    const dwell = tagDwell?.id === s.id ? tagDwell.progress : 0;
    const box = drawTag(ctx, withStyle(instrument(s.instrument).name, s.style), spot.x, spot.y, { fill: theme.instrument[s.instrument], text: textOn(s.instrument, theme), shadow: dwell > 0 ? theme.memphisInk : theme.memphisPaper, size: 11 }, theme, dpr);
    stringTagBoxes.push({ id: s.id, box });
  });
}

/** The next instrument in the legend order (pointing at a string's tag cycles through them). */
const nextInstrument = (id: InstrumentId): InstrumentId => INSTRUMENTS[(INSTRUMENTS.findIndex((i) => i.id === id) + 1) % INSTRUMENTS.length]!.id;

function cycleString(id: number, now = performance.now()): void {
  const s = engine.board.strings.find((x) => x.id === id);
  if (s) doAction({ type: 'set-instrument', stringId: id, instrument: nextInstrument(s.instrument) }, now);
}

const paletteDwell = new DwellSelector<InstrumentId>({ dwellMs: DWELL.pickMs, repeatMs: 0 });
const tagDweller = new DwellSelector<number>({ dwellMs: DWELL.fixMs, repeatMs: DWELL.fixRepeatMs });

/**
 * Pointing at controls: the main player's pointing fingertip (a hand that
 * points, tracked) selects a palette chip after 0.4 s, and changes a string's
 * instrument after 0.5 s on its tag (then every 0.8 s while it stays). Returns the fingertip (canvas pixels).
 */
function pointAtControls(shown: readonly ShownHand[], playHands: Map<number, PlayHand>, view: ViewTransform, dpr: number, now: number): Pt | null {
  if (state.mode !== 'live' && state.mode !== 'replay') return null;
  let tip: Pt | null = null;
  for (const h of shown) {
    const ph = playHands.get(h.id);
    if (!ph || h.status !== 'tracked' || !ph.pinch.pointing || !(ph.main || engine.player.id === null)) continue;
    tip = toCanvasPt(h.hand.landmarks[LM.INDEX_TIP]!, view);
    break;
  }
  // Nothing is measured while nobody points: reading boxes makes the browser lay the page out again.
  const c = tip ? canvas.getBoundingClientRect() : { left: 0, top: 0 };
  const boxOf = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    const pad = 3;
    return { x0: (r.left - c.left - pad) * dpr, y0: (r.top - c.top - pad) * dpr, x1: (r.right - c.left + pad) * dpr, y1: (r.bottom - c.top + pad) * dpr };
  };
  stylePicker.point(now, tip, boxOf);
  // The style list lies over the other two buttons.
  extras.point(now, stylePicker.isOpen ? null : tip, boxOf);
  // Palette chips: their screen boxes, in canvas pixels.
  if (!paletteEl.hidden) {
    const targets: DwellTarget<InstrumentId>[] = (tip ? paletteChips : []).map((b) => {
      const r = b.getBoundingClientRect();
      const pad = 6;
      return { key: b.dataset.instrument as InstrumentId, x0: (r.left - c.left - pad) * dpr, y0: (r.top - c.top - pad) * dpr, x1: (r.right - c.left + pad) * dpr, y1: (r.bottom - c.top + pad) * dpr };
    });
    const st = paletteDwell.update(now, tip, targets);
    for (const b of paletteChips) {
      const v = b.dataset.instrument === st.hover ? st.progress.toFixed(2) : '0';
      if (b.style.getPropertyValue('--dwell') !== v) b.style.setProperty('--dwell', v);
    }
    if (st.selected) choosePicked(st.selected, now);
  }
  const pad = 10 * dpr;
  const tagTargets: DwellTarget<number>[] = stringTagBoxes.map((t) => ({ key: t.id, x0: t.box.x0 - pad, y0: t.box.y0 - pad, x1: t.box.x1 + pad, y1: t.box.y1 + pad }));
  const st = tagDweller.update(now, tip, tagTargets);
  tagDwell = st.hover !== null ? { id: st.hover, progress: st.progress } : null;
  if (st.selected !== null) cycleString(st.selected, now);
  return tip;
}

/**
 * How the player chooses the instrument (PLAN.md, Instrument picker): the
 * picker by default (its chosen instrument for every string, made with an
 * index-finger pinch on both hands), or finger pairs under "Choose the
 * instrument by finger", remembered on this device. A replay plays in its
 * own logged mode; live play goes back to this choice.
 */
const choice = { fingers: fingerModeChoice.load(), picked: 'guitar' as InstrumentId, style: styleChoice.load(), handTools: handToolsChoice.load(), handLines: handLinesChoice.load() };

/** The playing style for new strings: chosen on screen, remembered (ui/stylePicker.ts). */
const stylePicker = new StylePicker($('style-picker'), (style, now) => {
  ensureAudio();
  choice.style = style;
  styleChoice.save(style);
  doAction({ type: 'style', style }, now);
}, () => {
  settings.setOpen(false);
  stringMenu.close();
  extras.close();
});

// ---------- songs and the loop (ui/extras.ts, model/songs.ts, audio/looper.ts) ----------

/** The song being played, until its card is closed. */
let song: { play: SongPlay; doneAt: number | null } | null = null;
/** A song's strings are being set up. */
let arranging = false;

const extras = new Extras($('extras'), {
  song: (s, now) => startSong(s, now),
  endSong: () => endSong(),
  loop: (what, now) => {
    ensureAudio();
    controls.played(now);
    audio?.loopDo(what);
  },
  opened: () => {
    settings.setOpen(false);
    stringMenu.close();
    stylePicker.close();
  },
});

/** What to do next is said when the player can do it. */
function loopChanged(l: LoopInfo): void {
  extras.showLoop(l);
  if (l.state === 'ready') showToast('Play something. When you stop, it repeats');
  else if (l.state === 'layer-ready') showToast('Play along. It is added for one round');
}

/** The free part of the picture for a song's strings, CSS pixels: clear of the palette, the card and the buttons. */
function songArea(): Rect {
  const a = playArea();
  const box = (e: HTMLElement) => (e.hidden ? null : e.getBoundingClientRect());
  const pal = box(paletteEl);
  const style = box(stylePicker.element);
  const video = box($('video-button'));
  const hudBox = box(hud);
  const x0 = Math.max(a.x0, pal && pal.right < innerWidth / 2 ? pal.right : 0) + 18;
  let x1 = a.x1 - 24;
  if (pal && pal.left > innerWidth / 2) x1 = Math.min(x1, pal.left - 30);
  if (hudBox && hudBox.height > 100 && hudBox.left > innerWidth / 2) x1 = Math.min(x1, hudBox.left - 24);
  const y0 = Math.max(a.y0 + 24, a.y0 < 40 ? 84 : 0);
  let y1 = a.y1 - 34;
  for (const b of [video, style]) if (b && b.width && b.left < x1 && b.right > x0 && b.top > innerHeight / 2) y1 = Math.min(y1, b.top - 14);
  return { x0, y0, x1, y1 };
}

function startSong(s: Song, now: number): void {
  ensureAudio();
  if (guide.step !== null) guide.end();
  stringMenu.close();
  const dpr = dprNow();
  const size = state.source ?? { width: 1280, height: 720 };
  const view = currentView();
  const id = engine.board.picker ?? choice.picked;
  const up = forInstrument(s, id);
  const notes = songStrings(s);
  song = null;
  syncPickerUi();
  const strings = songLayout(notes.length, songArea()).map(([a, b], i) => {
    const at = (p: Pt) => canvasToSpace({ x: p.x * dpr, y: p.y * dpr }, size, view);
    return { a: at(a), b: at(b), note: notes[i]! + up };
  });
  audio?.stopStrings();
  arranging = true;
  doAction({ type: 'arrange', strings, palm: TOUCH_PLAY.palm, instrument: id, scale: s.scale }, now);
  arranging = false;
  const made = engine.board.strings.filter((x) => x.state === 'pinned');
  song = { play: new SongPlay(s, new Map(made.map((x) => [x.note - up, x.id]))), doneAt: null };
  syncPickerUi();
  songFrame(now);
}

/** The last note was played: the strings answer together. */
function songDone(): void {
  const mine = song!;
  mine.doneAt = performance.now();
  const last = engine.board.strings.filter((s) => mine.play.owns(s.id) && s.state === 'pinned');
  const home = mine.play.home;
  last
    .filter((s) => [0, 3, 3.5, 4, 7].includes((((s.note - home) % 12) + 12) % 12))
    .forEach((s, i) =>
      window.setTimeout(() => {
        if (song === mine && engine.board.strings.includes(s) && s.state === 'pinned') sound(s, { strength: 0.6, position: 0.4, direction: 1 });
      }, 650 + i * 110),
    );
}

/** The card goes; the strings stay, to play freely. */
function endSong(): void {
  if (!song) return;
  song = null;
  extras.showSong(null);
  syncPickerUi();
}

/** Each drawn frame: a song without all its strings (cleared, deleted, another player) is over; a finished one after 12 s. */
function songFrame(now: number): void {
  if (!song) return;
  const { play, doneAt } = song;
  const there = engine.board.strings.filter((s) => s.state === 'pinned' && play.owns(s.id)).length;
  if (hud.hidden || there < songStrings(play.song).length || (doneAt !== null && now - doneAt > 12_000)) return endSong();
  extras.showSong({ song: play.song, at: play.at, done: play.done });
}

/** In a song: the string to play now is bright, the one after it half, the others faint. */
function songAlpha(id: number): number {
  if (!song || song.play.done || !song.play.owns(id) || id === song.play.next) return 1;
  return id === song.play.after ? 0.6 : 0.3;
}

/** " ×3" on the lit string when it comes three times in a row. */
function songTimes(id: number): string {
  return song && song.play.next === id && song.play.times > 1 ? ` ×${song.play.times}` : '';
}

/** The notes around the one a string has while it is stretched (render/noteDial.ts). */
function dialOf(id: InstrumentId, scale: ScaleId, octave: number, note: number, lengthPalms: number): NoteDial {
  const notes = noteWindow(id, scale, octave).reverse();
  return { names: notes.map((n) => noteName(n, scale)), at: stepPosition(lengthPalms, notes.length), current: notes.indexOf(note) };
}

/** The player's fingertips that could flick a string now, canvas pixels (render/feel.ts). */
function fingersNear(shown: readonly ShownHand[], view: ViewTransform): { tips: Pt[]; palm: number }[] {
  const mine = new Map((state.play?.hands ?? []).map((h) => [h.id, h]));
  return shown.flatMap((h) => {
    const ph = mine.get(h.id);
    if (!ph?.main || ph.pinch.finger || h.status !== 'tracked') return [];
    const at = (i: number) => toCanvasPt(h.hand.landmarks[i]!, view);
    const [wrist, knuckle] = [at(LM.WRIST), at(LM.MIDDLE_MCP)];
    return [{ tips: FINGERTIPS.map(at), palm: Math.hypot(knuckle.x - wrist.x, knuckle.y - wrist.y) }];
  });
}

/** Shows the palette and its chosen chip as the board has them (also after a replayed picker action). */
function syncPickerUi(): void {
  // The controls come or go: messages find their place among them at once.
  lastSidesPlaced = -Infinity;
  const picked = engine.board.picker;
  paletteEl.hidden = picked === null || hud.hidden || song !== null;
  settings.show({ handLines: choice.handLines, handTools: engine.tools.enabled, fingerMode: picked === null, calibrated: loadCalibration() !== null, live: state.mode === 'live', touch: state.mode === 'touch' });
  if (state.mode !== 'touch') touchHintEl.hidden = true;
  stylePicker.show(engine.board.style);
  stylePicker.setHidden(!!hud.hidden || song !== null);
  extras.setHidden(!!hud.hidden || song !== null);
  choiceSelect.value = picked ? 'picker' : 'fingers';
  if (picked) for (const b of paletteChips) b.setAttribute('aria-pressed', String(b.dataset.instrument === picked));
}

/** Puts the player's own choice on the board (at start, entering live play, and before a replay). */
function applyChoice(now = performance.now()): void {
  if (engine.board.style !== choice.style) doAction({ type: 'style', style: choice.style }, now);
  soundSettings.apply(now);
  if (engine.tools.enabled !== choice.handTools) doAction({ type: 'tools', on: choice.handTools }, now);
  // By touch there are no fingers to read: always the palette.
  const want = choice.fingers && state.mode !== 'touch' ? null : choice.picked;
  if (engine.board.picker !== want) doAction({ type: 'picker', instrument: want }, now);
  else syncPickerUi();
}

/** "Choose the instrument by finger": on (finger pairs) or off (the instrument picker). Remembered. */
function setFingerMode(on: boolean): void {
  choice.fingers = on;
  fingerModeChoice.save(on);
  applyChoice();
}

function choosePicked(id: InstrumentId, now = performance.now()): void {
  choice.picked = id;
  if (engine.board.picker !== id) doAction({ type: 'picker', instrument: id }, now);
}

choiceSelect.addEventListener('change', () => setFingerMode(choiceSelect.value === 'fingers'));
for (const b of paletteChips) {
  b.addEventListener('click', () => {
    ensureAudio();
    choosePicked(b.dataset.instrument as InstrumentId);
  });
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
      cutOff: p.cutOff,
      colours: Object.fromEntries(FINGERS.map((f) => [f, fingerColour(f)])) as Record<Finger, string>,
    });
  });
  drawPinchBars(pinchBars, hands.slice(0, 4), dprNow());
}

function toCanvasPt(p: { x: number; y: number }, view: ViewTransform): Pt {
  const nx = view.mirrored ? 1 - p.x : p.x;
  return { x: view.offsetX + nx * view.drawWidth, y: view.offsetY + p.y * view.drawHeight };
}

let lastSidesPlaced = 0;
let lastSides = '';
/**
 * Phones: the messages stay between the palette (left edge) and the controls (a column at the right edge, sideways),
 * so a long one (the slow-tracking message) wraps instead of running under them. Sets --side-left and --side-right
 * in CSS px, 4 times a second (app.css, .hints on small screens).
 */
function placeHintsBetweenSides(now: number): void {
  if (now - lastSidesPlaced < 250) return;
  if (song) extras.place();
  lastSidesPlaced = now;
  const vw = window.innerWidth;
  // (offsetParent is always null for these fixed elements: a box with a size means shown.)
  const shownBox = (e: HTMLElement) => {
    const r = e.getBoundingClientRect();
    return !e.hidden && r.width > 0 ? r : null;
  };
  const pal = shownBox(paletteEl);
  const ctl = shownBox(hud);
  const palette = pal && pal.right < vw / 2 ? Math.ceil(pal.right) : 0;
  // Phones sideways: the messages have the strip at the top, right of the style button, so they stay off the strings.
  const style = vw > window.innerHeight && window.innerHeight <= 500 ? shownBox(song ? document.querySelector<HTMLElement>('.topbar .on-dark')!.parentElement! : $('style-button')) : null;
  // The controls count only when they are a column on the right (phones sideways; about as wide as tall), not a row.
  const right = ctl && ctl.left > vw / 2 && ctl.height > 100 ? Math.ceil(vw - ctl.left) : 0;
  const left = style ? Math.ceil(style.right) : palette;
  const key = `${left},${right}`;
  if (key === lastSides) return;
  lastSides = key;
  document.documentElement.style.setProperty('--side-left', `${left}px`);
  document.documentElement.style.setProperty('--side-right', `${right}px`);
}

let lastDebugUpdate = 0;
/**
 * Keeps the hints below the debug readout, however many lines it wraps to (fonts differ between browsers): its
 * bottom edge goes into --readout-bottom, which the hints' position reads (app.css).
 */
function placeHintsBelowReadout(): void {
  const root = document.documentElement.style;
  if (debugReadout.hidden) root.removeProperty('--readout-bottom');
  else root.setProperty('--readout-bottom', `${Math.ceil(debugReadout.getBoundingClientRect().bottom)}px`);
}

const hintsEl = document.querySelector<HTMLElement>('.hints');
let lastLookingPlaced = 0;
let lastLookingTop = '';
/**
 * Places "Looking for your hands…" 4 times a second: never over the hints above it (a phone in portrait with the
 * slow-camera hint, a toast and the distance hint can reach the middle of the screen), and never over the hand
 * outlines it refers to: just below them, or just above them where there is no room below.
 */
function placeLookingBelowHints(now: number): void {
  if (lookingEl.hidden || !hintsEl || now - lastLookingPlaced < 250) return;
  lastLookingPlaced = now;
  const shown = [...hintsEl.children].filter((c) => (c as HTMLElement).offsetParent !== null);
  const hintsBottom = shown.reduce((b, c) => Math.max(b, c.getBoundingClientRect().bottom), 0);
  const half = lookingEl.offsetHeight / 2;
  const dpr = dprNow();
  const rects = guideRects(currentView());
  const guideTop = Math.min(...rects.map((r) => r.y)) / dpr;
  const guideBottom = Math.max(...rects.map((r) => r.y + r.h)) / dpr;
  // The lowest the message may reach: above the controls and the palette, where they are beside it.
  const me = lookingEl.getBoundingClientRect();
  const below = [hud, paletteEl, stylePicker.element]
    .filter((e) => !e.hidden)
    .map((e) => e.getBoundingClientRect())
    .filter((r) => r.width > 0)
    .filter((r) => r.right > me.left && r.left < me.right && r.top > guideBottom);
  const floor = Math.min(...below.map((r) => r.top), window.innerHeight) - 8;
  let centre = guideBottom + 12 + half;
  if (centre + half > floor) centre = guideTop - 12 - half;
  if (hintsBottom) centre = Math.max(centre, hintsBottom + 10 + half);
  const top = `${Math.round(centre)}px`;
  if (top === lastLookingTop) return;
  lastLookingTop = top;
  document.documentElement.style.setProperty('--looking-top', top);
}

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
    lostFast: persistence.lostFast,
  };
  if (s) info.source = `${s.width}×${s.height}${s.frameRate ? ` @${Math.round(s.frameRate)}` : ''}${s.mirrored ? ' mirrored' : ''}`;
  if (state.mode === 'live' && state.camera) {
    // What the camera says it is doing right now (track.getSettings()).
    const cs = state.camera.settings();
    info.source = `${cs.width ?? '?'}×${cs.height ?? '?'}${cs.frameRate ? ` @${Math.round(cs.frameRate)}` : ''}${state.camera.mirrored ? ' mirrored' : ''}`;
  }
  // How much of the camera image is on screen (upright phones: all of it; cover crops the rest).
  if (info.source) info.source += ` · ${Math.round(visibleShare(currentView(), canvas.width, canvas.height) * 100)}% shown`;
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
  // Each hand's size as a share of the frame (how far it is).
  const aspect = s ? s.width / s.height : 16 / 9;
  if (state.hands.length) info.size = state.hands.map((h, i) => `${String.fromCharCode(65 + i)} ${Math.round(handSize(h, aspect) * 100)}%`).join(' ');
  // Two lines: the live loop (Round 1.5), then the usual readout.
  // The capability tier goes on the loop line (hidden on small screens, where the readout must stay short).
  loopLine.textContent =
    state.mode === 'live'
      ? `${formatLoop(loopStats.summary(now), loopStats.watchingLongTasks)} · tier ${tiers.tier}${fixedTier ? ' (fixed)' : ''}`
      : `draw ${loopStats.summary(now).drawFps.toFixed(0)} fps`;
  mainLine.textContent = formatDebug(info);
  if (!loopLine.isConnected) debugReadout.replaceChildren(loopLine, mainLine);
  placeHintsBelowReadout();
  if (recorder.isRecording) {
    devStatus.textContent = `Recording… ${(recorder.elapsed(performance.now()) / 1000).toFixed(1)} s, ${recorder.frameCount} frames`;
  }
}

// ---------- HUD: string count, Clear all, Switch player; toast; confirm ----------

function updateHud(): void {
  // (Called on every detection: the text is only written when it changes, or the browser lays the page out each time.)
  // (A song may have more strings than a player can make.)
  const count = `${engine.board.pinnedCount}/${Math.max(GESTURES.string.maxStrings, engine.board.pinnedCount)}`;
  if (stringCount.value !== count) stringCount.value = count;
  clearButton.disabled = engine.board.strings.every((s) => s.state === 'removing');
  undoButton.disabled = !engine.board.canUndo;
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
  doAction({ type: 'confirm', accept });
}

confirmSwitch.addEventListener('click', () => {
  ensureAudio();
  answerConfirm(true);
});
confirmCancel.addEventListener('click', () => answerConfirm(false));

clearButton.addEventListener('click', () => {
  ensureAudio();
  // A loop plays on, so new strings can be made over it.
  audio?.stopStrings();
  doAction({ type: 'clear' });
});

function undo(): void {
  if (!engine.board.canUndo) return;
  ensureAudio();
  doAction({ type: 'undo' });
}
undoButton.addEventListener('click', undo);
// Ctrl+Z, or Cmd+Z on a Mac.
window.addEventListener('keydown', (e) => {
  if (e.key.toLowerCase() !== 'z' || !(e.ctrlKey || e.metaKey) || e.shiftKey || hud.hidden || videoRecording.previewing) return;
  e.preventDefault();
  undo();
});

function switchTo(personId: number): void {
  doAction({ type: 'switch', personId });
}

/** "Switch player" cycles through the people on camera. */
switchButton.addEventListener('click', () => {
  ensureAudio();
  const people = engine.persons.filter((p) => p.handIds.length > 0).sort((a, b) => a.centre.x - b.centre.x);
  if (people.length < 2) return;
  const i = people.findIndex((p) => p.id === engine.player.id);
  switchTo(people[(i + 1) % people.length]!.id);
});

// ---------- strings by touch and mouse (gestures/touch.ts, ui/stageInput.ts, ui/stringMenu.ts) ----------

const stringMenu = new StringMenu($('string-menu'), (id, c) => {
  ensureAudio();
  if (c.type === 'style') doAction({ type: 'set-style', stringId: id, style: c.style });
  else if (c.type === 'instrument') doAction({ type: 'set-instrument', stringId: id, instrument: c.instrument });
  else doAction({ type: c.type, stringId: id });
});
const dragHintEl = $<HTMLElement>('drag-hint');
/** The string being dragged, and whether it is past the edge of the picture: letting go there deletes it. */
let dragged: { id: number; off: boolean } | null = null;

/** The part of the picture on screen, CSS pixels. */
function playArea(): Rect {
  const view = currentView();
  const dpr = dprNow();
  return {
    x0: Math.max(0, view.offsetX) / dpr,
    y0: Math.max(0, view.offsetY) / dpr,
    x1: Math.min(canvas.width, view.offsetX + view.drawWidth) / dpr,
    y1: Math.min(canvas.height, view.offsetY + view.drawHeight) / dpr,
  };
}

/** The pinned strings on screen, CSS pixels. */
function touchStrings(): TouchString[] {
  const view = currentView();
  const dpr = dprNow();
  const css = (p: Pt): Pt => ({ x: p.x / dpr, y: p.y / dpr });
  return engine.board.strings.flatMap((s) => {
    const seg = s.state === 'pinned' ? screenSegment(s, view) : null;
    if (!seg) return [];
    const t = stringTagBoxes.find((x) => x.id === s.id)?.box;
    return [{ id: s.id, a: css(seg[0]), b: css(seg[1]), ...(t ? { tag: { x0: t.x0 / dpr, y0: t.y0 / dpr, x1: t.x1 / dpr, y1: t.y1 / dpr } } : {}) }];
  });
}

function onTouch(intents: readonly TouchIntent[], now: number): void {
  const dpr = dprNow();
  const space = (p: Pt) => canvasToSpace({ x: p.x * dpr, y: p.y * dpr }, state.source ?? { width: 1280, height: 720 }, currentView());
  for (const i of intents) {
    if (i.type === 'tap') onStageTap(i.stringId, space(i.at));
    else if (i.type === 'grab') {
      ensureAudio();
      doAction({ type: 'grab', stringId: i.stringId, part: i.part, at: space(i.at) }, now);
      dragged = { id: i.stringId, off: false };
    } else if (i.type === 'drag') {
      doAction({ type: 'drag', at: space(i.at) }, now);
      dragHintEl.hidden = i.part !== 'whole';
      dragHintEl.textContent = i.off ? 'Let go to delete' : 'Drag off the edge to delete';
      dragHintEl.classList.toggle('off', i.off);
      if (dragged) dragged.off = i.off;
    } else if (i.type === 'drop') {
      doAction({ type: 'drop', remove: i.remove }, now);
      dragHintEl.hidden = true;
      dragged = null;
    } else if (i.type === 'draw') {
      stringMenu.close();
      if (touchPlay.draw(space(i.a), space(i.b), engine.board.picker ?? choice.picked, () => engine.board.tracker(engine.board.picker ?? choice.picked))) {
        const { note, instrument } = touchPlay.preview!;
        audio?.play({ instrument, freq: midiToHz(note), strength: TICK.strength, position: 0.5, direction: 1, pan: 0, kind: 'tick' });
      }
    } else if (i.type === 'draw-end') {
      const made = touchPlay.preview;
      touchPlay.endDraw();
      if (made && i.ok) {
        ensureAudio();
        doAction({ type: 'make', a: space(i.a), b: space(i.b), palm: TOUCH_PLAY.palm, instrument: made.instrument }, now);
      }
    } else if (i.type === 'swipe') {
      const strings = engine.board.strings.flatMap((s) => {
        const seg = engine.board.pluckable(s, pt(now)) ? screenSegment(s, currentView()) : null;
        const css = (p: Pt) => space({ x: p.x / dpr, y: p.y / dpr });
        return seg ? [{ id: s.id, a: css(seg[0]), b: css(seg[1]), pluckable: true }] : [];
      });
      for (const p of touchPlay.swipe(i.id, space(i.at), strings, i.t)) doAction({ type: 'pluck', stringId: p.stringId, strength: p.strength, position: p.position, direction: p.direction }, now);
    } else if (i.type === 'swipe-end') touchPlay.endSwipe();
  }
}

/** A tap: on a string (or its tag) opens its menu; elsewhere it closes the menu, or picks another person to play. */
function onStageTap(stringId: number | null, at: Pt): void {
  ensureAudio();
  if (stringId !== null) {
    if (stringMenu.selected === stringId) stringMenu.close();
    else {
      settings.setOpen(false);
      stylePicker.close();
      extras.close();
      stringMenu.open(stringId);
    }
    return;
  }
  if (stringMenu.selected !== null) return stringMenu.close();
  const who = personAt(engine.persons.filter((q) => q.handIds.length > 0), at);
  if (who !== null && who !== engine.player.id) switchTo(who);
}

const touchGestures = new TouchGestures(playArea);
const touchPlay = new TouchPlay();
listenToStage(
  canvas,
  touchGestures,
  touchStrings,
  () => state.mode === 'live' || state.mode === 'replay' || state.mode === 'touch',
  // With the camera on, a mouse on its way to a button must not play the strings it passes.
  () => state.mode === 'touch',
  onTouch,
);

/** Without a camera the picture is as large as a camera's would be, so strings and controls sit where they would with one. */
const touchSource = (): SourceInfo => ({ ...(canvas.height > canvas.width ? { width: 960, height: 1280 } : { width: 1280, height: 720 }), mirrored: true });

/** Play by touch: no camera, no hand tracking. Strings already on screen stay. */
function enterTouch(): void {
  ensureAudio();
  state.mode = 'touch';
  state.source = touchSource();
  resetHands(true);
  placeStringsFor(true);
  void wakeLock.request();
  startCard.hidden = true;
  lookingEl.hidden = true;
  hud.hidden = false;
  applyChoice();
}

/** Each drawn frame while playing by touch: what the hand tracking frames do otherwise. */
function touchFrame(now: number): void {
  engine.board.expire(pt(now));
  const portrait = canvas.height > canvas.width;
  if (state.source && portrait !== state.source.height > state.source.width) state.source = touchSource();
  touchHintEl.hidden = guide.step !== null || engine.board.strings.length > 0 || touchPlay.preview !== null || engine.board.canUndo;
}

startCard.touch.addEventListener('click', enterTouch);

/** Keeps the selected string's menu beside it, clear of the string, its tag and the other controls. */
function updateStringMenu(view: ViewTransform, dpr: number): void {
  if (stringMenu.selected === null) return;
  const s = engine.board.strings.find((x) => x.id === stringMenu.selected) ?? null;
  const seg = s && screenSegment(s, view);
  const boxOf = (el: Element): Rect => {
    const r = el.getBoundingClientRect();
    return { x0: r.left - 6, y0: r.top - 6, x1: r.right + 6, y1: r.bottom + 6 };
  };
  stringMenu.update(
    s,
    seg && [{ x: seg[0].x / dpr, y: seg[0].y / dpr }, { x: seg[1].x / dpr, y: seg[1].y / dpr }],
    touchGestures.dragging,
    { x0: 10, y0: 10, x1: window.innerWidth - 10, y1: window.innerHeight - 10 },
    () => [
      ...[hud, paletteEl, stylePicker.element, extras.element, $('video-button'), ...document.querySelectorAll('.topbar')].filter((e) => !(e as HTMLElement).hidden).map(boxOf),
      ...touchStrings().filter((x) => x.id === s?.id && x.tag).map((x) => x.tag!),
    ],
  );
}

// ---------- live camera ----------

/** What the camera supports and what was set against motion blur (camera/blur.ts). */
let cameraInfo: string | null = null;

function cameraSource(cam: CameraSession, tracker: Tracker): SourceInfo {
  const s: SourceInfo = { width: cam.width, height: cam.height, mirrored: cam.mirrored };
  if (cameraInfo) s.camera = cameraInfo;
  if (cam.frameRate !== undefined) s.frameRate = cam.frameRate;
  s.delegate = tracker.delegate;
  s.thread = tracker.thread;
  return s;
}

function cameraProblem(err: unknown): void {
  if (err instanceof CameraError) startCard.problem(err.kind, err.message);
  else startCard.problem('other', 'The camera could not start.');
}

/** Counts the starts: a start that was overtaken by another, or by playing by touch, stops itself. */
let startRun = 0;
async function startLive(): Promise<void> {
  const run = ++startRun;
  // Sound needs this tap: start it before anything else.
  ensureAudio();
  // Safari grants the screen lock only inside a tap too.
  void wakeLock.request();
  state.mode = 'starting';
  state.startedAt = performance.now();
  state.foundHand = false;
  state.timing.startToLive = state.timing.startToFirstResult = state.timing.startToFirstHand = null;
  startCard.starting();
  const support = checkSupport();
  if (!support.ok) {
    wakeLock.release();
    state.mode = 'idle';
    startCard.problem(trackingSupport.ok ? 'unsupported' : 'browser', support.message);
    return;
  }
  // Hand tracking failed before: "Try again" really loads it again.
  if (state.trackerError && !state.tracker && trackingSupport.ok) {
    state.trackerError = null;
    trackerReady = loadTracker();
  }
  const [camResult, trackerResult] = await Promise.allSettled([state.camera ? Promise.resolve(state.camera) : startCamera(video, { deviceId: cameraChoice.load() }), trackerReady]);
  // Meanwhile the player chose to play by touch, or pressed Start again: this start is over, and its camera goes off.
  if (run !== startRun || state.mode !== 'starting') {
    if (camResult.status === 'fulfilled') camResult.value.stop();
    if (state.mode !== 'starting') startCard.ready();
    return;
  }
  if (camResult.status === 'fulfilled' && trackerResult.status === 'fulfilled') {
    state.camera = camResult.value;
    state.tracker = trackerResult.value;
  } else {
    // Never leave the camera on without hand tracking: each "Try again" would open another stream.
    if (camResult.status === 'fulfilled') camResult.value.stop();
    state.camera = null;
    wakeLock.release();
    state.mode = 'idle';
    if (camResult.status === 'rejected') cameraProblem(camResult.reason);
    else startCard.problem('tracker', state.trackerError ?? 'Hand tracking could not load.');
    return;
  }
  // Strings pinned before the camera stopped are still there.
  enterLive();
  state.timing.startToLive = performance.now() - state.startedAt;
  watchCameraEnd(state.camera);
  tuneCamera(state.camera);
}

/**
 * In the background: first the orientation (the phone may have been turned during the permission question, or have sent
 * its image the other way round), then down to 640×480 if this camera is too slow at 1280×720, then (phones) camera
 * settings against motion blur (camera/blur.ts).
 */
function tuneCamera(cam: CameraSession): void {
  farSize = null;
  void turnCamera(cam)
    .then(() => (state.camera === cam ? checkFrameRate(cam) : false))
    .then(async (switched) => {
      // Another camera by now: this one is off.
      if (state.camera !== cam) return;
      if (switched) syncSource();
      const small = switched;
      const track = cam.stream.getVideoTracks()[0];
      if (!track) return;
      const info = await applyBlurSettings(track, video, { mobile: prefersLowFrameRate(), shortExposure: new URLSearchParams(location.search).get('exposure') === 'short' });
      if (state.camera !== cam) return;
      cameraInfo = info;
      syncSource();
      // From here on, a larger picture when the player is far away (camera/farSize.ts).
      farSize = new FarSize();
      const max = track.getCapabilities?.().width?.max;
      if (small) farSize.never('camera too slow');
      else if (new URLSearchParams(location.search).has('res')) farSize.never('fixed by ?res');
      else if ((max !== undefined && max < FAR_SIZE.large.width) || noLargePicture.has(track.label)) farSize.never('camera has no larger picture');
    })
    .catch((err: unknown) => console.warn('Could not read or set the camera settings.', err));
}

/** The larger camera picture for far players; null until the camera has been tuned. */
let farSize: FarSize | null = null;
let lastPluckAt = -Infinity;
/** Cameras that did not give the larger picture: not asked again this visit (each try makes the view jump). */
const noLargePicture = new Set<string>();

/** After each detection: a larger or smaller camera picture, if the distance asks for it and nothing is going on. */
function sizeForDistance(cam: CameraSession, hands: readonly HandFrame[], now: number): void {
  const far = farSize;
  if (!far) return;
  const aspect = (state.source?.width ?? 1280) / (state.source?.height ?? 720);
  const want = far.update({
    t: now,
    hand: hands.length ? Math.max(...hands.map((h) => sideShare(h, aspect))) : null,
    fps: stats.cameraFps,
    // A video keeps the picture it started with; a landmark recording and the tests need one size.
    busy: videoRecording.info.phase !== 'idle' || recorder.isRecording || pinchTest.isRunning || calibration.isRunning || engine.board.live !== null || now - lastPluckAt < FAR_SIZE.quietMs || (state.play?.hands.some((h) => h.pinch.finger) ?? false),
    low: tiers.tier === 'low',
  });
  if (!want) return;
  void cam.setLarge(want === 'large').then(
    (ok) => {
      far.settled(performance.now(), ok ? want : 'usual', ok ? undefined : 'the camera did not give it');
      if (!ok && want === 'large') noLargePicture.add(cam.stream.getVideoTracks()[0]?.label ?? '');
      if (state.camera === cam) syncSource();
      console.info(`Camera: ${want} picture${ok ? '' : ' refused'} (${cam.width}×${cam.height})${far.note ? `: ${far.note}` : ''}.`);
    },
    (err: unknown) => console.warn('Could not change the camera size.', err),
  );
}

const cameraPicker = new CameraPicker($('camera-row'), $<HTMLSelectElement>('camera-select'), (id) => {
  // What happens next is said at the top of the screen, which the panel may cover.
  settings.setOpen(false);
  void switchCamera(id);
});

/**
 * Another camera while playing: the old one is turned off first (phones can't run two), strings and undo stay. If the
 * new one can't start, the one before comes back, with a message.
 */
async function switchCamera(deviceId: string): Promise<void> {
  const before = state.camera;
  const tracker = state.tracker;
  if (state.mode !== 'live' || !before || !tracker || before.deviceId === deviceId || recorder.isRecording) return;
  cameraPicker.setBusy(true);
  before.stop();
  // Until the next one runs there is no camera: results still on their way from the old one are dropped.
  state.camera = null;
  let cam: CameraSession;
  try {
    cam = await startCamera(video, { deviceId, only: true });
    cameraChoice.save(deviceId);
  } catch (err) {
    console.warn('Could not switch cameras.', err);
    try {
      cam = await startCamera(video, { deviceId: before.deviceId });
      showToast('That camera could not start, so the one before is back');
    } catch (err2) {
      cameraPicker.setBusy(false);
      if (state.mode === 'live') {
        leaveLive();
        cameraProblem(err2);
      }
      return;
    }
  }
  cameraPicker.setBusy(false);
  // Something else took over meanwhile (a replay, for example).
  if (state.mode !== 'live') return cam.stop();
  state.camera = cam;
  cameraInfo = null;
  state.source = { ...cameraSource(cam, tracker), tier: tiers.tier, ...(device ? { device: describeDevice(device) } : {}) };
  resetHands(true);
  placeStringsFor(cam.mirrored);
  stats.reset();
  watchCameraEnd(cam);
  tuneCamera(cam);
  void cameraPicker.show(cam.deviceId, true);
}

/** Whether the picture was a mirror image when the strings on screen were placed. */
let stringsMirrored = true;
/** Strings stay where they are on screen when a mirrored picture gives way to one that is not, or back. */
function placeStringsFor(mirrored: boolean): void {
  if (mirrored !== stringsMirrored) engine.board.flip();
  stringsMirrored = mirrored;
}

/**
 * The camera stopped by itself (unplugged, taken by another app, a long phone lock): back to the start card with a
 * clear message; Start turns it on again. Strings stay.
 */
function watchCameraEnd(cam: CameraSession): void {
  const track = cam.stream.getVideoTracks()[0];
  // It may have ended already, while hand tracking was still loading.
  if (track?.readyState === 'ended') cameraEnded(cam);
  track?.addEventListener('ended', () => cameraEnded(cam), { once: true });
  // After a call or another app took it for a moment, the picture can stay paused.
  track?.addEventListener('unmute', () => state.camera === cam && resumeCamera());
}

function cameraEnded(cam: CameraSession): void {
  if (state.camera !== cam) return;
  if (state.mode === 'replay') {
    // A replay does not need it; stopping the replay goes back to the start card.
    cam.stop();
    state.camera = null;
    wakeLock.release();
    return;
  }
  leaveLive();
  startCard.problem('stopped', '', 'Start camera');
}

/** Back to the start card; the strings stay for when play goes on. */
function toStartCard(keepView = false): void {
  state.mode = 'idle';
  if (!keepView) state.source = null;
  resetHands(true);
  wakeLock.release();
  startCard.hidden = false;
  hud.hidden = true;
  lookingEl.hidden = true;
  void cameraPicker.show(null, false);
  syncPickerUi();
}

/** From live play back to the start card, camera off; the caller says why on the card. */
function leaveLive(): void {
  state.mode = 'idle';
  // A test, calibration or recording in progress ends with it.
  if (pinchTest.isRunning) $('pt-stop').click();
  if (calibration.isRunning) $('cal-cancel').click();
  if (recorder.isRecording) recordButton.click();
  for (const b of [recordButton, ...testButtons]) b.disabled = true;
  state.stopFrameLoop?.();
  state.stopFrameLoop = null;
  state.camera?.stop();
  state.camera = null;
  // The pinned strings keep their place on the screen until the camera is back.
  toStartCard(true);
  stopPressure();
  sideHintEl.hidden = slowHintEl.hidden = soundHintEl.hidden = true;
}

/** The hands were let go because a video's preview is open. */
let waitingForPreview = false;
function enterLive(): void {
  const cam = state.camera;
  const tracker = state.tracker;
  if (!cam || !tracker) return;
  // Strings from before (played by touch, or before the camera stopped) stay; a replay's do not.
  const keep = state.mode !== 'replay';
  state.mode = 'live';
  state.source = cameraSource(cam, tracker);
  resetHands(keep);
  placeStringsFor(cam.mirrored);
  void cameraPicker.show(cam.deviceId, true);
  void wakeLock.request();
  stats.reset();
  loopStats.reset();
  idle.active(performance.now());
  slowHint.reset();
  slowHintEl.hidden = true;
  soundHint.reset();
  device = readDeviceInfo(tracker.delegate);
  tiers = new TierController(fixedTier ?? initialTier(device), TIER_CONFIG, fixedTier !== null);
  applyTier(tiers.tier);
  state.source.tier = tiers.tier;
  state.source.device = describeDevice(device);
  // "Come a bit closer" below 15% of the frame on laptops and desktops, 10% on phones (QA-1 F5: below 20%, laptop
  // hands were lost and mislabelled far more often; phone hands are smaller in the frame, median 20%).
  farHint = new FarHint({ ...FAR_HINT, tinySize: device.mobile ? 0.1 : 0.15 });
  stopPressure();
  stopPressure = watchPressure((p) => {
    const ch = tiers.pressure(performance.now(), p);
    if (ch) onTierChange(ch);
  });
  startCard.ready();
  startCard.hidden = true;
  hud.hidden = false;
  // Live play is in the player's own instrument choice (a replay may have left its logged one).
  applyChoice();
  lookingEl.hidden = state.foundHand;
  recordButton.disabled = false;
  for (const b of testButtons) b.disabled = false;
  state.stopFrameLoop?.();
  state.stopFrameLoop = onEachVideoFrame(video, (now, captured) => {
    const from = state.camera;
    // (Browsers stop these calls for a hidden page; should one not, nothing is tracked there either.)
    if (state.mode !== 'live' || !from || document.hidden) return;
    // (Not every browser sends 'resize' for a camera that turned.)
    if (video.videoWidth > 0 && (video.videoWidth !== state.source?.width || video.videoHeight !== state.source.height)) syncSource();
    stats.addCameraFrame(now);
    cameraFpsHint.frame(now);
    videoLayer.markDirty();
    // Watching a video just recorded: play waits (no hands), so nothing is plucked or chosen behind the card.
    // The hands start afresh afterwards: a long look at a video must not count as the player leaving.
    if (videoRecording.previewing) {
      if (!waitingForPreview) resetHands(true);
      waitingForPreview = true;
      return;
    }
    waitingForPreview = false;
    // One frame at a time: while the tracker is busy, newer camera frames are
    // skipped rather than queued, so the hands shown are never stale.
    const gap = Math.max(detectCap > 0 ? 1000 / detectCap : 0, recorder.isRecording ? 0 : idle.gapMs(now));
    if (tracker.busy || now - lastDetectAt < gap - 4) {
      loopStats.skip();
      return;
    }
    lastDetectAt = now;
    const sent = performance.now();
    const pose =
      tracker.canPose && engine.wantsPose(pt(now), state.hands.length, { fps: TRACKING.poseFps, searchMs: TRACKING.poseSearchMs, censusMs: TRACKING.poseCensusMs });
    tracker.detect(video, now, { pose }).then(
      ({ hands, detectionMs, poses, poseMs }) => {
        if (state.mode !== 'live' || state.tracker !== tracker || state.camera !== from) return;
        const done = performance.now();
        if (state.timing.startToFirstResult === null) state.timing.startToFirstResult = done - state.startedAt;
        if (poseMs !== undefined) state.poseMs = poseMs;
        if (hands.length) idle.active(now);
        const out = onHands(hands, now, poses ?? null);
        if (out.plucks.length) lastPluckAt = now;
        updateTips(hands, now);
        const handled = performance.now();
        stats.add(done, detectionMs);
        stats.addLag(done - sent);
        const loopInfo: Omit<FrameLoop, 'skipped'> = { lagMs: done - now, mainMs: handled - done, captureMs: handled - (captured ?? now), fromCapture: captured !== undefined, workerMs: detectionMs };
        state.undrawnCapture = captured ?? now;
        recordFrame(hands, now, detectionMs, poses ?? null, out, loopStats.frame(done, loopInfo));
        const ch = tiers.add(done, detectionMs, hands.length);
        if (ch) onTierChange(ch);
        sizeForDistance(from, hands, now);
      },
      (err: unknown) => console.warn('Hand detection failed for one frame.', err),
    );
  });
}

// The camera image size can change (rotation, lower resolution): keep the source in step.
function syncSource(): void {
  if (state.mode !== 'live' || !state.camera || !state.tracker || video.videoWidth === 0) return;
  state.camera.width = video.videoWidth;
  state.camera.height = video.videoHeight;
  state.source = { ...state.source, ...cameraSource(state.camera, state.tracker) };
}
video.addEventListener('resize', syncSource);

/** Asks the camera for the screen's orientation; a refusal keeps the image as it is (the view copes). */
function turnCamera(cam: CameraSession): Promise<void> {
  return cam.setOrientation(screenIsPortrait()).then(syncSource, (err: unknown) => console.warn('Could not re-orient the camera.', err));
}

// Phones and tablets: ask the camera for a portrait or landscape image to match
// the screen. The stream keeps running and sound is not touched.
window.matchMedia('(orientation: portrait)').addEventListener('change', () => {
  resizeCanvas();
  if (state.camera && state.mode === 'live') void turnCamera(state.camera);
});

startCard.start.addEventListener('click', () => void startLive());

// ---------- dev tools ----------

if (devMode) {
  devPanel.hidden = false;
  debugReadout.hidden = false;
  // On small screens and upright tablets the panel starts folded, so it does not cover the playing area.
  devDetails.open = !window.matchMedia('(max-width: 900px), (max-height: 500px)').matches;
  setUpFilterSliders();
}

/** Set once a dev slider has moved the filter: capability tiers then leave the filter alone. */
let filterTouched = false;

/** Dev panel sliders for the One Euro filter; they change TRACKING.oneEuro live. */
function setUpFilterSliders(): void {
  for (const input of devPanel.querySelectorAll<HTMLInputElement>('input[data-param]')) {
    const [space, key] = (input.dataset.param ?? '').split('.') as ['image' | 'world', 'minCutoff' | 'beta'];
    input.addEventListener('input', () => {
      // Replace the object so every filter reads the new value on its next frame.
      TRACKING.oneEuro[space] = { ...TRACKING.oneEuro[space], [key]: Number(input.value) };
      filterTouched = true;
      syncFilterSliders();
    });
  }
  syncFilterSliders();
}

/** Shows the filter values in use on the dev sliders (also after a capability tier changed them). */
function syncFilterSliders(): void {
  for (const input of devPanel.querySelectorAll<HTMLInputElement>('input[data-param]')) {
    const [space, key] = (input.dataset.param ?? '').split('.') as ['image' | 'world', 'minCutoff' | 'beta'];
    const out = devPanel.querySelector<HTMLOutputElement>(`output[data-for="${input.dataset.param}"]`);
    input.value = String(TRACKING.oneEuro[space][key]);
    if (out) out.value = String(TRACKING.oneEuro[space][key]);
  }
}

// D shows or hides the debug readout (fps, detect time, GPU/CPU, worker/main) on any build.
window.addEventListener('keydown', (e) => {
  if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.key.toLowerCase() !== 'd') return;
  const target = e.target as HTMLElement | null;
  if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
  debugReadout.hidden = !debugReadout.hidden;
  placeHintsBelowReadout();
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
    feedback: $('pt-feedback'),
    retry: $<HTMLButtonElement>('pt-retry'),
    skip: $<HTMLButtonElement>('pt-skip'),
  },
  recorder,
  (message) => {
    devStatus.textContent = message;
    soundSettings.apply();
    for (const b of testButtons) b.disabled = state.mode !== 'live';
    recordButton.disabled = state.mode !== 'live';
    updateWrongButton();
    if (state.mode === 'live') applyChoice();
  },
  // Guided play clears the strings on Retry, and the pinned ones at each task (a string still being stretched stays).
  (now, keepLive) => {
    if (!keepLive) audio?.stop(150);
    doAction(keepLive ? { type: 'clear', keepLive: true } : { type: 'clear' }, now);
  },
);

// ---------- "Teach Taut your pinch" (optional, about 10 s; from Settings) ----------

const calibration = new CalibrationRunner(
  {
    card: $('calibrate'),
    count: $('cal-count'),
    title: $('cal-title'),
    detail: $('cal-detail'),
    progress: $<HTMLProgressElement>('cal-progress'),
    start: $<HTMLButtonElement>('cal-start'),
    cancel: $<HTMLButtonElement>('cal-cancel'),
  },
  () => baseThresholds(),
  (result, cancelled) => {
    if (!hud.hidden) settings.button.focus({ preventScroll: true });
    if (result) {
      saveCalibration(result);
      doAction({ type: 'calibration', calibration: result });
      syncPickerUi();
      showToast('Taut knows your pinch now');
    } else if (!cancelled) showToast('Taut could not see your hand well enough. Try again with more light');
  },
);
pipeline.act({ type: 'calibration', calibration: loadCalibration() }, 0);
// The instrument picker by default; finger pairs if the player chose them ("Choose the instrument by finger").
pipeline.act({ type: 'picker', instrument: choice.fingers ? null : choice.picked }, 0);
pipeline.act({ type: 'style', style: choice.style }, 0);
pipeline.act({ type: 'tools', on: choice.handTools }, 0);
soundSettings.apply();
syncPickerUi();

function startCalibration(): void {
  if (state.mode !== 'live' || calibration.isRunning || pinchTest.isRunning) return;
  calibration.open();
}

/**
 * Starts a guided test (Pinch test, Pinch test 2, Guided play, Quality
 * check). The new tests always log decisions (Guided play needs them to
 * measure which string was made); the first pinch test only with "Log
 * decisions" ticked.
 */
function startTest(test: GuidedTest): void {
  if (state.mode !== 'live' || !state.source || recorder.isRecording) return;
  const now = performance.now();
  // A clean start: no strings to pluck by accident while moving around, and the notes its tasks ask for.
  audio?.stop(150);
  soundSettings.standard(now);
  doAction({ type: 'clear' }, now);
  for (const b of testButtons) b.disabled = true;
  recordButton.disabled = true;
  devStatus.textContent = `${test.name} running…`;
  startRecording(now, test.id !== 'pinch-test' || decisionLogToggle.checked, test);
}

pinchTestButton.addEventListener('click', () => startTest(PINCH_TEST));
pinchTest2Button.addEventListener('click', () => startTest(pinchTest2()));
qualityButton.addEventListener('click', () => startTest(qualityCheck()));
anglesButton.addEventListener('click', () => startTest(anglesTest()));
guidedPlayButton.addEventListener('click', () => {
  ensureAudio();
  startTest(guidedPlay(Math.floor(Math.random() * 1e9), engine.board.picker ? 'picker' : 'fingers'));
});

recordButton.addEventListener('click', () => {
  if (!recorder.isRecording) {
    // Live, or (with "Log decisions") a replay being re-logged.
    if (!state.source || !(state.mode === 'live' || (state.mode === 'replay' && decisionLogToggle.checked))) return;
    startRecording(performance.now(), decisionLogToggle.checked, null);
    recordButton.textContent = 'Stop and save';
    recordButton.setAttribute('aria-pressed', 'true');
    return;
  }
  const result = recorder.stop();
  recordButton.textContent = 'Record landmarks';
  recordButton.setAttribute('aria-pressed', 'false');
  updateWrongButton();
  if (result) {
    const fileName = result.recording.decisionLog ? result.fileName.replace('taut-recording-', 'taut-decision-log-') : result.fileName;
    downloadRecording(result.recording, fileName);
    devStatus.textContent = `Saved ${fileName} (${result.recording.frames.length} frames${result.recording.decisionLog ? ', with decisions' : ''}).`;
  }
});

decisionLogToggle.addEventListener('change', () => {
  // Re-logging a replay needs the record button while replaying.
  if (state.mode === 'replay') recordButton.disabled = !decisionLogToggle.checked;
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
    stringsMirrored = recording.source.mirrored;
    void cameraPicker.show(null, false);
    state.mode = 'replay';
    resetHands();
    stats.reset();
    loopStats.reset();
    startCard.hidden = true;
    lookingEl.hidden = true;
    hud.hidden = false;
    // A plain recording replays in the player's choice; a decision log in its own logged one (from its first frame).
    applyChoice();
    recordButton.disabled = !decisionLogToggle.checked;
    for (const b of testButtons) b.disabled = true;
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
    void turnCamera(state.camera);
  } else {
    state.mode = 'idle';
    state.source = null;
    resetHands();
    startCard.hidden = false;
    hud.hidden = true;
    syncPickerUi();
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
        loop: { ...loopStats.summary(performance.now()), ...loopStats.totals, watchingLongTasks: loopStats.watchingLongTasks },
        camera: cameraInfo,
        lostFast: persistence.lostFast,
        cameraSettings: state.camera?.settings() ?? null,
        farSize: farSize ? { size: farSize.size, note: farSize.note } : null,
        oneEuro: TRACKING.oneEuro,
        readout: !debugReadout.hidden,
        source: state.source,
        fps: stats.fps,
        cameraFps: stats.cameraFps,
        drawMs: stats.drawMs,
        particles: motion.particles.count(now),
        delegate: state.tracker?.delegate ?? null,
        thread: state.tracker?.thread ?? null,
        maxHands: state.tracker?.maxHands ?? null,
        trackerLoadMs: state.tracker?.loadMs ?? null,
        trackerWarmupMs: state.tracker?.warmupMs ?? null,
        trackerReady: state.tracker !== null,
        trackerError: state.trackerError,
        wakeLock: wakeLock.held,
        offline: offline.state,
        confirmShown: !confirmEl.hidden,
        // The camera image on screen (CSS px), how much of it shows, and the hand outlines (upright view tests).
        view: (() => {
          const v = currentView();
          const d = dprNow();
          return { x: v.offsetX / d, y: v.offsetY / d, width: v.drawWidth / d, height: v.drawHeight / d, shown: visibleShare(v, canvas.width, canvas.height) };
        })(),
        guides: guideRects(currentView()).map((r) => ({ x: r.x / dprNow(), y: r.y / dprNow(), width: r.w / dprNow(), height: r.h / dprNow() })),
        timing: state.timing,
        replayFrameIndex: state.replayFrameIndex,
        audio: audio ? { state: audio.ctx.state, silentSwitchFix: audio.silentSwitchFix } : null,
        strings: engine.board.strings.map((s) => {
          const seg = screenSegment(s, view);
          return {
            id: s.id,
            instrument: s.instrument,
            style: s.style,
            fingers: s.fingers,
            chosenBy: s.chosenBy,
            note: noteName(s.note, s.scale),
            midi: s.note,
            state: s.state,
            swing: motion.vibration(s.id)?.amplitude(now) ?? 0,
            a: s.a,
            b: s.b,
            screen: seg ? seg.map((p) => ({ x: p.x / dpr, y: p.y / dpr })) : null,
          };
        }),
        pinches: (state.play?.hands ?? []).map((h) => ({ id: h.id, finger: h.pinch.finger, best: h.pinch.best, scores: h.pinch.scores, orientation: h.pinch.orientation, facing: h.pinch.facing, serial: h.pinch.serial, pointing: h.pinch.pointing })),
        farHint: !farHintEl.hidden,
        pinchTestRunning: pinchTest.isRunning,
        calibrating: calibration.isRunning,
        testRunning: pinchTest.isRunning ? pinchTest.current.id : null,
        recording: recorder.isRecording,
        logsDecisions: recorder.logsDecisions,
        selectedString: stringMenu.selected,
        touchPlucks,
        preview: touchPlay.preview,
        picker: engine.board.picker,
        guide: guide.step,
        tip: currentTip,
        style: engine.board.style,
        tuning: { scale: engine.board.scale, octave: engine.board.octave('guitar') },
        volume: soundSettings.volume,
        space: soundSettings.space,
        looper: audio?.loop ?? null,
        song: song ? { id: song.play.song.id, at: song.play.at, next: song.play.next, done: song.play.done } : null,
        theme: theme.mode,
        handTools: engine.tools.enabled,
        paletteShown: !paletteEl.hidden,
        stringTags: stringTagBoxes.map((t) => ({ id: t.id, x: (t.box.x0 + t.box.x1) / 2 / dpr, y: (t.box.y0 + t.box.y1) / 2 / dpr })),
        lastCreated,
        sideHint: !sideHintEl.hidden,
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
    /** The video being made (src/record). */
    video: () => videoRecording.info,
    outroPicture,
    outroCost,
    /** Live play with these hands instead of the camera's (tests of what needs a live camera and strings). */
    playHands: (frames: { t: number; hands: HandFrame[] }[]) => {
      let t0 = -1;
      if (!state.tracker) return;
      state.tracker.detect = async (_v, now) => {
        if (t0 < 0) t0 = now;
        return { hands: frames[Math.max(0, frames.filter((f) => f.t <= now - t0).length - 1)]!.hands, detectionMs: 1 };
      };
    },
    audioSelfTest: () => import('./audio/selfTest').then((m) => m.audioSelfTest()),
    /** Sets every pinned string vibrating hard (for measuring render time). */
    pluckAll: () => {
      const now = performance.now();
      for (const s of engine.board.strings) if (s.state === 'pinned') motion.pluck(s, { strength: 1, position: 0.3, direction: 1 }, [], now);
    },
    /** Runs the pinch test faster (for the browser tests). */
    pinchTestSpeed: (speed: number) => {
      pinchTest.speed = speed;
    },
    /** Scale, octaves and volume (ui/soundSettings.ts). */
    soundSettings,
    /** Limits for the larger picture for far players (tests on slow machines lower them). */
    farLimits: FAR_SIZE,
    /** Shows a message (for the layout tests). */
    toast: (text: string) => showToast(text),
    /** Plays an action as the app would (tests: settle the switch question without its buttons). */
    act: (a: PlayAction) => doAction(a),
    /** Suspends the sound, as a phone does when the app is left (tests). */
    suspendAudio: () => audio?.ctx.suspend(),
    /** Shows the switch question (tests). */
    showConfirm: (reason: 'switch' | 'takeover') => showConfirm(reason),
    /** Changes how many hands the tracker looks for, as a second person would (for the browser tests). */
    setMaxHands: (n: number) => state.tracker?.setMaxHands(n),
  };
}
