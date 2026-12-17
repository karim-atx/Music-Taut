import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  RecordingError,
  frameIndexAt,
  localIsoString,
  parseRecording,
  recordingFileName,
} from '../../src/dev/recordingFormat';

const fixture = JSON.parse(
  readFileSync(new URL('../fixtures/synthetic-two-hands.json', import.meta.url), 'utf8'),
) as unknown;

describe('parseRecording', () => {
  it('reads the synthetic two-hand fixture', () => {
    const rec = parseRecording(fixture);
    expect(rec.source).toEqual({ width: 1280, height: 720, mirrored: true, frameRate: 30 });
    expect(rec.frames).toHaveLength(15);
    const first = rec.frames[0]!;
    expect(first.t).toBe(0);
    expect(first.hands).toHaveLength(2);
    expect(first.hands[0]!.landmarks).toHaveLength(21);
    expect(first.hands[0]!.worldLandmarks).toHaveLength(21);
    expect(first.hands[1]!.handedness).toEqual({ label: 'Right', score: 0.98 });
  });

  it('rejects files that are not Taut recordings', () => {
    expect(() => parseRecording({ hello: 'world' })).toThrow(RecordingError);
    expect(() => parseRecording(null)).toThrow(RecordingError);
  });

  it('rejects a hand with the wrong number of points', () => {
    const bad = structuredClone(fixture) as { frames: { hands: { landmarks: unknown[] }[] }[] };
    bad.frames[0]!.hands[0]!.landmarks.pop();
    expect(() => parseRecording(bad)).toThrow(/expected 21 points/);
  });

  it('rejects timestamps that go backwards', () => {
    const bad = structuredClone(fixture) as { frames: { t: number }[] };
    bad.frames[2]!.t = 0;
    expect(() => parseRecording(bad)).toThrow(/goes backwards/);
  });

  it('requires the mirrored flag', () => {
    const bad = structuredClone(fixture) as { source: { mirrored?: boolean } };
    delete bad.source.mirrored;
    expect(() => parseRecording(bad)).toThrow(/mirrored/);
  });

  it('keeps the detection delegate and thread, and drops unknown values', () => {
    const withInfo = structuredClone(fixture) as { source: Record<string, unknown> };
    withInfo.source.delegate = 'GPU';
    withInfo.source.thread = 'worker';
    expect(parseRecording(withInfo).source).toEqual({
      width: 1280,
      height: 720,
      mirrored: true,
      frameRate: 30,
      delegate: 'GPU',
      thread: 'worker',
    });
    withInfo.source.delegate = 'TPU';
    withInfo.source.thread = 42;
    const src = parseRecording(withInfo).source;
    expect(src.delegate).toBeUndefined();
    expect(src.thread).toBeUndefined();
  });
});

describe('recordingFileName', () => {
  it('uses local date and time to the minute', () => {
    expect(recordingFileName(new Date(2026, 11, 17, 2, 15, 59))).toBe('taut-recording-2026-12-17-0215.json');
    expect(recordingFileName(new Date(2027, 0, 5, 23, 4))).toBe('taut-recording-2027-01-05-2304.json');
  });
});

describe('localIsoString', () => {
  it('has a date, a time and a UTC offset', () => {
    expect(localIsoString(new Date(2026, 11, 17, 2, 15, 4))).toMatch(/^2026-12-17T02:15:04[+-]\d\d:\d\d$/);
  });
});

describe('frameIndexAt', () => {
  const frames = [{ t: 0, hands: [] }, { t: 33, hands: [] }, { t: 66, hands: [] }];
  it('finds the frame showing at a given time', () => {
    expect(frameIndexAt(frames, -1)).toBe(-1);
    expect(frameIndexAt(frames, 0)).toBe(0);
    expect(frameIndexAt(frames, 32.9)).toBe(0);
    expect(frameIndexAt(frames, 33)).toBe(1);
    expect(frameIndexAt(frames, 1000)).toBe(2);
    expect(frameIndexAt([], 10)).toBe(-1);
  });
});
