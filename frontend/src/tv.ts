type Point = { x: number; y: number };

const curves: Record<'s' | 'c', Point[]> = {
  s: [[.92,.14],[.72,.03],[.40,.01],[.15,.12],[.10,.27],[.22,.4],[.51,.49],[.77,.57],[.91,.70],[.88,.85],[.65,.98],[.34,.99],[.09,.88]]
    .map(([x, y]) => ({ x, y })),
  c: [[.92,.12],[.69,.03],[.39,.04],[.17,.2],[.08,.41],[.08,.59],[.19,.81],[.41,.97],[.70,.97],[.93,.87]]
    .map(([x, y]) => ({ x, y })),
};

function normalize(points: Point[]): Point[] {
  const minX = Math.min(...points.map(p => p.x));
  const minY = Math.min(...points.map(p => p.y));
  const width = Math.max(1e-5, Math.max(...points.map(p => p.x)) - minX);
  const height = Math.max(1e-5, Math.max(...points.map(p => p.y)) - minY);
  const scaled = points.map(p => ({ x: (p.x - minX) / width, y: (p.y - minY) / height }));
  const lengths = [0];
  for (let i = 1; i < scaled.length; i++) {
    lengths.push(lengths[i - 1] + Math.hypot(scaled[i].x - scaled[i - 1].x, scaled[i].y - scaled[i - 1].y));
  }
  let segment = 1;
  return Array.from({ length: 32 }, (_, i) => {
    const distance = i * lengths[lengths.length - 1] / 31;
    while (segment < lengths.length - 1 && lengths[segment] < distance) segment++;
    const fraction = (distance - lengths[segment - 1]) / Math.max(1e-5, lengths[segment] - lengths[segment - 1]);
    const a = scaled[segment - 1], b = scaled[segment];
    return { x: a.x + (b.x - a.x) * fraction, y: a.y + (b.y - a.y) * fraction };
  });
}

function letterFor(stroke: Point[]): string {
  if (stroke.length < 4) return '';
  const width = Math.max(...stroke.map(p => p.x)) - Math.min(...stroke.map(p => p.x));
  const height = Math.max(...stroke.map(p => p.y)) - Math.min(...stroke.map(p => p.y));
  if (height < 30) return '';
  if (width < height * .33 && Math.abs(stroke.at(-1)!.y - stroke[0].y) > height * .72) return 'i';
  if (width < height * .28 || width > height * 1.7) return '';
  const actual = normalize(stroke);
  const distance = (reference: Point[]) => actual.reduce((sum, p, i) => sum + Math.hypot(p.x - reference[i].x, p.y - reference[i].y), 0) / actual.length;
  const s = normalize(curves.s), c = normalize(curves.c);
  const sError = Math.min(distance(s), distance([...s].reverse()));
  const cError = Math.min(distance(c), distance([...c].reverse()));
  return Math.min(sError, cError) < .25 ? (sError < cError ? 's' : 'c') : '';
}

export class Television {
  private readonly context: CanvasRenderingContext2D;
  private pointer: number | null = null;
  private stroke: Point[] = [];
  private letters = '';
  private checking = false;
  private solved = false;
  private pending = false;

  constructor(private dialog: HTMLDialogElement, private screen: HTMLCanvasElement, private status: HTMLElement, private unlock: () => Promise<void>) {
    this.context = screen.getContext('2d')!;
    screen.addEventListener('pointerdown', event => {
      if (this.solved || this.pointer !== null) return;
      this.pointer = event.pointerId;
      screen.setPointerCapture(event.pointerId);
      this.stroke = [this.getPoint(event)];
      this.draw();
    });
    screen.addEventListener('pointermove', event => {
      if (event.pointerId !== this.pointer || this.stroke.length >= 1000) return;
      this.stroke.push(this.getPoint(event));
      this.draw();
    });
    screen.addEventListener('pointerup', event => {
      if (event.pointerId !== this.pointer) return;
      this.pointer = null;
      const letter = letterFor(this.stroke);
      this.stroke = [];
      if (letter) this.tune(letter);
      this.draw();
    });
    screen.addEventListener('pointercancel', () => {
      this.pointer = null;
      this.stroke = [];
      this.draw();
    });
    screen.addEventListener('keydown', event => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.key.length !== 1) return;
      if (!/^[a-z]$/i.test(event.key)) return;
      event.preventDefault();
      this.tune(event.key.toLowerCase());
    });
  }

  open(): void {
    if (!this.dialog.open) this.dialog.showModal();
    this.screen.focus();
    this.draw();
  }

  setUnlockTime(seconds: number): void {
    const unlocked = seconds > 0;
    const changed = unlocked !== this.solved;
    this.solved = unlocked;
    if (unlocked) {
      this.pending = false;
      const message = `Joana disponível por ${seconds} s. Comece a partida antes que o tempo acabe.`;
      if (this.status.textContent !== message) this.status.textContent = message;
    } else if (changed) {
      this.letters = '';
      this.status.textContent = 'O tempo acabou. Você pode sintonizar a TV novamente.';
    }
    if (changed) this.draw();
  }

  retry(): void {
    if (this.pending) void this.check();
  }

  private tune(letter: string): void {
    if (this.solved || this.checking) return;
    this.letters = (this.letters + letter).slice(-3);
    if (this.letters === 'sci') {
      this.pending = true;
      void this.check();
    }
    this.draw();
  }

  private async check(): Promise<void> {
    if (this.checking) return;
    this.checking = true;
    try {
      await this.unlock();
    } finally {
      this.checking = false;
      this.draw();
    }
  }

  private getPoint(event: PointerEvent): Point {
    const rect = this.screen.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) * this.screen.width / rect.width,
      y: (event.clientY - rect.top) * this.screen.height / rect.height,
    };
  }

  private draw(): void {
    const ctx = this.context;
    const { width, height } = this.screen;
    const tint = ctx.createRadialGradient(width / 2, height / 2, 10, width / 2, height / 2, width * .58);
    tint.addColorStop(0, this.solved ? '#70242e' : '#295344');
    tint.addColorStop(1, '#0b1c19');
    ctx.fillStyle = tint;
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = '#0003';
    for (let y = 0; y < height; y += 4) ctx.fillRect(0, y, width, 1);
    ctx.strokeStyle = '#b9ceb34d';
    ctx.strokeRect(17, 17, width - 34, height - 34);
    ctx.fillStyle = this.solved ? '#ffe6d3' : '#a7c4ab';
    ctx.textAlign = 'center';
    ctx.font = '22px monospace';
    ctx.fillText(this.solved ? 'JOANA DESBLOQUEADA' : 'SEM SINAL', width / 2, height / 2 - 8);
    if (this.letters && !this.solved) {
      ctx.font = '18px monospace';
      ctx.fillText(this.letters.toUpperCase().split('').join('  '), width / 2, height - 37);
    }
    if (this.stroke.length > 1) {
      ctx.strokeStyle = '#e5e7bc';
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      this.stroke.forEach(p => ctx.lineTo(p.x, p.y));
      ctx.stroke();
    }
  }
}
