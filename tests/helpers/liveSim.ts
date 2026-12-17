/**
 * Plays a recording through the app's pipeline the way main.ts does live,
 * with the decision log on: frames arrive with their own (camera) times,
 * the screen asks for the hands to draw at a later time between frames (the
 * detection delay), player actions happen between frames, and the recorder
 * saves frames, decisions and actions. Returns the saved recording after a
 * JSON round trip, ready for `replayDecisions` (dev/decisionLog.ts).
 */
import { decisionOf } from '../../src/dev/decisionLog';
import { LandmarkRecorder } from '../../src/dev/recorder';
import { parseRecording, type LandmarkRecording } from '../../src/dev/recordingFormat';
import { PlayPipeline, type PlayAction } from '../../src/gestures/pipeline';
import type { ScreenInfo } from '../../src/tracking/space';

export interface LiveSimOptions {
  /** Actions after given frames (index of the frame they follow). */
  actions?: { afterFrame: number; action: PlayAction }[];
  /** The screen draws the hands this long after each frame's time, ms (live: the detection delay). */
  drawLagMs?: number;
  /** Performance time when the log starts (live times are large numbers). */
  origin?: number;
  screen?: ScreenInfo | null;
  /** Actions before the first frame (calibration, picker). */
  initial?: PlayAction[];
}

export function simulateLive(rec: LandmarkRecording, opts: LiveSimOptions = {}): LandmarkRecording {
  const origin = opts.origin ?? 123456.789;
  const lag = opts.drawLagMs ?? 70;
  const screen = opts.screen === undefined ? { width: 1600, height: 1000, margin: 20 } : opts.screen;
  let size = { width: rec.source.width, height: rec.source.height };
  const p = new PlayPipeline(() => size);
  const recorder = new LandmarkRecorder();
  const pt = (now: number) => now - origin;
  recorder.start(rec.source, origin, new Date(2026, 11, 17, 12, 0), { settings: { sim: true } });
  for (const a of opts.initial ?? []) {
    p.act(a, pt(origin));
    recorder.addAction(a, origin);
  }
  rec.frames.forEach((f, i) => {
    const now = origin + f.t + 0.123;
    if (f.size) size = { ...f.size };
    const out = p.frame({ t: pt(now), hands: f.hands, poses: f.poses ?? null, size, mirrored: rec.source.mirrored, screen });
    recorder.add(f.hands, now, f.detectionMs, f.poses ?? null, { size, screen, decision: decisionOf(p, out) });
    // The screen draws later (main.ts draw loop); this must not change any decision.
    p.persistence.view(pt(now + lag));
    p.persistence.view(pt(now + lag + 16.7));
    for (const a of opts.actions ?? []) {
      if (a.afterFrame !== i) continue;
      const at = now + lag + 5;
      p.act(a.action, pt(at));
      recorder.addAction(a.action, at);
    }
  });
  const saved = recorder.stop()!.recording;
  return parseRecording(JSON.parse(JSON.stringify(saved)));
}
