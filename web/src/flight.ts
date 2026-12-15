import { FOLIO_SVG } from './generated/folio.ts';

export interface Inks {
  paper: string;
  ink: string;
  sun: string;
}
type Pen = CanvasRenderingContext2D;
const { sin, cos, PI } = Math;
const turn = 2 * PI;

// A block and two overprints. Use the same engraved paths on the table and on
// the exported sheet, regardless of device pixel ratio or the current theme.
const block = new DOMParser().parseFromString(FOLIO_SVG.swallow!, 'image/svg+xml');
const feathers = Array.from(block.querySelectorAll('path,circle'), (el) => {
  const path = new Path2D(el.getAttribute('d') ?? '');
  if (el.tagName === 'circle')
    path.arc(Number(el.getAttribute('cx')), Number(el.getAttribute('cy')), Number(el.getAttribute('r')), 0, turn);
  const fill = el.getAttribute('fill');
  const plate: keyof Inks = !fill ? 'ink' : fill === '#ece7db' ? 'paper' : 'sun';
  return { plate, path };
});

function roller(seed: string) {
  let n = 27;
  for (const ch of seed) n = (Math.imul(31, n) + ch.charCodeAt(0)) | 0;
  return () => {
    n = (Math.imul(1664525, n) + 1013904223) | 0;
    return (n >>> 0) / 4294967296;
  };
}

function disc(c: Pen, x: number, y: number, r: number) {
  c.moveTo(x + r, y);
  c.arc(x, y, r, 0, turn);
}

// Cut successive ridges from broad fields of dots. Leave the sky unprinted.
function ridge(c: Pen, layer: number, rand: () => number, inks: Inks) {
  const phase = rand() * turn;
  const yAt = (x: number) =>
    423 +
    layer * 43 +
    36 * sin(x * 0.005 + phase) +
    17 * sin(x * 0.015 + phase) +
    8 * sin(x * 0.032) +
    4 * sin(x * 0.061 + phase) +
    2 * cos(x * 0.18);
  c.fillStyle = inks.paper;
  c.beginPath();
  c.moveTo(0, 600);
  for (let x = 0; x <= 1200; x += 2) c.lineTo(x, yAt(x) + rand() * 3);
  c.lineTo(1200, 600);
  c.fill();
  c.fillStyle = inks.ink;
  c.globalAlpha = 0.1 + layer * 0.17;
  c.fill();
  c.globalAlpha = 1;
  c.beginPath();
  for (let x = 0; x <= 1200; x += 5) {
    const top = yAt(x);
    for (let y = Math.ceil(top / 5) * 5; y < 603; y += 5) {
      const r = (0.28 + 0.32 * layer + rand() * 0.58) * Math.max(0.05, 1 - (y - top) / 205);
      disc(c, x + rand(), y, r);
    }
  }
  c.fill();
  // Tiny firs stitched along the last two ridges.
  if (layer < 2) return;
  c.globalAlpha = 0.55;
  c.beginPath();
  for (let x = 0; x <= 1200; x += 2 + rand() * 5) {
    const y = yAt(x) + 5,
      h = (4 + rand() ** 3 * (12 + 12 * layer)) * (0.65 + 0.34 * cos(x * 0.035 + phase));
    c.moveTo(x - h * 0.19, y);
    c.lineTo(x, y - h);
    c.lineTo(x + h * 0.2, y);
  }
  c.fill();
  c.globalAlpha = 1;
}

function mountain(c: Pen, inks: Inks, seed: string, progress: number) {
  const rand = roller(seed);
  const sx = progress ? 810 - progress * 36 : 566,
    sy = progress ? 366 - 100 * sin((progress * PI) / 10) : 304;
  c.fillStyle = inks.sun;
  c.beginPath();
  disc(c, sx, sy, 212);
  c.fill();
  // A fading screen of pinholes makes the second ink read as ink.
  c.fillStyle = inks.paper;
  c.beginPath();
  for (let j = -210; j < 210; j += 6)
    for (let i = -210; i < 210; i += 6) {
      if (i * i + j * j > 212 ** 2) continue;
      disc(c, sx + i, sy + j, Math.max(0.03, (j + 40) / 105 + rand() * 0.36));
    }
  c.fill();
  c.globalAlpha = 0.45;
  c.beginPath();
  for (let i = 0; i < 5200; i++) {
    const a = turn * rand(),
      r = 212 * Math.sqrt(rand());
    disc(c, sx + r * cos(a), sy + r * sin(a), rand() ** 4 * 1.6 + 0.13);
  }
  c.fill();
  c.globalAlpha = 1;
  c.fillStyle = inks.ink;
  for (let i = 0; i < 8; i++) {
    const x = 73 + rand() * 1054,
      y = 90 + rand() * 295;
    c.globalAlpha = 0.32 + rand() * 0.4;
    c.beginPath();
    c.moveTo(x - 20, y);
    c.quadraticCurveTo(x + 12, y - 3, x + 65 + rand() * 60, y);
    c.fill();
  }
  c.globalAlpha = 1;
  for (let layer = 0; layer < 4; layer++) ridge(c, layer, rand, inks);
  // Whorls of wind follow the birds.
  c.strokeStyle = inks.ink;
  for (let j = 0; j < 20; j++) {
    c.globalAlpha = 0.25 * (1 - j / 24);
    c.lineWidth = j % 3 === 0 ? 1.6 : 0.75;
    c.beginPath();
    c.moveTo(-5, 246 + j * 11);
    c.bezierCurveTo(126, 445 + j * 3, 300, 340 - j * 8, 466, 317 - j * 3);
    c.stroke();
  }
  c.globalAlpha = 1;
}

function flock(c: Pen, inks: Inks, seed: string, progress: number, breeze: number) {
  const rand = roller(seed + 'wings');
  c.fillStyle = inks.ink;
  for (let i = 0; i < 18; i++) {
    const far = i > 12;
    const x = seed.startsWith('listen:')
      ? 108 + rand() * 974
      : (far ? 116 + rand() * 209 : 887 + rand() * 244) + breeze * 12;
    const y = seed.startsWith('listen:')
      ? 221 + 92 * sin(x * 0.006) + rand() * 116 - 54
      : (far ? 240 : 355) - (x - (far ? 160 : 870)) * 0.7 + rand() * 142 - 82;
    const s = 0.32 + rand() ** 2 * 0.88;
    c.save();
    c.translate(x, y);
    c.rotate(-0.55 + rand() * 0.74);
    c.scale(s, s * (0.38 + rand() * 0.73 + breeze * 0.06));
    c.fill(new Path2D('M-28 -12Q-8 -13 0 -1Q10 -17 27 -18Q8 -6 4 6L-2 10L-6 4Q-10 -5 -28 -12'));
    c.restore();
  }
  if (seed.startsWith('listen:')) return;
  c.save();
  const x = progress ? 185 + progress * 88 : 612;
  const y = progress ? 360 - 147 * sin((progress * PI) / 10) : 246;
  c.translate(x + breeze * 18, y - breeze * 9);
  c.rotate((progress ? -0.22 * cos((progress * PI) / 10) : -0.048) + breeze * 0.035);
  const scale = progress ? 0.7 + 0.18 * sin((progress * PI) / 10) : 1.23;
  c.scale(scale, scale);
  c.translate(-240, -172);
  // The thread is a single uninterrupted stroke from the beak off the page.
  c.strokeStyle = inks.sun;
  c.lineCap = 'round';
  c.beginPath();
  c.moveTo(457, 153);
  c.bezierCurveTo(456, 274, 368, 281, 268, 248);
  c.bezierCurveTo(105, 195, 106, 353, 181, 315);
  c.bezierCurveTo(250, 277, 106, 226, -19, 316);
  c.bezierCurveTo(-97, 373, -161, 335, -284, 288 + breeze * 19);
  if (progress) c.bezierCurveTo(-530, 176, -675, 524, -1400, 276);
  c.lineWidth = progress ? 7 : 4;
  c.stroke();

  for (const { plate, path } of feathers) {
    c.fillStyle = inks[plate];
    c.fill(path);
  }
  c.restore();
}

// Source coordinates are always 1200 × 600, including in the print studio.
export function landscape(c: Pen, inks: Inks, seed: string) {
  c.save();
  mountain(c, inks, seed, 0);
  flock(c, inks, seed, 0, 0);
  c.restore();
}

let last: { canvas: HTMLCanvasElement; key: string; stop: () => void } | undefined;
export function hangPrint(root: HTMLElement) {
  const canvas = root.querySelector<HTMLCanvasElement>('canvas[data-sky]');
  if (!canvas) {
    last?.stop();
    last = undefined;
    return;
  }
  const seed = canvas.dataset.sky!;
  const progress = Number(canvas.dataset.round ?? 0);
  const theme =
    document.documentElement.dataset.theme ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  const key = [seed, progress, theme].join(':');
  if (last?.canvas === canvas && last.key === key) return;
  const style = getComputedStyle(document.documentElement);
  const token = (name: string) => style.getPropertyValue('--' + name).trim();
  const inks = { paper: token('bg'), ink: token('ink'), sun: token('print') };
  last?.stop();
  const c = canvas.getContext('2d');
  if (!c) return;
  const ground = document.createElement('canvas');
  ground.width = 1200;
  ground.height = 600;
  const g = ground.getContext('2d');
  if (!g) return;
  mountain(g, inks, seed, progress);
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const draw = (t: number) => {
    c.clearRect(0, 0, 1200, 600);
    c.drawImage(ground, 0, 0);
    flock(c, inks, seed, progress, t);
  };
  draw(0);
  let frame = 0,
    position = 0,
    target = 0;
  function step() {
    position += (target - position) * 0.12;
    draw(position);
    frame = Math.abs(target - position) > 0.006 ? requestAnimationFrame(step) : 0;
  }
  const move = (e: PointerEvent) => {
    if (still.matches || e.pointerType !== 'mouse') return;
    target = e.type === 'pointerleave' ? 0 : (2 * e.offsetX) / canvas.clientWidth - 1;
    if (!frame) frame = requestAnimationFrame(step);
  };
  if (progress && !still.matches) {
    position = -1.75;
    frame = requestAnimationFrame(step);
  }
  if (seed === 'cover') {
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerleave', move);
  }
  last = {
    canvas,
    key,
    stop() {
      cancelAnimationFrame(frame);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerleave', move);
    },
  };
}
