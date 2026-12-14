import { describe, expect, it } from 'vitest';
import { ROUND_WORDS } from '../../shared/rules.ts';
import { scorePoem } from '../../web/src/score.ts';

describe('[L1-7.11] Paper Parade', () => {
  it('climbs with the word count, then returns home with the same writer in the same place', () => {
    const phrases = scorePoem(ROUND_WORDS.map((words, i) => ({ text: 'la '.repeat(words), by: String(i % 8) })));
    expect(phrases.map((p) => p.lead)).toEqual([62, 64, 66, 69, 71, 69, 66, 64, 62]);
    expect(new Set(phrases.map((p) => p.pan)).size).toBe(8);
    expect(phrases[0]!.pan).toBe(phrases[8]!.pan);
    expect(phrases.every((p) => Math.abs(p.pan) <= 1)).toBe(true);
  });

  it('answers word shapes and bylines while keeping one pitch for one word', () => {
    const phrases = scorePoem([
      { text: 'sun', by: 'Jo' },
      { text: 'moon', by: 'Jo' },
      { text: 'sun', by: 'Kit' },
    ]);
    expect(new Set(phrases.map((p) => p.lead)).size).toBe(1);
    expect(phrases[0]!.reply).not.toBe(phrases[1]!.reply);
    expect(phrases[0]!.reply).not.toBe(phrases[2]!.reply);
  });

  it('leaves a quarter or half beat after punctuation, including inside quotes', () => {
    const phrases = scorePoem(['go', 'go,', '“go!”', 'go'].map((text) => ({ text, by: 'Jo' })));
    expect(phrases.map((p) => p.onset)).toEqual([32, 567, 1236, 2038]);
    expect(phrases.every((p) => p.pan === 0)).toBe(true);
  });
});
