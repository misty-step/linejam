import { isEmblem, type Emblem } from '../../shared/rules.ts';

// Times here are milliseconds. A sweep shapes one short band of paper noise.
function sweep(from: number, to: number, level: number, duration: number, delay = 0) {
  return { noise: true, from, to, level, duration, delay };
}

function knock(hz: number, level: number, duration: number, delay = 0, bend = 1.22) {
  return { noise: false, from: hz * bend, to: hz, level, duration, delay };
}

function pixel(hz: number, level: number, duration: number, delay = 0, bend = 1.03) {
  return { ...knock(hz, level, duration, delay, bend), pixel: true };
}

// Pixel Pass's eight keys form a pentatonic scale. Bind each pitch to the
// creature so it follows them between rows on smaller screens.
const pitches: Record<Emblem, number> = {
  loom: 330,
  vesper: 371.25,
  prism: 412.5,
  clover: 495,
  orrery: 550,
  arch: 660,
  pinwheel: 742.5,
  lattice: 825,
};

// Light contacts dry up quickly. Deeper ones let the wood ring out a little.
export const contacts = {
  turn: [sweep(720, 3200, 0.069, 96), sweep(3000, 680, 0.058, 82, 47), knock(285, 0.043, 100, 62)],
  ink: [sweep(3400, 1500, 0.046, 75), knock(417, 0.034, 109, 15), knock(1230, 0.009, 53, 22)],
  print: [
    sweep(820, 3500, 0.092, 128),
    knock(144, 0.09, 144, 100, 1.54),
    sweep(3900, 1180, 0.076, 107, 120),
    knock(413, 0.033, 113, 149),
  ],
  spring: [sweep(3600, 820, 0.053, 77), knock(220, 0.035, 66, 40, 0.74)],
  space: [sweep(2900, 1050, 0.034, 51), knock(405, 0.019, 63)],
  lift: [sweep(620, 2400, 0.07, 102), sweep(2250, 500, 0.04, 95, 49)],
  brush: [sweep(950, 2600, 0.036, 54)],
  // A short edge above the key's low thump survives a small phone speaker.
  press: [sweep(3700, 1200, 0.061, 14), knock(215, 0.044, 48, 2, 1.9)],
  tap: [sweep(1250, 3200, 0.048, 19), pixel(412.5, 0.027, 66, 5, 1.16)],
  switch: [knock(317, 0.047, 77), sweep(1900, 900, 0.065, 47), pixel(660, 0.024, 81, 29)],
  page: [sweep(1100, 4300, 0.094, 114), sweep(3200, 650, 0.057, 94, 32)],
  pencil: [sweep(2200, 3400, 0.039, 47), sweep(4100, 1800, 0.026, 41, 12)],
  erase: [sweep(1280, 700, 0.076, 81), sweep(820, 1670, 0.043, 57, 27)],
  fit: [sweep(2500, 910, 0.05, 65), pixel(660, 0.023, 107, 9)],
  slide: [sweep(900, 3100, 0.048, 44)],
  snap: [sweep(4100, 1800, 0.08, 15), knock(380, 0.05, 37, 3, 2.4)],
  join: [sweep(800, 3300, 0.11, 138), knock(222, 0.075, 128, 45), pixel(495, 0.03, 162, 48)],
  start: [
    sweep(810, 3400, 0.11, 121),
    pixel(330, 0.038, 122, 14),
    pixel(495, 0.032, 137, 59),
    knock(264, 0.08, 172, 87),
    pixel(660, 0.026, 189, 114),
  ],
  heart: [knock(190, 0.068, 120, 0, 1.48), knock(244, 0.053, 147, 76), sweep(1810, 820, 0.06, 71, 76)],
  reveal: [sweep(720, 4200, 0.112, 183), sweep(3300, 1200, 0.085, 149, 52), knock(185, 0.037, 101, 91)],
  finish: [sweep(3200, 800, 0.105, 143), knock(172, 0.079, 145, 62), sweep(932, 550, 0.112, 82, 65)],
  success: [knock(385, 0.059, 136, 0, 1.04), knock(1147, 0.022, 75), sweep(2000, 4300, 0.068, 88)],
  error: [sweep(1450, 520, 0.105, 132), knock(160, 0.06, 115, 12, 1.65), sweep(850, 480, 0.059, 89, 72)],
};

export type Cue = keyof typeof contacts | Emblem | number;

// Only the local writer's confirmed receipt earns the tuned wooden bar
// and a short answering fifth. The pitch follows the 1–5–1 word count.
const bars = [293.66, 329.63, 369.99, 440, 493.88];
export function contact(cue: Cue, round: number) {
  if (isEmblem(cue)) {
    return [sweep(3100, 1550, 0.07, 64), knock(155, 0.06, 86, 9), pixel(pitches[cue], 0.035, 204, 13, 1.15)];
  }
  if (typeof cue !== 'number') return contacts[cue];
  const hz = bars[cue - 1];
  if (!hz) return [];
  return [
    sweep(4300, 1050, 0.115, 18),
    sweep(1130, 4520, 0.095, 100, 9),
    sweep(3900, 590, 0.095, 103, 26),
    knock(143, 0.081, 108, 43, 1.7),
    knock(hz, 0.088, 256, 51, 1.018),
    pixel(hz * 1.5, round % 2 ? 0.028 : 0.033, 185, 99),
  ];
}
