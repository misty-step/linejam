import { normalizeLine } from '../../shared/rules.ts';
import type { PoemLine } from '../../shared/types.ts';

// D major pentatonic, one pitch for each word count.
export const SCALE = [62, 64, 66, 69, 71];
export const BEAT_MS = 535;
// Read only the bylines and text already visible on this page.
export function scorePoem(lines: readonly PoemLine[]) {
  const authors = [...new Set(lines.map((line) => line.by))];
  let cursor = 32;
  return lines.map(({ text, by }) => {
    const line = normalizeLine(text);
    const lengths = line.split(' ').map((word) => [...word].length);
    const shape = lengths.reduce((sum, length, i) => sum + length * (i + 1), 0);
    const writer = authors.indexOf(by);
    const pan = authors.length === 1 ? 0 : (writer / (authors.length - 1) - 0.5) * 0.93;
    const step = Math.min(lengths.length, SCALE.length) - 1;
    const turn = ((shape + writer) % 3) + 1;
    const lead = SCALE[step]!;
    const reply = SCALE[step < 2 ? step + turn : Math.abs(step - turn)]!;
    const stress = 0.68 + 0.034 * Math.min(8, Math.max(...lengths));
    const onset = Math.round(cursor);
    const rest = /[.!?…。！？][”’"')\]]*$/u.test(line) ? 0.5 : /[,;:—–、，][”’"')\]]*$/u.test(line) ? 0.25 : 0;
    cursor += BEAT_MS * (1 + rest);
    return { onset, lead, reply, stress, pan, shape };
  });
}
