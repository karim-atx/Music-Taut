/**
 * Audio engine: one AudioContext and the string-synthesis worklet.
 *
 * Browsers only allow sound after a tap, so the context is created inside the
 * Start button's click handler. On iPhone, the audio session is set to
 * "playback" first, so Taut plays even with the silent switch on
 * (PLAN.md, Phones and tablets).
 */
import workletUrl from './string.worklet.ts?worker&url';
import type { NoteMessage, ToWorklet, WorkletOptions } from './protocol';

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
      this.node = node;
    });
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

  play(note: Omit<NoteMessage, 'type'>): void {
    this.send({ type: 'pluck', ...note });
  }

  /** Fades every sound (or one string's) out over `fadeMs`: no click. */
  stop(fadeMs = 120, stringId?: number): void {
    const m: ToWorklet = stringId === undefined ? { type: 'stop', fadeMs } : { type: 'stop', fadeMs, stringId };
    this.send(m);
  }

  private send(m: ToWorklet): void {
    this.node?.port.postMessage(m);
  }
}
