// One plucked note per new line. The five word counts form a major pentatonic scale.
const NOTES = [293.66, 329.63, 369.99, 440, 493.88];
const CUES = { tap: [220], heart: [440, 587.33], reveal: [293.66, 440, 587.33] };
let context: AudioContext | undefined;

export function play(action: keyof typeof CUES | number): void {
  if (!navigator.userActivation?.hasBeenActive) return;
  try {
    const audio = (context ??= new AudioContext());
    if (audio.state === 'suspended') void audio.resume().catch(() => {});
    const notes = typeof action === 'number' ? [NOTES[action - 1]!] : CUES[action];
    const start = audio.currentTime;
    for (const [i, frequency] of notes.entries()) {
      const at = start + i * 0.055;
      const duration = action === 'tap' ? 0.06 : 0.24;
      // A short upper partial gives the attack a wooden click, then leaves the note alone.
      for (const [ratio, level, decay] of [
        [1, 0.055, duration],
        [2.76, 0.014, 0.045],
      ] as const) {
        const tone = audio.createOscillator();
        const volume = audio.createGain();
        tone.frequency.value = frequency * ratio;
        volume.gain.setValueAtTime(0, at);
        volume.gain.linearRampToValueAtTime(level, at + 0.005);
        volume.gain.exponentialRampToValueAtTime(0.0001, at + decay);
        tone.connect(volume).connect(audio.destination);
        tone.start(at);
        tone.stop(at + decay);
      }
    }
  } catch {
    // The visual acknowledgement stands on its own when audio is unavailable.
  }
}
