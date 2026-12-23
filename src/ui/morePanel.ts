/** The "More controls" panel by the playing controls: opens with its button, closes on Escape or a tap elsewhere. */
export class MorePanel {
  constructor(
    private readonly button: HTMLButtonElement,
    private readonly panel: HTMLElement,
    /** Only one popover at a time: closes the others. */
    private readonly onOpen: () => void = () => {},
  ) {
    button.addEventListener('click', () => this.setOpen(!!panel.hidden));
    document.addEventListener('pointerdown', (e) => {
      const t = e.target as Node;
      if (!panel.hidden && !panel.contains(t) && !button.contains(t)) this.setOpen(false);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || panel.hidden) return;
      this.setOpen(false);
      button.focus();
    });
  }

  setOpen(open: boolean): void {
    if (open) this.onOpen();
    this.panel.hidden = !open;
    this.button.setAttribute('aria-expanded', String(open));
  }
}
