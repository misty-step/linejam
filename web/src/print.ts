import type { PoemView } from '../../shared/types.ts';
import { FOLIO_SVG } from './generated/folio.ts';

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

/** The print contains only the lines and pen names already visible to the writer. */
export async function saveImage(poem: Pick<PoemView, 'lines'>): Promise<void> {
  const css = getComputedStyle(document.documentElement);
  const token = (name: string) => css.getPropertyValue(name).trim();
  const title = `400 92px ${token('--font-display')}`;
  const verse = `400 52px ${token('--font-serif')}`;
  const credit = `500 27px ${token('--font-sans')}`;
  const art = new Image();
  const svg = FOLIO_SVG['paper-reveal']!.replace('<svg ', '<svg width="1134" height="672" ');
  art.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  await Promise.all([
    art.decode(),
    document.fonts.load(title, 'Line'),
    document.fonts.load('italic ' + title, 'jam'),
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
  const height = Math.max(1550, 655 + rows.reduce((sum, row) => sum + row.height, 0));
  // Keep even nine unusually long lines within a phone's canvas pixel budget.
  const scale = Math.min(1, 10_000 / height);
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(height * scale);
  ctx.fillStyle = token('--bg');
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(scale, scale);
  const ink = token('--ink');
  const red = token('--heart');
  ctx.save();
  ctx.translate(margin, 134);
  ctx.font = title;
  ctx.fillStyle = ink;
  ctx.fillText('Line', 0, 0);
  ctx.fillStyle = token('--print');
  const wordmarkWidth = ctx.measureText('Line').width;
  ctx.font = 'italic ' + title;
  ctx.fillText('jam', wordmarkWidth, 0);
  ctx.restore();
  ctx.font = credit;
  ctx.fillStyle = red;
  ctx.textAlign = 'right';
  ctx.fillText('NINE LINES', width - margin, 110);
  ctx.drawImage(art, (width - 567) / 2, 160, 567, 336);

  let y = 584;
  for (const row of rows) {
    ctx.textAlign = 'left';
    ctx.fillStyle = ink;
    ctx.font = verse;
    row.lines.forEach((line, i) => ctx.fillText(line, margin, y + i * 65, column));
    ctx.font = credit;
    ctx.fillStyle = red;
    ctx.textAlign = row.beside ? 'right' : 'left';
    const baseline = row.beside ? y : y + row.lines.length * 65 - 10;
    row.names.forEach((name, i) => ctx.fillText(name, row.beside ? width - margin : margin, baseline + i * 36, column));
    y += row.height;
  }
  ctx.fillStyle = ink;
  ctx.fillRect(margin, height - 67, column, 2);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('no image');
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'linejam-poem.png';
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
