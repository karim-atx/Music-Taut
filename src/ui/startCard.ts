/** The start card: the welcome, or what is wrong and what to do about it (problems.ts). Play by touch is always there. */
import { platformOf, problem, type ProblemKind } from './problems';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export class StartCard {
  readonly start = $<HTMLButtonElement>('start-button');
  readonly touch = $<HTMLButtonElement>('touch-button');
  private readonly card = $('start-card');
  private readonly title = $('start-title');
  private readonly welcome = $('start-welcome');
  private readonly picture = $<HTMLImageElement>('start-picture');
  private readonly error = $('start-error');
  private readonly welcomeTitle = this.title.textContent ?? '';

  set hidden(hidden: boolean) {
    this.card.hidden = hidden;
  }

  /** The camera and hand tracking are being started. */
  starting(): void {
    this.ready();
    this.start.disabled = true;
    this.start.textContent = 'Starting…';
  }

  /** The welcome, ready to start. */
  ready(): void {
    this.show(this.welcomeTitle, 'welcome-hero', false, false);
    this.start.disabled = false;
    this.start.textContent = 'Start camera';
  }

  /** `button`: what the camera button says now. */
  problem(kind: ProblemKind, detail = '', button = 'Try again'): void {
    const p = problem(kind, platformOf(navigator.userAgent, navigator.maxTouchPoints), detail);
    // A camera that only stopped can start again: that stays the main button. Otherwise playing by touch is.
    this.show(p.title, p.picture, true, kind !== 'stopped');
    this.error.textContent = p.text;
    $('start-steps').replaceChildren(
      ...p.steps.map((s) => {
        const li = document.createElement('li');
        li.textContent = s;
        return li;
      }),
    );
    $('start-steps').hidden = p.steps.length === 0;
    this.start.disabled = false;
    this.start.textContent = button;
  }

  private show(title: string, picture: string, wrong: boolean, touchFirst: boolean): void {
    this.title.textContent = title;
    this.picture.src = `${import.meta.env.BASE_URL}illustrations/${picture}.webp`;
    this.card.classList.toggle('wrong', wrong);
    this.card.classList.toggle('hero', picture === 'welcome-hero');
    this.welcome.hidden = wrong;
    $('start-problem').hidden = !wrong;
    this.touch.classList.toggle('primary', touchFirst);
    this.start.classList.toggle('primary', !touchFirst);
    this.card.scrollTop = 0;
  }
}
