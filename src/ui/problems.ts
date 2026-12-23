/**
 * What the start card says when play cannot start: what is wrong, in a few words, and what to do next on this device.
 * Pure (tests/unit/problems.test.ts).
 */
import type { CameraErrorKind } from '../camera';

export type ProblemKind = CameraErrorKind | 'stopped' | 'tracker' | 'browser';

export interface Problem {
  title: string;
  text: string;
  /** What to do, in order. */
  steps: string[];
  /** In public/illustrations. */
  picture: string;
}

export type Platform = 'ios-safari' | 'ios-other' | 'android' | 'mac-safari' | 'firefox' | 'desktop';

export function platformOf(userAgent: string, maxTouchPoints: number): Platform {
  // An iPad says it is a Mac, but no Mac has a touch screen.
  if (/iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1))
    return /CriOS|FxiOS|EdgiOS|OPiOS/.test(userAgent) || !/Safari\//.test(userAgent) ? 'ios-other' : 'ios-safari';
  if (/Android/.test(userAgent)) return 'android';
  if (/Firefox\//.test(userAgent)) return 'firefox';
  if (/Macintosh/.test(userAgent) && /Safari\//.test(userAgent) && !/Chrome\//.test(userAgent)) return 'mac-safari';
  return 'desktop';
}

const ALLOW: Record<Platform, string[]> = {
  'ios-safari': ['Tap the page icon at the end of the address bar, then ••• or Website Settings.', 'Set Camera to Allow.', 'Come back here and press Try again.'],
  'ios-other': ['Open the iPhone’s Settings app and find this browser under Apps.', 'Turn on Camera.', 'Come back and press Try again. If there is no such switch, open this page in Safari.'],
  android: ['Tap the icon beside the address, then Permissions.', 'Allow the camera.', 'Press Try again. If you opened this inside another app, open it in Chrome instead.'],
  'mac-safari': ['In the menu bar choose Safari, then Settings for This Website.', 'Set Camera to Allow.', 'Press Try again.'],
  firefox: ['Click the crossed-out camera beside the address and remove the block.', 'Press Try again and allow the camera.'],
  desktop: ['Click the icon beside the address and allow the camera.', 'Press Try again.'],
};

const phone = (p: Platform) => p === 'ios-safari' || p === 'ios-other' || p === 'android';

/** `detail`: the message that came with it, shown where Taut has nothing better to say. */
export function problem(kind: ProblemKind, platform: Platform, detail = ''): Problem {
  const camera = 'problem-camera-blocked';
  switch (kind) {
    case 'blocked':
      return { title: 'Let Taut see your hands', text: 'Camera access is blocked for this page.', steps: ALLOW[platform], picture: camera };
    case 'not-found':
      return {
        title: 'Taut can’t find a camera',
        text: 'No camera found on this device.',
        steps: phone(platform) ? ['Restart the browser, then press Try again.'] : ['Plug in a webcam, or open the cover over your laptop’s camera.', 'Press Try again.'],
        picture: camera,
      };
    case 'in-use':
      return { title: 'The camera is busy', text: 'Another app or tab is using it.', steps: ['Close video calls and other apps that use the camera.', 'Press Try again.'], picture: camera };
    case 'stopped':
      return { title: 'The camera stopped', text: 'The camera stopped. It may have been unplugged, or taken by another app. Your strings are still here.', steps: [], picture: camera };
    case 'tracker':
      return { title: 'Hand tracking didn’t load', text: detail, steps: ['Check your internet connection.', 'Press Try again, or reload the page.'], picture: 'welcome-hero' };
    case 'unsupported':
      return {
        title: 'This browser has no camera',
        text: detail,
        steps: phone(platform) ? ['If you opened this inside another app, open it in Safari or Chrome instead.'] : [],
        picture: camera,
      };
    case 'browser':
      return { title: 'This browser can’t follow hands', text: detail, steps: [], picture: 'welcome-hero' };
    case 'other':
      return { title: 'The camera didn’t start', text: detail, steps: ['Close other apps that use the camera, then press Try again.'], picture: camera };
  }
}
