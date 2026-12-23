/**
 * Audio engine: one AudioContext and the string-synthesis worklet.
 *
 * Browsers only allow sound after a tap, so the context is created inside the
 * Start button's click handler. On iPhone, the audio session is set to
 * "playback" first, so Taut plays even with the silent switch on
 * (PLAN.md, Phones and tablets).
 */
import workletUrl from './string.worklet.ts?worker&url';
import type { BowMessage, FromWorklet, NoteMessage, ToWorklet, WorkletOptions } from './protocol';
import { MASTER } from './voicing';

export { workletUrl };

/** Safari 16.4+: play with the silent switch on. Must run before the AudioContext starts. */
export function setPlaybackAudioSession(): boolean {
  const nav = navigator as Navigator & { audioSession?: { type: string } };
  if (!nav.audioSession) return false;
  try {
    nav.audioSession.type = 'playback';
    return true;
  } catch {
    return false;
  }
}

/** The volume setting: 0 (silent) to 1, and where it starts. */
export const DEFAULT_VOLUME = 0.7;

/** Volume to gain: squared, so equal steps of the slider sound about equal. The default volume is the gain the voices are matched at. */
export function volumeGain(volume: number): number {
  return MASTER * (Math.max(0, Math.min(1, volume)) / DEFAULT_VOLUME) ** 2;
}

export async function createStringNode(ctx: BaseAudioContext, options: WorkletOptions = {}): Promise<AudioWorkletNode> {
  await ctx.audioWorklet.addModule(workletUrl);
  return new AudioWorkletNode(ctx, 'taut-strings', {
    numberOfInputs: 0,
    numberOfOutputs: 1,
    outputChannelCount: [2],
    processorOptions: options,
  });
}

export class AudioEngine {
  readonly ctx: AudioContext;
  private node: AudioWorkletNode | null = null;
  readonly ready: Promise<void>;
  readonly silentSwitchFix: boolean;

  /** Call from a tap or click handler. */
  constructor() {
    this.silentSwitchFix = setPlaybackAudioSession();
    this.ctx = new AudioContext({ latencyHint: 'interactive' });
    this.resume();
    this.ready = createStringNode(this.ctx).then((node) => {
      node.connect(this.ctx.destination);
      node.port.onmessage = (e: MessageEvent<FromWorklet>) => {
        if (e.data.type === 'droning') this.droningNow = new Set(e.data.ids);
      };
      this.node = node;
      if (this.light) this.setLight(true);
      if (this.volume !== DEFAULT_VOLUME) this.setVolume(this.volume);
    });
    // Nobody is playing a hidden page: nothing may go on sounding there, least of all a drone.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') this.stop(80);
    });
    window.addEventListener('pagehide', () => this.stop(80));
  }

  private droningNow: ReadonlySet<number> = new Set();

  /** The strings (ids) whose drone is sounding now. */
  get droning(): ReadonlySet<number> {
    return this.droningNow;
  }

  /**
   * Call from later taps too: phones suspend the context when the tab is hidden (iPhone also: 'interrupted', by a
   * call or Siri). Refused outside a tap, or during the call: no error, the next tap tries again.
   */
  resume(): void {
    if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
  }

  get running(): boolean {
    return this.ctx.state === 'running' && this.node !== null;
  }

  private tapNode: MediaStreamAudioDestinationNode | null = null;

  /** Everything the player hears as a stream, for recording. Null until the sound is ready. */
  recordingStream(): MediaStream | null {
    if (!this.node) return null;
    if (!this.tapNode) {
      this.tapNode = this.ctx.createMediaStreamDestination();
      this.node.connect(this.tapNode);
    }
    return this.tapNode.stream;
  }

  /** Plays a flick in the string's style. A flick on a droning string stops the drone (player.ts). */
  play(note: Omit<NoteMessage, 'type'>): void {
    // While the sound is paused (a call), notes would pile up and all play at once afterwards.
    if (this.ctx.state !== 'running') return;
    this.send({ type: 'pluck', ...note });
  }

  /** A bow on a string: call it every frame while it moves (`speed` 0..1). The first call starts the note. */
  bow(bow: Omit<BowMessage, 'type'>): void {
    if (this.ctx.state !== 'running') return;
    this.send({ type: 'bow', ...bow });
  }

  /** The bow leaves the string. */
  bowEnd(stringId: number): void {
    this.send({ type: 'bowEnd', stringId });
  }

  private light = false;

  /** Cheaper sound for slow devices (the low tier). */
  setLight(on: boolean): void {
    this.light = on;
    this.send({ type: 'light', on });
  }

  private volume = DEFAULT_VOLUME;

  /** Volume of everything (recordings too), 0..1. */
  setVolume(volume: number): void {
    this.volume = volume;
    this.send({ type: 'master', gain: volumeGain(volume) });
  }

  /** Fades every sound (or one string's) out over `fadeMs`, with its notes to come and its drone: no click. */
  stop(fadeMs = 120, stringId?: number): void {
    const m: ToWorklet = stringId === undefined ? { type: 'stop', fadeMs } : { type: 'stop', fadeMs, stringId };
    this.send(m);
  }

  private send(m: ToWorklet): void {
    this.node?.port.postMessage(m);
  }
}
