/**
 * Remembers how the player chooses the instrument, on this device
 * (localStorage): the instrument picker (the default) or, under "Advanced:
 * choose instrument by finger", finger pairs. Every call is wrapped: blocked
 * storage just means the default.
 */
export const FINGER_MODE_KEY = 'taut.fingerMode';

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** True when the player chose finger pairs ("Advanced: choose instrument by finger"). */
export function loadFingerMode(): boolean {
  try {
    return storage()?.getItem(FINGER_MODE_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveFingerMode(on: boolean): void {
  try {
    if (on) storage()?.setItem(FINGER_MODE_KEY, '1');
    else storage()?.removeItem(FINGER_MODE_KEY);
  } catch {
    // Not stored: it still applies until the page is closed.
  }
}
