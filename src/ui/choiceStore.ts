import { DEFAULT_STYLE, isStyleId, type StyleId } from '../model/styles';

/**
 * Remembers how the player chooses the instrument, on this device
 * (localStorage): the instrument picker (the default) or, under "Advanced:
 * choose instrument by finger", finger pairs. Every call is wrapped: blocked
 * storage just means the default. The playing style is remembered the same way.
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

export const STYLE_KEY = 'taut.style';

/** The playing style chosen last (Single if none, or if it is not one we know). */
export function loadStyle(): StyleId {
  try {
    const v = storage()?.getItem(STYLE_KEY);
    return isStyleId(v) ? v : DEFAULT_STYLE;
  } catch {
    return DEFAULT_STYLE;
  }
}

export function saveStyle(style: StyleId): void {
  try {
    storage()?.setItem(STYLE_KEY, style);
  } catch {
    // Not stored: it still applies until the page is closed.
  }
}
