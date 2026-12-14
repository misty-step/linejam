import { describe, expect, it } from 'vitest';
import { ROUND_WORDS } from '../../shared/rules.ts';
import { contact, contacts } from '../../web/src/feedback.ts';

describe('[L1-7.9] [L1-7.10] tactile feedback', () => {
  it('keeps every contact short and safe for the audio envelope', () => {
    for (const layers of [...Object.values(contacts), ...ROUND_WORDS.map(contact)]) {
      expect(layers[0]?.delay).toBe(0);
      for (const layer of layers) {
        expect(layer.delay + layer.duration).toBeLessThan(320);
        expect(layer.duration).toBeGreaterThan(2);
        expect(layer.level).toBeGreaterThan(0);
        expect(layer.level).toBeLessThan(0.15);
        expect(Math.min(layer.from, layer.to)).toBeGreaterThan(100);
        expect(Math.max(layer.from, layer.to)).toBeLessThan(5000);
      }
    }
  });

  it('keeps incidental contact softer than a successful pass and gives erasing a different grain', () => {
    const peak = (cue: Parameters<typeof contact>[0]) => Math.max(...contact(cue, 0).map((l) => l.level));
    for (const cue of ['pencil', 'erase', 'press', 'brush', 'slide', 'tap'] as const) {
      expect(peak(cue)).toBeLessThan(peak(1));
    }
    expect(contacts.pencil[0]!.to).toBeGreaterThan(contacts.pencil[0]!.from);
    expect(contacts.erase[0]!.to).toBeLessThan(contacts.erase[0]!.from);
  });

  it('varies the impact without changing the wood pitch for the same number of words', () => {
    const bars = ROUND_WORDS.map((words, round) => contact(words, round).find((l) => !l.noise && l.duration > 200)!.to);
    expect(bars).toEqual([293.66, 329.63, 369.99, 440, 493.88, 440, 369.99, 329.63, 293.66]);
    expect(contact(1, 0)).not.toEqual(contact(1, 1));
    expect(contact(0, 0)).toEqual([]);
    expect(contact(6, 0)).toEqual([]);
  });
});
