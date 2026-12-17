/**
 * Taut, Phase 0: camera preview with the hand tracking overlay, plus dev tools
 * (landmark recorder and replayer, debug readout).
 *
 * Dev tools show in `npm run dev`, or on any build with `?dev` in the URL.
 */
import './styles/fonts';
import './styles/app.css';
import { CameraError, onEachVideoFrame, startCamera, type CameraSession } from './camera';
import { FrameStats, formatDebug } from './dev/debugOverlay';
import { LandmarkRecorder, downloadRecording } from './dev/recorder';
import { Replayer, loadRecordingFile } from './dev/replayer';
import { VideoLayer, drawHandOverlay, onThemeChange, readTheme } from './render';
import { coverTransform, type HandFrame, type SourceInfo } from './tracking';
import type { Tracker } from './tracking/handLandmarker';

const devMode = import.meta.env.DEV || new URLSearchParams(location.search).has('dev');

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
const recordButton = $<HTMLButtonElement>('record-button');
const loadButton = $<HTMLButtonElement>('load-button');
const loadInput = $<HTMLInputElement>('load-input');
const stopReplayButton = $<HTMLButtonElement>('stop-replay-button');
const devStatus = $<HTMLOutputElement>('dev-status');

type Mode = 'idle' | 'starting' | 'live' | 'replay';

const state = {
  mode: 'idle' as Mode,
  hands: [] as HandFrame[],
  source: null as SourceInfo | null,
  camera: null as CameraSession | null,
  tracker: null as Tracker | null,
  replayer: null as Replayer | null,
  replayFrameIndex: -1,
  stopFrameLoop: null as (() => void) | null,
};

const stats = new FrameStats();
const recorder = new LandmarkRecorder();
const videoLayer = new VideoLayer();
let theme = readTheme();
onThemeChange((t) => (theme = t));

// ---------- canvas sizing ----------

function resizeCanvas(): void {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.round(canvas.clientWidth * dpr);
  const h = Math.round(canvas.clientHeight * dpr);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
}
window.addEventListener('resize', resizeCanvas);
resizeCanvas();

// ---------- draw loop (once per display frame) ----------

function draw(now: number): void {
  resizeCanvas();
  if (state.mode === 'replay' && state.replayer) {
    const r = state.replayer.frameAt(now);
    if (r && r.index !== state.replayFrameIndex) {
      state.replayFrameIndex = r.index;
      state.hands = r.frame?.hands ?? [];
      stats.add(now, r.frame?.detectionMs);
    }
  }
  const source = state.source ?? { width: 1280, height: 720, mirrored: true };
  const view = coverTransform(source, canvas.width, canvas.height);
  const t0 = performance.now();
  videoLayer.draw(ctx, state.mode === 'live' ? video : null, view, theme);
  drawHandOverlay(ctx, state.hands, view, theme, Math.min(window.devicePixelRatio || 1, 2));
  stats.addDraw(performance.now() - t0);
  updateDebug(now);
  requestAnimationFrame(draw);
}
requestAnimationFrame(draw);

let lastDebugUpdate = 0;
function updateDebug(now: number): void {
  if (!devMode || now - lastDebugUpdate < 250) return;
  lastDebugUpdate = now;
  const s = state.source;
  const info: Parameters<typeof formatDebug>[0] = {
    mode: state.mode,
    fps: stats.fps,
    detectionMs: stats.detectionMs,
    drawMs: stats.drawMs,
    hands: state.hands.length,
  };
  if (s) info.source = `${s.width}×${s.height}${s.frameRate ? ` @${Math.round(s.frameRate)}` : ''}${s.mirrored ? ' mirrored' : ''}`;
  if (state.mode === 'live') {
    info.cameraFps = stats.cameraFps;
    info.lagMs = stats.lagMs;
  }
  if (state.mode === 'live' && state.tracker) {
    info.delegate = state.tracker.delegate;
    info.thread = state.tracker.thread;
  } else if (state.mode === 'replay' && s) {
    // What the recording was made with, if it says.
    if (s.delegate) info.delegate = s.delegate;
    if (s.thread) info.thread = s.thread;
  }
  debugReadout.textContent = formatDebug(info);
  if (recorder.isRecording) {
    devStatus.textContent = `Recording… ${(recorder.elapsed(performance.now()) / 1000).toFixed(1)} s, ${recorder.frameCount} frames`;
  }
}

// ---------- live camera ----------

function cameraSource(cam: CameraSession, tracker: Tracker): SourceInfo {
  const s: SourceInfo = { width: cam.width, height: cam.height, mirrored: true };
  if (cam.frameRate !== undefined) s.frameRate = cam.frameRate;
  s.delegate = tracker.delegate;
  s.thread = tracker.thread;
  return s;
}

async function startLive(): Promise<void> {
  state.mode = 'starting';
  startButton.disabled = true;
  startButton.textContent = 'Starting…';
  startError.hidden = true;
  try {
    const [cam, tracker] = await Promise.all([
      state.camera ? Promise.resolve(state.camera) : startCamera(video),
      state.tracker ? Promise.resolve(state.tracker) : import('./tracking/handLandmarker').then((m) => m.createTracker()),
    ]);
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
}

function enterLive(): void {
  const cam = state.camera;
  const tracker = state.tracker;
  if (!cam || !tracker) return;
  state.mode = 'live';
  state.source = cameraSource(cam, tracker);
  state.hands = [];
  stats.reset();
  startCard.hidden = true;
  recordButton.disabled = false;
  state.stopFrameLoop?.();
  state.stopFrameLoop = onEachVideoFrame(video, (now) => {
    if (state.mode !== 'live') return;
    stats.addCameraFrame(now);
    videoLayer.markDirty();
    // One frame at a time: while the tracker is busy, newer camera frames are
    // skipped rather than queued, so the hands shown are never stale.
    if (tracker.busy) return;
    const sent = performance.now();
    tracker.detect(video, now).then(
      ({ hands, detectionMs }) => {
        if (state.mode !== 'live' || state.tracker !== tracker) return;
        const done = performance.now();
        state.hands = hands;
        stats.add(done, detectionMs);
        stats.addLag(done - sent);
        recorder.add(hands, now, detectionMs);
      },
      (err: unknown) => console.warn('Hand detection failed for one frame.', err),
    );
  });
}

startButton.addEventListener('click', () => void startLive());

// ---------- dev tools ----------

if (devMode) {
  devPanel.hidden = false;
  debugReadout.hidden = false;
}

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

loadButton.addEventListener('click', () => loadInput.click());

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
    state.hands = [];
    stats.reset();
    startCard.hidden = true;
    recordButton.disabled = true;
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
    state.hands = [];
    startCard.hidden = false;
  }
});

// Test hook: read-only app state for Playwright (dev builds or ?dev only).
if (devMode) {
  (window as unknown as { __taut: unknown }).__taut = {
    state: () => ({
      mode: state.mode,
      hands: state.hands.length,
      source: state.source,
      fps: stats.fps,
      cameraFps: stats.cameraFps,
      delegate: state.tracker?.delegate ?? null,
      thread: state.tracker?.thread ?? null,
      replayFrameIndex: state.replayFrameIndex,
    }),
  };
}
