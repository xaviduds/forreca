import { cardKey, rankLabel, type Card, type Suit } from './types';

// One drawing source supplies both the WebGL texture and the accessible HTML
// hand. The artwork is local, deterministic, and needs no font/image download.
const WIDTH = 252;
const HEIGHT = 352;
const PAPER = '#fffdf6';
const INK = '#20211d';
const colors: Record<Suit, string> = { clubs: '#131c17', spades: '#131c17', hearts: '#a01925', diamonds: '#82550c' };
const canvases = new Map<string, HTMLCanvasElement>();
const urls = new Map<string, string>();
type Pip = { x: number; y: number; inverted: boolean };

/** Traditional French-deck pip layouts, with the lower half facing its reader. */
export function pipLayout(rank: number): Pip[] {
  const point = (x: number, y: number): Pip => ({ x, y, inverted: y > HEIGHT / 2 });
  const pair = (y: number) => [point(77, y), point(175, y)];
  switch (rank) {
    case 1: return [point(126, 176)];
    case 2: return [point(126, 77), point(126, 275)];
    case 3: return [point(126, 77), point(126, 176), point(126, 275)];
    case 4: return [...pair(77), ...pair(275)];
    case 5: return [...pair(77), point(126, 176), ...pair(275)];
    case 6: return [...pair(77), ...pair(176), ...pair(275)];
    case 7: return [...pair(77), point(126, 126.5), ...pair(176), ...pair(275)];
    case 8: return [...pair(77), point(126, 126.5), ...pair(176), point(126, 225.5), ...pair(275)];
    case 9: return [...pair(77), ...pair(143), point(126, 176), ...pair(209), ...pair(275)];
    case 10: return [...pair(77), point(126, 110), ...pair(143), ...pair(209), point(126, 242), ...pair(275)];
    default: return [];
  }
}

function path(ctx: CanvasRenderingContext2D, data: string, fill: string, stroke = INK, width = 1.1): void {
  const shape = new Path2D(data);
  ctx.fillStyle = fill;
  ctx.fill(shape);
  if (stroke && width) { ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.stroke(shape); }
}

function rounded(ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number): void {
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
}

function suit(ctx: CanvasRenderingContext2D, value: Suit, x: number, y: number, size: number, inverted = false, color = colors[value]): void {
  ctx.save();
  ctx.translate(x, y);
  if (inverted) ctx.rotate(Math.PI);
  ctx.scale(size, size);
  ctx.fillStyle = color;
  ctx.beginPath();
  if (value === 'diamonds') {
    ctx.moveTo(0, -.56); ctx.lineTo(.35, 0); ctx.lineTo(0, .56); ctx.lineTo(-.35, 0);
  } else if (value === 'hearts') {
    ctx.moveTo(0, .52);
    ctx.bezierCurveTo(-.10, .34, -.48, .12, -.48, -.17);
    ctx.bezierCurveTo(-.48, -.48, -.12, -.56, 0, -.30);
    ctx.bezierCurveTo(.12, -.56, .48, -.48, .48, -.17);
    ctx.bezierCurveTo(.48, .12, .10, .34, 0, .52);
  } else if (value === 'spades') {
    ctx.moveTo(0, -.55);
    ctx.bezierCurveTo(-.13, -.35, -.46, -.12, -.46, .14);
    ctx.bezierCurveTo(-.46, .42, -.13, .45, 0, .23);
    ctx.bezierCurveTo(.13, .45, .46, .42, .46, .14);
    ctx.bezierCurveTo(.46, -.12, .13, -.35, 0, -.55);
    ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.moveTo(-.16, .54); ctx.quadraticCurveTo(-.01, .39, -.025, .13);
    ctx.lineTo(.025, .13); ctx.quadraticCurveTo(.01, .39, .16, .54);
  } else {
    for (const [cx, cy] of [[0, -.28], [-.255, .07], [.255, .07]]) { ctx.moveTo(cx + .245, cy); ctx.arc(cx, cy, .245, 0, Math.PI * 2); }
    ctx.fill();
    ctx.beginPath(); ctx.moveTo(-.16, .54); ctx.quadraticCurveTo(.005, .36, -.03, .10);
    ctx.lineTo(.03, .10); ctx.quadraticCurveTo(-.005, .36, .16, .54);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function paper(ctx: CanvasRenderingContext2D): void {
  const tone = ctx.createLinearGradient(0, 0, WIDTH, HEIGHT);
  tone.addColorStop(0, '#fffffb'); tone.addColorStop(.48, PAPER); tone.addColorStop(1, '#f6f1e6');
  ctx.fillStyle = tone;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  let seed = 42719;
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  for (let i = 0; i < 1400; i++) {
    ctx.fillStyle = i % 3 ? '#fffdf62b' : '#75603d0b';
    ctx.fillRect(random() * WIDTH, random() * HEIGHT, .35 + random() * .55, .3 + random() * .5);
  }
  ctx.strokeStyle = '#82745235'; ctx.lineWidth = .7;
  rounded(ctx, .9, .9, WIDTH - 1.8, HEIGHT - 1.8, 8); ctx.stroke();
}

function corner(ctx: CanvasRenderingContext2D, card: Card): void {
  ctx.fillStyle = colors[card.suit];
  ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  ctx.font = `bold ${card.rank === 10 ? 37 : 42}px Georgia, 'Times New Roman', serif`;
  ctx.fillText(rankLabel(card.rank), 27, 41);
  suit(ctx, card.suit, 27, 62, 23);
}

function garment(ctx: CanvasRenderingContext2D, fill: string, second: string, royal: boolean): void {
  const robe = new Path2D('M-67 140L-63 112Q-61 101-36 93L-23 81L23 81L38 94Q61 103 64 112L68 140Z');
  ctx.fillStyle = fill; ctx.fill(robe); ctx.strokeStyle = INK; ctx.lineWidth = 1.25; ctx.stroke(robe);
  ctx.save(); ctx.clip(robe);
  ctx.strokeStyle = '#f6df982e'; ctx.lineWidth = 1;
  for (let i = -100; i < 110; i += 8) { ctx.beginPath(); ctx.moveTo(i, 86); ctx.lineTo(i + 45, 145); ctx.stroke(); }
  path(ctx, 'M-42 89L-10 140H17L-19 86Z', '#b28c48');
  path(ctx, 'M23 82L8 140H50L49 102Z', second);
  path(ctx, 'M-63 111L-47 102L-40 140H-67Z', second);
  ctx.strokeStyle = '#e8cf8d'; ctx.lineWidth = 2.6;
  ctx.beginPath(); ctx.moveTo(-39, 90); ctx.lineTo(-3, 140); ctx.moveTo(25, 86); ctx.lineTo(13, 140); ctx.stroke();
  for (let y = 104; y < 138; y += 11) {
    for (let x = 28; x < 51; x += 13) {
      path(ctx, `M${x} ${y - 3}l3 3-3 3-3-3Z`, '#d6b96c', '', 0);
    }
  }
  if (royal) {
    for (const x of [-55, -47, -39]) {
      ctx.fillStyle = '#e7ddbf'; ctx.beginPath(); ctx.ellipse(x, 121 + (x + 55) * .45, 3, 7, -.4, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = INK; ctx.fillRect(x, 120 + (x + 55) * .45, 1.2, 2);
    }
  }
  ctx.restore();
}

function courtHalf(ctx: CanvasRenderingContext2D, card: Card): void {
  const queen = card.rank === 12;
  const king = card.rank === 13;
  const warm = card.suit === 'hearts' || card.suit === 'diamonds';
  const robe = warm ? '#8e3431' : '#304d56';
  const contrast = warm ? '#345153' : '#923f35';
  const flesh = '#e4c49b';
  const gold = '#c09b50';
  ctx.save();
  ctx.translate(126, 37);
  garment(ctx, robe, contrast, king);
  // The tools are part of each distinct rank's silhouette, not letter labels.
  if (king) {
    path(ctx, 'M48 114L46 38L51 3L56 38L54 114Z', '#d9ded4');
    path(ctx, 'M46 38L51 3L51 112L48 112Z', '#f3eee1', '', 0);
    path(ctx, 'M36 85Q50 90 65 85L65 91Q49 95 36 91ZM47 92H55V122H47Z', gold);
    path(ctx, 'M45 123Q51 113 57 123L54 130H48Z', gold);
  } else if (queen) {
    ctx.strokeStyle = '#486449'; ctx.lineWidth = 2.2;
    ctx.beginPath(); ctx.moveTo(-46, 130); ctx.bezierCurveTo(-53, 104, -36, 80, -47, 51); ctx.stroke();
    path(ctx, 'M-47 97Q-65 79-65 96Q-62 107-48 107M-46 80Q-30 65-31 81Q-35 90-46 90', '#71805a');
    for (let i = 0; i < 6; i++) { ctx.save(); ctx.translate(-47, 46); ctx.rotate(i * Math.PI / 3); path(ctx, 'M0 0Q-12-6-6-14Q2-17 5-7Z', '#b44a40'); ctx.restore(); }
    ctx.fillStyle = gold; ctx.beginPath(); ctx.arc(-47, 46, 4.5, 0, Math.PI * 2); ctx.fill();
  } else {
    path(ctx, 'M-51 140L-48 9L-44 9L-47 140Z', '#b59a65');
    path(ctx, 'M-48 8L-46-3L-42 8L-43 43L-49 43Z', '#b7c4bc');
    path(ctx, 'M-47 17Q-64 21-65 42Q-57 34-47 37L-43 30Z', '#c6d0c5');
    path(ctx, 'M-47 21L-34 15L-36 25L-45 30Z', '#c6d0c5');
  }
  // Hair and neck are drawn before the face, giving the three courts depth.
  if (queen) {
    path(ctx, 'M-17 26Q-35 43-28 73L-35 95Q-22 103-12 88L12 88Q28 102 34 94L25 67Q32 41 16 26Z', '#765035');
    for (const side of [-1, 1]) {
      ctx.strokeStyle = '#c39a57'; ctx.lineWidth = 1.7;
      ctx.beginPath(); ctx.moveTo(side * 22, 38); ctx.bezierCurveTo(side * 12, 64, side * 34, 72, side * 19, 92); ctx.stroke();
    }
  } else path(ctx, 'M-20 29Q-25 40-18 65L-11 77L15 72L22 47L16 26Z', '#5a4130');
  path(ctx, 'M-10 67L-12 87Q0 98 13 86L10 67Z', flesh);
  path(ctx, 'M-18 31Q-22 43-17 61L-9 76Q2 84 14 72L20 56L19 35Q3 19-18 31Z', flesh);
  // Fine engraved facial features remain recognizable when cards are enlarged.
  ctx.strokeStyle = '#654633'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(-14, 43); ctx.quadraticCurveTo(-9, 40, -4, 43); ctx.moveTo(6, 43); ctx.quadraticCurveTo(12, 40, 16, 43); ctx.stroke();
  ctx.fillStyle = '#302b25'; ctx.beginPath(); ctx.ellipse(-9, 46, 1.6, 1.1, 0, 0, Math.PI * 2); ctx.ellipse(11, 46, 1.6, 1.1, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.moveTo(2, 46); ctx.lineTo(0, 57); ctx.lineTo(5, 58); ctx.stroke();
  ctx.strokeStyle = '#9b5b48'; ctx.beginPath(); ctx.moveTo(-5, 66); ctx.quadraticCurveTo(2, 69, 9, 65); ctx.stroke();
  if (king) {
    path(ctx, 'M-18 55L-11 62L-4 59L2 63L8 59L16 56L17 74L7 88L0 92L-10 83L-18 72Z', '#62432d');
    ctx.strokeStyle = '#d0ae72'; ctx.lineWidth = .7;
    for (let i = -12; i <= 12; i += 4) { ctx.beginPath(); ctx.moveTo(i, 68); ctx.lineTo(i * .55, 83 - Math.abs(i) * .2); ctx.stroke(); }
    path(ctx, 'M-23 24L-26 4L-12 13L-2 0L10 13L24 3L21 24Z', gold);
    path(ctx, 'M-23 24H22V30H-23Z', '#cbb06e');
    for (const x of [-16, 0, 15]) { ctx.fillStyle = x ? '#8e3e35' : '#41616a'; ctx.beginPath(); ctx.arc(x, 23, 2.3, 0, Math.PI * 2); ctx.fill(); }
  } else if (queen) {
    path(ctx, 'M-21 27L-24 12L-14 18L-10 5L0 15L10 5L15 18L25 12L20 27Z', gold);
    path(ctx, 'M-21 27Q0 31 21 27V32Q0 35-21 32Z', '#d1b576');
    for (const x of [-15, 0, 15]) { ctx.fillStyle = '#d9ded0'; ctx.beginPath(); ctx.arc(x, 28, 2, 0, Math.PI * 2); ctx.fill(); }
    ctx.fillStyle = gold; for (const x of [-21, 22]) { ctx.beginPath(); ctx.arc(x, 57, 3, 0, Math.PI * 2); ctx.fill(); }
  } else {
    path(ctx, 'M-23 22Q-22 7-7 6L5 1Q24 5 24 19L20 25Z', contrast);
    path(ctx, 'M-28 23Q-2 15 29 22L28 29Q1 23-27 30Z', gold);
    path(ctx, 'M-17 17Q-44 6-27-13Q-9-9-17 17Z', '#e5dfc9');
    ctx.strokeStyle = '#6e614a'; ctx.lineWidth = .8; ctx.beginPath(); ctx.moveTo(-18, 17); ctx.lineTo(-28, -10); ctx.stroke();
    path(ctx, 'M-5 70Q2 74 8 70L7 78L0 82L-5 77Z', '#755135');
  }
  // A visible hand holds the rank's attribute.
  path(ctx, king ? 'M44 113Q40 102 45 97L54 97Q59 100 55 106L54 119Z' : queen ? 'M-52 114Q-56 105-49 101L-43 103L-42 116L-46 122Z' : 'M-52 105Q-57 96-50 92L-44 94L-42 108L-46 115Z', flesh);
  suit(ctx, card.suit, 36, 118, 18, false);
  ctx.restore();
}

function court(ctx: CanvasRenderingContext2D, card: Card): void {
  ctx.save();
  rounded(ctx, 49, 36, 154, 280, 1);
  ctx.clip();
  ctx.fillStyle = '#e7dfc6'; ctx.fillRect(49, 36, 154, 280);
  ctx.strokeStyle = '#b6a37155'; ctx.lineWidth = .5;
  for (let x = 53; x < 204; x += 7) { ctx.beginPath(); ctx.moveTo(x, 36); ctx.lineTo(x + 120, 176); ctx.stroke(); }
  courtHalf(ctx, card);
  ctx.save(); ctx.translate(WIDTH, HEIGHT); ctx.rotate(Math.PI); courtHalf(ctx, card); ctx.restore();
  path(ctx, 'M49 172H203V180H49Z', '#b19a5c');
  ctx.strokeStyle = '#3a392b'; ctx.lineWidth = .6;
  for (let x = 52; x < 205; x += 9) { ctx.beginPath(); ctx.moveTo(x, 172); ctx.lineTo(x + 5, 180); ctx.stroke(); }
  ctx.restore();
  ctx.strokeStyle = '#6b6145'; ctx.lineWidth = .9; ctx.strokeRect(49, 36, 154, 280);
  ctx.strokeStyle = '#c7b784'; ctx.lineWidth = .6; ctx.strokeRect(52, 39, 148, 274);
}

function back(ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = '#f7f5ed'; ctx.fillRect(0, 0, WIDTH, HEIGHT);
  ctx.save(); rounded(ctx, 12, 12, WIDTH - 24, HEIGHT - 24, 4); ctx.clip();
  ctx.fillStyle = '#252622'; ctx.fillRect(12, 12, WIDTH - 24, HEIGHT - 24);
  ctx.strokeStyle = '#fbf9f0'; ctx.lineWidth = .75;
  for (let row = -15; row <= 15; row++) {
    for (let column = -11; column <= 11; column++) {
      const x = WIDTH / 2 + column * 12, y = HEIGHT / 2 + row * 12;
      ctx.beginPath(); ctx.moveTo(x, y - 5); ctx.lineTo(x + 5, y); ctx.lineTo(x, y + 5); ctx.lineTo(x - 5, y); ctx.closePath(); ctx.stroke();
      ctx.fillStyle = '#fbf9f0'; ctx.fillRect(x - .7, y - .7, 1.4, 1.4);
    }
  }
  ctx.restore();
  for (const [inset, color, width] of [[6, '#252622', 1], [9, '#252622', .7], [16, '#fbf9f0', 1.6], [20, '#fbf9f0', .55]] as const) {
    ctx.strokeStyle = color; ctx.lineWidth = width; rounded(ctx, inset, inset, WIDTH - 2 * inset, HEIGHT - 2 * inset, 5); ctx.stroke();
  }
  ctx.fillStyle = '#f7f5ed'; ctx.strokeStyle = '#252622'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.ellipse(126, 176, 53, 77, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.beginPath(); ctx.ellipse(126, 176, 48, 71, 0, 0, Math.PI * 2); ctx.stroke();
  ctx.lineWidth = .75;
  ctx.beginPath();
  for (let i = 0; i <= 240; i++) {
    const angle = i * Math.PI / 120, wave = 1 + .035 * Math.cos(angle * 16);
    const x = 126 + Math.cos(angle) * 42 * wave, y = 176 + Math.sin(angle) * 64 * wave;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.closePath(); ctx.stroke();
  suit(ctx, 'spades', 126, 146, 29, false, '#252622');
  suit(ctx, 'spades', 126, 206, 29, true, '#252622');
  suit(ctx, 'diamonds', 126, 176, 13, false, '#252622');
  for (const side of [-1, 1]) {
    ctx.save(); ctx.translate(126 + side * 31, 176); ctx.rotate(side * Math.PI / 2);
    suit(ctx, 'clubs', 0, 0, 18, false, '#252622'); ctx.restore();
  }
}

export function cardArtCanvas(card: Card | null, detail: 'table' | 'hand' = 'table'): HTMLCanvasElement {
  const key = `${detail}:${card ? cardKey(card) : 'back'}`;
  const existing = canvases.get(key);
  if (existing) {
    canvases.delete(key); canvases.set(key, existing);
    return existing;
  }
  // Keep detailed 504×704 table art, including enlarged floating public cards.
  // Only the current hand and one inspection use the 1008×1408 raster.
  const scale = detail === 'hand' ? 4 : 2;
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH * scale; canvas.height = HEIGHT * scale;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(scale, scale);
  ctx.save(); rounded(ctx, 0, 0, WIDTH, HEIGHT, 8); ctx.clip();
  if (card) {
    paper(ctx);
    corner(ctx, card);
    ctx.save(); ctx.translate(WIDTH, HEIGHT); ctx.rotate(Math.PI); corner(ctx, card); ctx.restore();
    if (card.rank > 10) court(ctx, card);
    else {
      for (const pip of pipLayout(card.rank)) suit(ctx, card.suit, pip.x, pip.y, card.rank === 1 ? 92 : 40, pip.inverted);
      if (card.rank === 1 && card.suit === 'spades') {
        ctx.fillStyle = '#8d805b'; ctx.font = '7px Georgia, serif'; ctx.textAlign = 'center'; ctx.fillText('F O R R E C A', 126, 245);
        ctx.strokeStyle = '#9b8b6066'; ctx.lineWidth = .65;
        for (const side of [-1, 1]) { ctx.beginPath(); ctx.moveTo(126 + side * 20, 252); ctx.quadraticCurveTo(126 + side * 12, 255, 126, 252); ctx.stroke(); }
      }
    }
  } else back(ctx);
  ctx.restore();
  if (!card) {
    // Exact half-turn symmetry includes raster antialiasing and edge pixels.
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
    for (let y = canvas.height / 2; y < canvas.height; y++) {
      for (let x = 0; x < canvas.width; x++) {
        const to = (y * canvas.width + x) * 4;
        const from = ((canvas.height - 1 - y) * canvas.width + canvas.width - 1 - x) * 4;
        data.data.copyWithin(to, from, from + 4);
      }
    }
    ctx.putImageData(data, 0, 0);
  }
  canvases.set(key, canvas);
  if (detail === 'hand') {
    const detailed = [...canvases.keys()].filter(name => name.startsWith('hand:'));
    while (detailed.length > 8) canvases.delete(detailed.shift()!);
  }
  return canvas;
}

export function cardArtUrl(card: Card | null): string {
  const key = card ? cardKey(card) : 'back';
  const cached = urls.get(key);
  if (cached) { urls.delete(key); urls.set(key, cached); return cached; }
  urls.set(key, cardArtCanvas(card, 'hand').toDataURL('image/png'));
  while (urls.size > 16) urls.delete(urls.keys().next().value!);
  return urls.get(key)!;
}
