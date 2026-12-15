// Keep the three dimensions independent: the grain of the material, the
// resonance of the table beneath it, and where the hand touches the page.
// Times here are milliseconds. A sweep shapes one short band of paper noise.
function sweep(from: number, to: number, level: number, duration: number, delay = 0) {
  return { noise: true, from, to, level, duration, delay };
}

function knock(hz: number, level: number, duration: number, delay = 0, bend = 1.22) {
  return { noise: false, from: hz * bend, to: hz, level, duration, delay };
}

// Light contacts dry up quickly. Deeper ones let the wood ring out a little.
export const contacts = {
  turn: [sweep(720, 3200, 0.069, 96), sweep(3000, 680, 0.058, 82, 47), knock(285, 0.043, 100, 62)],
  tuck: [sweep(2400, 570, 0.068, 90), knock(178, 0.052, 78, 61)],
  ink: [sweep(3400, 1500, 0.046, 75), knock(417, 0.034, 109, 15), knock(1230, 0.009, 53, 22)],
  print: [
    sweep(820, 3500, 0.092, 128),
    knock(144, 0.09, 144, 100, 1.54),
    sweep(3900, 1180, 0.076, 107, 120),
    knock(413, 0.033, 113, 149),
  ],
  spring: [sweep(3600, 820, 0.053, 77), knock(220, 0.035, 66, 40, 0.74)],
  space: [sweep(2900, 1050, 0.034, 51), knock(405, 0.019, 63)],
  wing: [sweep(620, 2400, 0.07, 102), sweep(2250, 500, 0.04, 95, 49)],
  brush: [sweep(950, 2600, 0.036, 54)],
  press: [knock(182, 0.036, 52, 0, 1.8), sweep(910, 540, 0.05, 35)],
  tap: [knock(475, 0.034, 53), sweep(2900, 900, 0.042, 46)],
  switch: [knock(317, 0.047, 77), sweep(1900, 900, 0.065, 47), knock(605, 0.024, 64, 29)],
  choose: [sweep(3100, 1550, 0.07, 64), knock(580, 0.043, 89, 6), knock(155, 0.06, 86, 13)],
  page: [sweep(1100, 4300, 0.094, 114), sweep(3200, 650, 0.057, 94, 32)],
  pencil: [sweep(2200, 3400, 0.039, 47), sweep(4100, 1800, 0.026, 41, 12)],
  erase: [sweep(1280, 700, 0.076, 81), sweep(820, 1670, 0.043, 57, 27)],
  fit: [sweep(2500, 910, 0.05, 65), knock(696, 0.028, 107, 9, 1.035)],
  slide: [sweep(900, 3600, 0.07, 84), sweep(3800, 1300, 0.04, 44, 17)],
  join: [sweep(800, 3300, 0.11, 138), knock(222, 0.075, 128, 45), knock(617, 0.031, 79, 48)],
  start: [sweep(810, 3400, 0.11, 121), sweep(990, 4700, 0.09, 114, 46), knock(264, 0.08, 172, 87)],
  heart: [knock(190, 0.068, 120, 0, 1.48), knock(244, 0.053, 147, 76), sweep(1810, 820, 0.06, 71, 76)],
  reveal: [sweep(720, 4200, 0.112, 183), sweep(3300, 1200, 0.085, 149, 52), knock(185, 0.037, 101, 91)],
  finish: [sweep(3200, 800, 0.105, 143), knock(172, 0.079, 145, 62), sweep(932, 550, 0.112, 82, 65)],
  success: [knock(385, 0.059, 136, 0, 1.04), knock(1147, 0.022, 75), sweep(2000, 4300, 0.068, 88)],
  error: [sweep(1450, 520, 0.105, 132), knock(160, 0.06, 115, 12, 1.65), sweep(850, 480, 0.059, 89, 72)],
};

export type Cue = keyof typeof contacts | number;

// Only the local writer's confirmed receipt earns the tuned wooden bar.
// Changing the strike on alternate rounds varies its colour, never its pitch.
const bars = [293.66, 329.63, 369.99, 440, 493.88];
export function contact(cue: Cue, round: number) {
  if (typeof cue !== 'number') return contacts[cue];
  const hz = bars[cue - 1];
  if (!hz) return [];
  return [
    sweep(1130, 4520, 0.122, 114),
    sweep(3900, 590, 0.095, 103, 26),
    knock(143, 0.081, 108, 43, 1.7),
    knock(hz, 0.098, 256, 51, 1.018),
    knock(hz * 3.96, round % 2 ? 0.017 : 0.023, 75, 51, 1.015),
  ];
}
