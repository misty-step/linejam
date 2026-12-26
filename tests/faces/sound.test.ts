import { describe, expect, it } from 'vitest';
import { EMBLEMS, ROUND_WORDS } from '../../shared/rules.ts';
import { contact, contacts } from '../../web/src/feedback.ts';

describe('[L1-7.9] [L1-7.10] tactile feedback', () => {
  it('keeps every contact short and safe for the audio envelope', () => {
    for (const layers of [...Object.values(contacts), ...EMBLEMS.map(contact), ...ROUND_WORDS.map(contact)]) {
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

  it('assigns each character its own pitched release over a key press', () => {
    const pitches = EMBLEMS.map((emblem) => {
      const layers = contact(emblem, 0);
      expect(layers[0]?.noise).toBe(true);
      const notes = layers.filter((layer) => 'pixel' in layer);
      expect(notes).toHaveLength(1);
      expect(notes[0]!.delay).toBeGreaterThan(0);
      return notes[0]!.to;
    });
    expect(pitches).toEqual([330, 371.25, 412.5, 495, 550, 660, 742.5, 825]);
  });

  it('answers each accepted line with a quiet fifth and leaves drags and returns unpitched', () => {
    for (const cue of ['lift', 'slide', 'snap', 'spring'] as const) {
      expect(contact(cue, 0).some((layer) => 'pixel' in layer)).toBe(false);
    }
    ROUND_WORDS.forEach((words, round) => {
      const layers = contact(words, round);
      const bar = layers.find((l) => !l.noise && l.duration > 200)!;
      const chime = layers.find((l) => 'pixel' in l)!;
      expect(chime.to).toBeCloseTo(bar.to * 1.5);
      expect(chime.level).toBeLessThan(bar.level);
      expect(chime.delay).toBeGreaterThan(bar.delay);
    });
  });

  it('gives keys and the flick threshold a short attack without masking the receipt', () => {
    for (const layers of [contacts.press, contacts.tap, contacts.snap, contact(3, 2)]) {
      expect(layers[0]).toMatchObject({ noise: true, delay: 0 });
      expect(layers[0]!.duration).toBeLessThanOrEqual(20);
    }
    expect(contacts.snap[0]!.level).toBeGreaterThan(contacts.slide[0]!.level);
    expect(contacts.snap[0]!.level).toBeLessThan(contact(3, 2)[0]!.level);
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
