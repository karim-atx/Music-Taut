/**
 * Runs a test file's tests with a tracking profile (profiles.ts), restoring
 * the app's default (`tuned`) after each test. For tests of a mechanism that
 * the tuned configuration leaves off (they test the mechanism itself).
 */
import { afterEach, beforeEach } from 'vitest';
import { PROFILES, applyProfile, type ProfileName } from '../../src/tracking/profiles';

export function useProfile(name: ProfileName): void {
  beforeEach(() => applyProfile(PROFILES[name]));
  afterEach(() => applyProfile(PROFILES.tuned));
}
