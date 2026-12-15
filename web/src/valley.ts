import { EMBLEMS, type Emblem } from '../../shared/rules.ts';
import { FOLIO_SVG } from './generated/folio.ts';

export function wordmark(): string {
  return FOLIO_SVG.wordmark!;
}

// Frame one landscape at several scales. The print crop lands on exactly four
// output pixels per painted pixel at the standard 1200 × 600 size.
const crops = {
  home: ['-272 0 864 192', 'xMidYMax slice'],
  write: ['20 82 280 110', 'xMidYMax slice'],
  footer: ['-50 38 420 154', 'xMidYMid meet'],
  listen: ['24 32 272 160', 'xMidYMid meet'],
  print: ['10 42 300 150', 'xMidYMid meet'],
} as const;

// The standalone SVG shows Gilly and Turnip. Keep the clifftop transforms
// and swap just the two cast groups using the same paths as the emblem keys.
const [bank, gap, scroll] = FOLIO_SVG.valley!.split(/<g class="b-(?:left|right)" data-cast="[^"]+">.*?<\/g>/g);

function cast(side: 'left' | 'right', id: Emblem) {
  const paths = FOLIO_SVG[`emblem-${id}`]!.replace(/^<svg[^>]*>|<\/svg>$/g, '');
  return `<g class="b-${side}" data-cast="${id}">${paths}</g>`;
}

export function valley(
  mode: keyof typeof crops,
  left: Emblem = mode === 'footer' ? 'pinwheel' : 'loom',
  right: Emblem = EMBLEMS[(EMBLEMS.indexOf(left) + 1) % EMBLEMS.length]!
): string {
  if (mode === 'home' && left === 'loom' && right === 'vesper') return FOLIO_SVG.valley!;
  const [box, fit] = crops[mode];
  const start = bank!.replace(
    /viewBox="[^"]+" preserveAspectRatio="[^"]+"/,
    `viewBox="${box}" preserveAspectRatio="${fit}"`
  );
  return start + cast('left', left) + gap + cast('right', right) + scroll;
}
