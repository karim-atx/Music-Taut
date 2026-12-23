/** The start card's problem states: each says what is wrong and what to do on this device. */
import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { platformOf, problem, type Platform, type ProblemKind } from '../../src/ui/problems';

const SAFARI = 'Version/26.1 Mobile/15E148 Safari/604.1';
const UA = {
  iphone: `Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) ${SAFARI}`,
  iphoneChrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/143.0 Mobile/15E148 Safari/604.1',
  iphoneInApp: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [LinkedInApp]',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15',
  macChrome: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0 Safari/537.36',
  android: 'Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0 Mobile Safari/537.36',
  firefox: 'Mozilla/5.0 (Windows NT 10.0; rv:146.0) Gecko/20100101 Firefox/146.0',
};

describe('problems', () => {
  it('knows the devices whose steps differ', () => {
    expect(platformOf(UA.iphone, 5)).toBe('ios-safari');
    expect(platformOf(UA.iphoneChrome, 5)).toBe('ios-other');
    expect(platformOf(UA.iphoneInApp, 5)).toBe('ios-other');
    expect(platformOf(UA.mac, 0)).toBe('mac-safari');
    // An iPad says it is a Mac.
    expect(platformOf(UA.mac, 5)).toBe('ios-safari');
    expect(platformOf(UA.macChrome, 0)).toBe('desktop');
    expect(platformOf(UA.android, 5)).toBe('android');
    expect(platformOf(UA.firefox, 0)).toBe('firefox');
  });

  it('every problem on every device has a title, words, and a picture that exists', () => {
    const kinds: ProblemKind[] = ['blocked', 'not-found', 'in-use', 'unsupported', 'other', 'stopped', 'tracker', 'browser'];
    const platforms: Platform[] = ['ios-safari', 'ios-other', 'android', 'mac-safari', 'firefox', 'desktop'];
    for (const k of kinds)
      for (const p of platforms) {
        const x = problem(k, p, 'Detail.');
        expect(x.title.length, k).toBeLessThan(34);
        expect(x.text, k).not.toBe('');
        expect(existsSync(`public/illustrations/${x.picture}.webp`), x.picture).toBe(true);
      }
    expect(problem('blocked', 'ios-safari').steps.join(' ')).toContain('Website Settings');
    expect(problem('blocked', 'desktop').steps.join(' ')).not.toContain('Website Settings');
  });
});
