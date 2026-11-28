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
  private pointer: number | null = null;
  private stroke: Point[] = [];
  private letters = '';

  constructor(private screen: HTMLCanvasElement, private unlock: () => void) {
    const ctx = screen.getContext('2d')!;
    const band = (top: number, bottom: number, colors: string[]) => {
      colors.forEach((color, i) => {
        const left = Math.round(i * screen.width / colors.length);
        ctx.fillStyle = color;
        ctx.fillRect(left, top, Math.round((i + 1) * screen.width / colors.length) - left, bottom - top);
      });
    };
    const split = Math.round(screen.height * 2 / 3), foot = Math.round(screen.height * .75);
    band(0, split, ['#bfbfbf', '#bfbf00', '#00bfbf', '#00bf00', '#bf00bf', '#bf0000', '#0000bf']);
    band(split, foot, ['#0000bf', '#131313', '#bf00bf', '#131313', '#00bfbf', '#131313', '#bfbfbf']);
    band(foot, screen.height, ['#002140', '#fff', '#31096a', '#131313', '#080808', '#141414', '#1d1d1d']);

    screen.addEventListener('pointerdown', event => {
      if (this.pointer !== null || event.button !== 0) return;
      this.pointer = event.pointerId;
      screen.focus({ preventScroll: true });
      screen.setPointerCapture(event.pointerId);
      this.stroke = [this.getPoint(event)];
    });
    screen.addEventListener('pointermove', event => {
      if (event.pointerId === this.pointer && this.stroke.length < 1000) this.stroke.push(this.getPoint(event));
    });
    screen.addEventListener('pointerup', event => {
      if (event.pointerId !== this.pointer) return;
      const letter = letterFor(this.stroke);
      this.pointer = null;
      this.stroke = [];
      if (letter) this.input(letter);
    });
    screen.addEventListener('lostpointercapture', () => { this.pointer = null; this.stroke = []; });
    screen.addEventListener('keydown', event => {
      if (event.ctrlKey || event.metaKey || event.altKey || (event.key.length !== 1 && event.key !== 'Enter')) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) this.input(event.key.toLowerCase());
    });
  }

  toggle(): void {
    this.pointer = null;
    this.stroke = [];
    this.letters = '';
    this.screen.hidden = !this.screen.hidden;
    if (!this.screen.hidden) this.screen.focus({ preventScroll: true });
  }

  private input(letter: string): void {
    this.letters = (this.letters + letter).slice(-3);
    if (this.letters === 'sci') this.unlock();
  }

  private getPoint(event: PointerEvent): Point {
    const rect = this.screen.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) * this.screen.width / rect.width,
      y: (event.clientY - rect.top) * this.screen.height / rect.height,
    };
  }
}
