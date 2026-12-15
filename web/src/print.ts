import { EMBLEMS, type Emblem } from '../../shared/rules.ts';
import type { PoemView, WriterView } from '../../shared/types.ts';
import { EDITIONS } from './generated/folio.ts';
import { valley, wordmark } from './valley.ts';
import { play } from './sound.ts';

type Print = Pick<PoemView, 'id' | 'lines'> & { writers?: WriterView[] };
type Inks = (typeof EDITIONS)[number];

const width = 1200;
const margin = 90;
const column = width - 2 * margin;

// Preserve whole words where possible. A legal one-word line can be 500 characters.
function wrap(ctx: CanvasRenderingContext2D, text: string): string[] {
  const rows: string[] = [];
  let row = '';
  for (const word of text.split(' ')) {
    const next = row ? `${row} ${word}` : word;
    if (ctx.measureText(next).width <= column) {
      row = next;
      continue;
    }
    if (row) rows.push(row);
    row = '';
    for (const { segment } of new Intl.Segmenter().segment(word)) {
      if (row && ctx.measureText(row + segment).width > column) {
        rows.push(row);
        row = '';
      }
      row += segment;
    }
  }
  return [...rows, row];
}

// A live recap knows the cast. Archives only store bylines, so choose a stable
// pair for each archived poem, identical across devices and all three inks.
function penPals(poem: Print): [Emblem, Emblem] {
  const [first, second] = poem.lines;
  const writer = (by?: string) => poem.writers?.find((w) => w.penName === by)?.emblem;
  const seed = Array.from(poem.id).reduce((hash, c) => (Math.imul(hash, 31) + c.charCodeAt(0)) >>> 0, 0);
  const left = writer(first?.by) ?? EMBLEMS[seed % EMBLEMS.length]!;
  const others = EMBLEMS.filter((id) => id !== left);
  return [left, writer(second?.by) ?? others[(seed >>> 8) % others.length]!];
}

async function artwork(svg: string, w: number, h: number) {
  // Give the SVG an intrinsic pixel size for consistent canvas rasterization.
  const sized = svg.replace('<svg ', `<svg width="${w}" height="${h}" `);
  const image = new Image();
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(sized);
  await image.decode();
  return image;
}

/** Render the same high-resolution sheet for both the ink preview and the save. */
async function compose(poem: Print, inks: Inks) {
  const css = getComputedStyle(document.documentElement);
  const token = (name: string) => css.getPropertyValue(name).trim();
  const verse = `400 52px ${token('--font-serif')}`;
  const credit = `500 27px ${token('--font-sans')}`;
  // A downloaded SVG has no page theme. Resolve its palette before painting,
  // including the original daytime fallback when no override is present.
  const scene = valley('print', ...penPals(poem)).replace(
    /var\(--b-(\d+),(#[a-f0-9]+)\)/gi,
    (_, index, fallback) => inks.sky[Number(index)] ?? fallback
  );
  const [logo, landscape] = await Promise.all([
    artwork(wordmark(), 300, 100),
    artwork(scene, width, 600),
    document.fonts.load(verse, poem.lines.map((line) => line.text).join('')),
    document.fonts.load(credit, 'NINE LINES' + poem.lines.map((line) => line.by).join('')),
  ]);

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;
  const rows = poem.lines.map(({ text, by }) => {
    ctx.font = verse;
    const lines = wrap(ctx, text);
    const space = column - ctx.measureText(text).width - 40;
    ctx.font = credit;
    const beside = lines.length === 1 && ctx.measureText(by).width <= space;
    const names = wrap(ctx, by);
    return { lines, names, beside, height: lines.length * 65 + (beside ? 0 : names.length * 36) + 29 };
  });
  const height = Math.max(1780, 916 + rows.reduce((sum, row) => sum + row.height, 0));
  // Keep even nine unusually long lines within a phone's canvas pixel budget.
  const scale = Math.min(1, 10_000 / height);
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(height * scale);
  ctx.fillStyle = inks.paper;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(scale, scale);
  const ink = inks.ink;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(logo, margin, 30);
  ctx.font = credit;
  ctx.fillStyle = ink;
  ctx.textAlign = 'right';
  ctx.fillText('NINE LINES', width - margin, 92);
  ctx.drawImage(landscape, 0, 160);

  let y = 841;
  for (const row of rows) {
    ctx.textAlign = 'left';
    ctx.fillStyle = ink;
    ctx.font = verse;
    row.lines.forEach((line, i) => ctx.fillText(line, margin, y + i * 65, column));
    ctx.font = credit;
    ctx.fillStyle = ink;
    ctx.textAlign = row.beside ? 'right' : 'left';
    const baseline = row.beside ? y : y + row.lines.length * 65 - 10;
    row.names.forEach((name, i) => ctx.fillText(name, row.beside ? width - margin : margin, baseline + i * 36, column));
    y += row.height;
  }
  ctx.fillStyle = ink;
  ctx.fillRect(margin, height - 94, column, 1.4);
  ctx.textAlign = 'left';
  ctx.font = credit;
  ctx.fillText('A MISTY STEP GAME', margin, height - 41);
  ctx.textAlign = 'right';
  ctx.fillText('linejam.mistystep.io', width - margin, height - 41);
  return canvas;
}

async function download(canvas: HTMLCanvasElement) {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('no image');
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'linejam-poem.png';
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export async function saveImage(poem: Print) {
  await download(await compose(poem, EDITIONS[0]!));
}

// Download precisely the preview, even if a larger print takes time to render.
export function printStudio(poem: Print, host: HTMLElement) {
  const box = document.createElement('dialog');
  box.className = 'dialog studio';
  box.setAttribute('aria-labelledby', 'print-title');
  box.innerHTML = `<div class="page-head"><h2 id="print-title" class="dialog-title">Make a print</h2>
    <button class="btn btn-quiet" data-close>Close</button></div>
    <div class="proof"></div>
    <div class="editions" role="group" aria-label="Print ink">
      ${EDITIONS.map(({ name }) => `<button class="ink-choice">${name}</button>`).join('')}
    </div>
    <button class="btn btn-primary" data-save>Save image</button>
    <p class="note" role="status">Only saved to this device.</p>`;
  const sheet = box.querySelector<HTMLElement>('.proof')!;
  const choices = Array.from(box.querySelectorAll<HTMLButtonElement>('.ink-choice'));
  const save = box.querySelector<HTMLButtonElement>('[data-save]')!;
  const note = box.querySelector<HTMLElement>('[role=status]')!;
  let renderId = 0;
  async function paint(index: number) {
    const revision = ++renderId;
    save.disabled = true;
    choices.forEach((button, i) => button.setAttribute('aria-pressed', String(index === i)));
    note.textContent = 'Only saved to this device.';
    try {
      const canvas = await compose(poem, EDITIONS[index]!);
      if (revision !== renderId || !box.open) return;
      canvas.setAttribute('aria-label', 'Print preview, ' + EDITIONS[index]!.name);
      sheet.replaceChildren(canvas);
      save.disabled = false;
    } catch {
      if (revision !== renderId) return;
      sheet.replaceChildren();
      note.textContent = 'Couldn’t prepare the print. Choose an ink to retry.';
    }
  }
  choices.forEach((button, i) => button.addEventListener('click', () => void paint(i)));
  save.addEventListener('click', async () => {
    const revision = renderId;
    save.disabled = true;
    try {
      await download(sheet.querySelector('canvas')!);
      if (box.open && revision === renderId) {
        note.textContent = 'Image saved';
        void play('print');
      }
    } catch {
      if (revision === renderId) note.textContent = 'Not saved. Try again';
    } finally {
      if (revision === renderId) save.disabled = false;
    }
  });
  box.querySelector('[data-close]')!.addEventListener('click', () => box.close());
  box.addEventListener('close', () => box.remove());
  box.addEventListener('click', (e) => {
    if (e.target === box) box.close();
  });
  host.append(box);
  box.showModal();
  void paint(0);
}
