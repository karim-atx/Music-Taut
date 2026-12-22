/**
 * Test recordings are stored gzip-compressed (`.json.gz`; Round 2b, to keep
 * the repository small). Every test and script reads them through here, so a
 * plain `.json` (a fresh download) works too.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { parseRecording, type LandmarkRecording } from '../../src/dev/recordingFormat';

export const FIXTURES = new URL('../fixtures/', import.meta.url).pathname;

/** The text of a recording file, `.json` or `.json.gz`. */
export function readRecordingText(path: string): string {
  const buf = readFileSync(path);
  return path.endsWith('.gz') ? gunzipSync(buf).toString('utf8') : buf.toString('utf8');
}

/** A recording file (`.json` or `.json.gz`, any path; `~` is not expanded). */
export function loadRecordingFile(path: string): LandmarkRecording {
  return parseRecording(JSON.parse(readRecordingText(path)));
}

/** The path of fixture `name` (e.g. `recordings/still`, `pinch-test/phone-2`): `.json.gz`, else `.json`. */
export function fixturePath(name: string): string {
  const base = join(FIXTURES, name.replace(/\.json(\.gz)?$/, ''));
  if (existsSync(`${base}.json.gz`)) return `${base}.json.gz`;
  if (existsSync(`${base}.json`)) return `${base}.json`;
  throw new Error(`No fixture ${name} (.json.gz or .json) in tests/fixtures/`);
}

export const fixtureText = (name: string): string => readRecordingText(fixturePath(name));
export const loadFixture = (name: string): LandmarkRecording => parseRecording(JSON.parse(fixtureText(name)));
export const hasFixture = (name: string): boolean => {
  try {
    fixturePath(name);
    return true;
  } catch {
    return false;
  }
};

/** Recording files in a fixtures folder (`.json` and `.json.gz`), as full paths; none if the folder is missing. */
export function fixtureFiles(dir: string): string[] {
  const d = join(FIXTURES, dir);
  return existsSync(d) ? readdirSync(d).filter((f) => /\.json(\.gz)?$/.test(f)).sort().map((f) => join(d, f)) : [];
}

/** Fixture names in a folder, without extension (e.g. `still`). */
export const fixtureNames = (dir: string): string[] => fixtureFiles(dir).map((f) => f.split('/').pop()!.replace(/\.json(\.gz)?$/, ''));
