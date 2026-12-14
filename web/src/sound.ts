import { ROUNDS } from '../../shared/rules.ts';
import type { PoemLine } from '../../shared/types.ts';

import { BEAT_MS, SCALE, scorePoem } from './score.ts';

let instrument: ReturnType<typeof makeInstrument> | undefined;

function makeInstrument() {
  const audio = new AudioContext({ latencyHint: 'interactive' });
  const noise = audio.createBuffer(1, audio.sampleRate, audio.sampleRate);
  const samples = noise.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;

  const output = audio.createDynamicsCompressor();
  output.threshold.value = -13;
  output.knee.value = 6;
  output.ratio.value = 5;
  output.attack.value = 0.002;
  output.release.value = 0.1;
  output.connect(audio.destination);
  let bus: GainNode | undefined;

  // All scheduled voices share this bus. Disconnecting it also cancels future beats.
  function stop() {
    if (!bus) return;
    const old = bus;
    bus = undefined;
    old.gain.setTargetAtTime(0, audio.currentTime, 0.004);
    setTimeout(() => old.disconnect(), 45);
  }

  function shape(node: AudioNode, at: number, level: number, duration: number, attack: number, pan: number) {
    if (!bus) {
      bus = audio.createGain();
      bus.connect(output);
    }
    const env = audio.createGain();
    env.gain.setValueAtTime(0, at);
    env.gain.linearRampToValueAtTime(level, at + attack);
    env.gain.exponentialRampToValueAtTime(0.00001, at + duration);
    node.connect(env);
    if (pan) {
      const stereo = audio.createStereoPanner();
      stereo.pan.value = pan;
      env.connect(stereo).connect(bus);
    } else env.connect(bus);
  }

  function tone(at: number, hz: number, level: number, duration: number, pan: number, bend = 1, attack = 0.004) {
    const osc = audio.createOscillator();
    osc.frequency.setValueAtTime(hz * bend, at);
    if (bend !== 1) osc.frequency.exponentialRampToValueAtTime(hz, at + Math.min(0.065, duration * 0.48));
    shape(osc, at, level, duration, attack, pan);
    osc.start(at);
    osc.stop(at + duration);
  }

  function grain(at: number, hz: number, level: number, duration: number, pan = 0, attack = 0.002, end = hz) {
    const src = audio.createBufferSource();
    src.buffer = noise;
    const band = audio.createBiquadFilter();
    band.type = 'bandpass';
    band.Q.value = 0.8;
    band.frequency.setValueAtTime(hz, at);
    band.frequency.exponentialRampToValueAtTime(end, at + duration * 0.65);
    shape(src.connect(band), at, level, duration, attack, pan);
    src.start(at, Math.random() * (1 - duration));
    src.stop(at + duration);
  }

  function note(at: number, midi: number, v: number, pan = 0) {
    const hz = 440 * 2 ** ((midi - 69) / 12);
    // Wooden bar, two slightly off-harmonic overtones and the mallet strike.
    tone(at, hz, 0.139 * v, 0.31, pan, 1.026, 0.002);
    tone(at, hz * 3.96, 0.034 * v, 0.086, pan);
    tone(at, hz * 1.99, 0.046 * v, 0.145, pan);
    grain(at, 1700, 0.09 * v, 0.033, pan);
  }

  function rustle(at: number, x: number, v: number) {
    const pan = (x - 0.5) * 0.7;
    grain(at, 1100 + x * 2200, 0.145 * v, 0.094, pan, 0.006, 5500);
    grain(at + 0.022, 4100, 0.067 * v, 0.066, pan, 0.004, 740);
  }

  function stamp(at: number, v: number) {
    rustle(at, 0.12, 0.9 * v);
    tone(at + 0.048, 161, 0.157 * v, 0.126, 0, 1.8);
    grain(at + 0.048, 650, 0.26 * v, 0.083);
    grain(at + 0.085, 3000, 0.098 * v, 0.042, 0.28);
  }

  return { audio, note, rustle, stamp, stop };
}

export function stopSound(): void {
  instrument?.stop();
}

function schedule<T>(run: (voice: ReturnType<typeof makeInstrument>, now: number) => T): T | undefined {
  if (!navigator.userActivation?.hasBeenActive || document.hidden) return;
  try {
    const voice = (instrument ??= makeInstrument());
    const { audio } = voice;
    if (audio.state !== 'running') void audio.resume().catch(voice.stop);
    return run(voice, audio.currentTime);
  } catch {
    // Audio may be unavailable even after activation. Keep the game playable.
    stopSound();
  }
}

export function play(action: 'tap' | 'heart' | 'reveal' | number, round = 0): void {
  schedule(({ note, rustle, stamp }, now) => {
    const at = now + (now < 0.08 ? 0.065 : 0.006);
    if (typeof action === 'number') {
      const pitch = SCALE[action - 1]!;
      stamp(at, 0.94);
      note(at + 0.057, pitch, 0.96, round % 2 ? 0.22 : -0.22);
      if (round === Math.floor(ROUNDS / 2) || round === ROUNDS - 1) note(at + 0.15, pitch - 12, 0.58);
    } else if (action === 'tap') {
      rustle(at, 0.5, 0.57);
    } else if (action === 'heart') {
      note(at, SCALE[2]!, 0.52, -0.2);
      note(at + 0.094, SCALE[4]!, 0.7, 0.2);
    } else {
      stamp(at, 0.72);
      [0, 1, 4].forEach((step, i) => note(at + 0.062 + i * 0.079, SCALE[step]!, 0.66, (i - 1) * 0.19));
      note(at + 0.218, SCALE[0]! - 12, 0.7);
    }
  });
}

/** One onset per line, then the end. All times relative to this gesture, in milliseconds. */
export function playPoem(lines: PoemLine[]): number[] {
  if (lines.length !== ROUNDS) return [];
  return (
    schedule(({ note, rustle, stamp, stop }, now) => {
      stop();
      const phrases = scorePoem(lines);
      phrases.forEach(({ onset, lead, reply, stress, pan, shape }, i) => {
        const at = now + onset / 1000;
        const last = i === ROUNDS - 1;
        const strong = i === Math.floor(ROUNDS / 2) || last;
        if (i % 4 === 0) stamp(at, 0.63);
        else rustle(at, 0.5 + pan, 0.54);
        note(at + 0.014, lead, stress * (strong ? 1.02 : 0.89), pan);
        note(at + 0.026, lead - 12, 0.54, -pan);
        if (last) {
          note(at + 0.186, lead + 7, 0.51, -0.22);
          note(at + 0.345, lead + 12, 0.68, 0.22);
          stamp(at + 0.59, 0.49);
        } else {
          const beat = BEAT_MS / 1000;
          note(at + beat * (shape % 2 ? 0.5 : 0.625), reply, 0.47, -pan);
          if (shape % 3 === 0) note(at + beat * 0.8, lead + 12, 0.28, pan);
        }
      });
      return [...phrases.map((p) => p.onset), phrases[ROUNDS - 1]!.onset + 990];
    }) ?? []
  );
}
