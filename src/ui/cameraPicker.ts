/** "Camera" in the More panel: a list to switch cameras while playing; shown only when there is more than one. */
import { listCameras, type CameraChoice } from '../camera';

export class CameraPicker {
  private cameras: CameraChoice[] = [];
  private current: string | null = null;
  private live = false;

  constructor(
    private readonly row: HTMLElement,
    private readonly select: HTMLSelectElement,
    onPick: (deviceId: string) => void,
  ) {
    select.addEventListener('change', () => onPick(select.value));
    // A webcam plugged in or pulled out.
    navigator.mediaDevices?.addEventListener?.('devicechange', () => void this.refresh());
  }

  /** The camera in use now, or null when none is. */
  async show(current: string | null, live: boolean): Promise<void> {
    this.current = current;
    this.live = live;
    if (live) await this.refresh();
    this.render();
  }

  /** While switching, or while a recording needs one camera all through. */
  setBusy(busy: boolean): void {
    if (this.select.disabled !== busy) this.select.disabled = busy;
  }

  private async refresh(): Promise<void> {
    if (!this.live) return;
    this.cameras = await listCameras();
    this.render();
  }

  private render(): void {
    this.row.hidden = !this.live || this.cameras.length < 2;
    this.select.replaceChildren(...this.cameras.map((c) => new Option(c.name, c.id, false, c.id === this.current)));
  }
}
