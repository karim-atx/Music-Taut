/**
 * Settings, by the playing controls: one panel that opens with its button and closes with its cross, Escape or a tap
 * elsewhere. It shows and remembers the choices (choiceStore.ts); what each one does is up to the app (`SettingsHost`).
 */
import type { ScaleId, Tuning } from '../model/pitch';
import { octaveChoice, scaleChoice, themeChoice, volumeChoice, type ThemeChoice } from './choiceStore';
import { chooseTheme } from './theme';

/** Plain names for the scales, and what each is like. */
export const SCALE_NAMES: Record<ScaleId, { name: string; hint: string }> = {
  pentatonic: { name: 'Easy', hint: 'Five notes that always sound good together (pentatonic).' },
  major: { name: 'Bright', hint: 'Seven notes with a happy sound (major).' },
  minor: { name: 'Moody', hint: 'Seven notes with a darker sound (minor).' },
  chromatic: { name: 'Every note', hint: 'All twelve notes. The most freedom, and the easiest to play off-key.' },
};

export interface SettingsHost {
  /** Only one popover at a time: closes the others. */
  opened(): void;
  volume(v: number): void;
  tuning(t: Tuning): void;
  handLines(on: boolean): void;
  handTools(on: boolean): void;
  fingerMode(on: boolean): void;
  /** Teach Taut your pinch. */
  calibrate(): void;
  resetCalibration(): void;
  guide(): void;
  useCamera(): void;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export class Settings {
  readonly button = $<HTMLButtonElement>('settings-button');
  private readonly panel = $('settings-panel');
  private readonly handLines = $<HTMLInputElement>('hand-lines-switch');
  private readonly handTools = $<HTMLInputElement>('hand-tools-switch');
  private readonly fingerMode = $<HTMLInputElement>('finger-mode-switch');
  readonly tuning: Tuning = { scale: scaleChoice.load(), octave: octaveChoice.load() };

  constructor(private readonly host: SettingsHost) {
    this.button.addEventListener('click', () => this.setOpen(!!this.panel.hidden));
    $('settings-close').addEventListener('click', () => this.dismiss());
    document.addEventListener('pointerdown', (e) => {
      const t = e.target as Node;
      if (this.isOpen && !this.panel.contains(t) && !this.button.contains(t)) this.setOpen(false);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.isOpen) this.dismiss();
    });

    this.radios('theme', themeChoice.load(), (v) => chooseTheme(v as ThemeChoice));
    this.radios('octave', String(this.tuning.octave), (v) => {
      this.tuning.octave = Number(v);
      octaveChoice.save(this.tuning.octave);
      host.tuning(this.tuning);
    });
    this.scale();
    this.volume();

    this.handLines.addEventListener('change', () => host.handLines(this.handLines.checked));
    this.handTools.addEventListener('change', () => host.handTools(this.handTools.checked));
    this.fingerMode.addEventListener('change', () => host.fingerMode(this.fingerMode.checked));
    this.closing('calibrate-button', () => host.calibrate());
    $('reset-calibration-button').addEventListener('click', () => {
      host.resetCalibration();
      // The button has gone with what it reset.
      $('calibrate-button').focus({ preventScroll: true });
    });
    this.closing('guide-button', () => host.guide());
    this.closing('use-camera-button', () => host.useCamera());
    // `npm run dev` serves the landing page at /landing/, not one level up.
    if (import.meta.env.DEV) $<HTMLAnchorElement>('about-link').href = `${import.meta.env.BASE_URL}landing/`;
  }

  get isOpen(): boolean {
    return !this.panel.hidden;
  }

  setOpen(open: boolean): void {
    if (open) this.host.opened();
    this.panel.hidden = !open;
    this.button.setAttribute('aria-expanded', String(open));
  }

  /** Shows the settings that can change elsewhere too. `touch`: played by touch, so nothing about hands. */
  show(s: { handLines: boolean; handTools: boolean; fingerMode: boolean; calibrated: boolean; live: boolean; touch: boolean }): void {
    this.handLines.checked = s.handLines;
    this.handTools.checked = s.handTools;
    this.fingerMode.checked = s.fingerMode;
    $('hand-settings').hidden = s.touch;
    $('use-camera-button').hidden = !s.touch;
    $<HTMLButtonElement>('calibrate-button').disabled = !s.live;
    $('reset-calibration-button').hidden = !s.calibrated;
  }

  private dismiss(): void {
    this.setOpen(false);
    this.button.focus({ preventScroll: true });
  }

  /** A button that leaves the panel for something else on the screen. */
  private closing(id: string, act: () => void): void {
    $(id).addEventListener('click', () => {
      this.dismiss();
      act();
    });
  }

  private radios(name: string, value: string, change: (value: string) => void): void {
    for (const r of this.panel.querySelectorAll<HTMLInputElement>(`input[name="${name}"]`)) {
      r.checked = r.value === value;
      r.addEventListener('change', () => change(r.value));
    }
  }

  private scale(): void {
    const select = $<HTMLSelectElement>('scale-select');
    const hint = () => ($('scale-hint').textContent = SCALE_NAMES[this.tuning.scale].hint);
    select.replaceChildren(...(Object.keys(SCALE_NAMES) as ScaleId[]).map((id) => new Option(SCALE_NAMES[id].name, id, false, id === this.tuning.scale)));
    hint();
    select.addEventListener('change', () => {
      this.tuning.scale = select.value as ScaleId;
      scaleChoice.save(this.tuning.scale);
      hint();
      this.host.tuning(this.tuning);
    });
  }

  private volume(): void {
    const slider = $<HTMLInputElement>('volume-slider');
    const show = () => {
      const text = slider.value === '0' ? 'Off' : `${slider.value}%`;
      $('volume-value').textContent = text;
      slider.setAttribute('aria-valuetext', text);
      slider.style.setProperty('--fill', `${slider.value}%`);
    };
    slider.value = String(Math.round(volumeChoice.load() * 100));
    show();
    slider.addEventListener('input', () => {
      show();
      this.host.volume(Number(slider.value) / 100);
    });
    slider.addEventListener('change', () => volumeChoice.save(Number(slider.value) / 100));
  }
}
