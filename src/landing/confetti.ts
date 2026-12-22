/** A burst of Memphis shapes from wherever a string is plucked. */
const COLOURS = ['#3D5AFE', '#FF6B5B', '#FFC93C', '#22C3A6', '#9B7BFF', '#FF8FB8', '#FFF4E2'];
const INK = '#1D1B3A';

interface Bit { x: number; y: number; vx: number; vy: number; r: number; vr: number; s: number; kind: number; fill: string; life: number }

export class Confetti {
  private bits: Bit[] = [];
  private readonly g: CanvasRenderingContext2D;
  constructor(private readonly canvas: HTMLCanvasElement) {
    this.g = canvas.getContext('2d')!;
  }
  resize(w: number, h: number, dpr: number): void {
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.g.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  burst(x: number, y: number, strength: number): void {
    const n = Math.round(4 + strength * 9);
    for (let i = 0; i < n; i++) {
      const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.4;
      const v = (180 + Math.random() * 320) * (0.5 + strength * 0.6);
      this.bits.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: Math.random() * 6, vr: (Math.random() - 0.5) * 9, s: 7 + Math.random() * 8, kind: i % 4, fill: COLOURS[Math.floor(Math.random() * COLOURS.length)]!, life: 1.5 });
    }
    if (this.bits.length > 90) this.bits.splice(0, this.bits.length - 90);
  }
  draw(dt: number, w: number, h: number): void {
    const g = this.g;
    g.clearRect(0, 0, w, h);
    g.strokeStyle = INK;
    g.lineWidth = 2.5;
    g.lineJoin = g.lineCap = 'round';
    this.bits = this.bits.filter((b) => (b.life -= dt) > 0 && b.y < h + 30);
    for (const b of this.bits) {
      b.vy += 760 * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.r += b.vr * dt;
      g.save();
      g.globalAlpha = Math.min(1, b.life * 3);
      g.translate(b.x, b.y);
      g.rotate(b.r);
      g.fillStyle = b.fill;
      g.beginPath();
      if (b.kind === 0) g.arc(0, 0, b.s * 0.7, 0, 7);
      else if (b.kind === 1) { g.moveTo(0, -b.s); g.lineTo(b.s, b.s * 0.8); g.lineTo(-b.s, b.s * 0.8); g.closePath(); }
      else if (b.kind === 2) g.roundRect(-b.s, -b.s * 0.38, b.s * 2, b.s * 0.76, b.s * 0.38);
      else g.arc(0, 0, b.s, 0, Math.PI);
      if (b.kind === 3) g.closePath();
      g.fill();
      g.stroke();
      g.restore();
    }
  }
}
