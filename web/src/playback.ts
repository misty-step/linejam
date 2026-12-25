import type { Cue } from './feedback.ts';

interface Instrument {
  audio: { readonly state: string; resume(): Promise<void> };
  strike(cue: Cue, round: number, pan: number): void;
  stop(): void;
}

/** One pending contact, even if the audio device takes several gestures to wake. */
export function createPlayback(makeInstrument: () => Instrument, silent: () => boolean) {
  let instrument: Instrument | undefined;
  let resuming = false;
  let pending: (() => void) | undefined;

  function stop() {
    pending = undefined;
    instrument?.stop();
  }

  async function play(cue: Cue, round: number, pan: number) {
    if (silent()) return;
    try {
      const { audio, strike } = (instrument ??= makeInstrument());
      if (resuming || audio.state !== 'running') {
        // The click replaces its press. A passing hover mustn't replace either.
        if (!pending || cue !== 'brush') pending = () => strike(cue, round, pan);
        if (resuming) return;
        resuming = true;
        await audio.resume();
        resuming = false;
        const latest = pending;
        pending = undefined;
        if (!silent() && audio.state === 'running') latest?.();
        return;
      }
      strike(cue, round, pan);
    } catch {
      // A disabled device must never block play. A later gesture can try again.
      resuming = false;
      stop();
    }
  }

  return { play, stop };
}
