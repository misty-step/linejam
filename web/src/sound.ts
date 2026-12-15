import { isEmblem } from '../../shared/rules.ts';
import { contact, type Cue } from './feedback.ts';

function makeInstrument() {
  const audio = new AudioContext({ latencyHint: 'interactive' });
  const noise = audio.createBuffer(1, audio.sampleRate, audio.sampleRate);
  const samples = noise.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;

  // Keep only three odd harmonics of a square wave. The small, rounded
  // edge sounds like a console even at low volume on a phone speaker.
  const pulse = audio.createPeriodicWave(new Float32Array(6), new Float32Array([0, 1, 0, 0.27, 0, 0.09]));

  const output = audio.createDynamicsCompressor();
  output.threshold.value = -18;
  output.knee.value = 6;
  output.ratio.value = 4;
  output.attack.value = 0.003;
  output.release.value = 0.08;
  output.connect(audio.destination);
  let bus: GainNode | undefined;

  // Cut off even the parts of an impact that haven't started yet.
  function stop() {
    if (!bus) return;
    const old = bus;
    bus = undefined;
    old.gain.setTargetAtTime(0, audio.currentTime, 0.003);
    setTimeout(() => old.disconnect(), 40);
  }

  function strike(cue: Cue, round: number, pan: number) {
    if (!bus) {
      bus = audio.createGain();
      bus.connect(output);
    }
    const stereo = audio.createStereoPanner();
    stereo.pan.value = pan;
    stereo.connect(bus);
    const now = audio.currentTime + 0.004;
    const pressure = 0.88 + Math.random() * 0.24;
    // Vary the texture and weight of each strike. Keep the synth in tune.
    const pitch = 1 + (Math.random() - 0.5) * (typeof cue === 'number' ? 0.007 : 0.095);
    for (const layer of contact(cue, round)) {
      const at = now + layer.delay / 1000;
      const duration = layer.duration / 1000;
      const pixel = 'pixel' in layer;
      const tuning = pixel ? 1 : pitch;
      const env = audio.createGain();
      const attack = layer.noise ? duration * 0.09 : pixel ? 0.004 : 0.002;
      env.gain.setValueAtTime(0, at);
      env.gain.linearRampToValueAtTime(layer.level * pressure, at + attack);
      env.gain.exponentialRampToValueAtTime(0.00001, at + duration);
      env.connect(stereo);

      const shape = layer.noise ? audio.createBiquadFilter() : audio.createOscillator();
      shape.frequency.setValueAtTime(layer.from * tuning, at);
      shape.frequency.exponentialRampToValueAtTime(layer.to * tuning, at + (pixel ? 0.024 : duration * 0.43));
      shape.connect(env);
      if (shape instanceof BiquadFilterNode) {
        shape.type = 'bandpass';
        shape.Q.value = 0.85 + Math.random() * 0.38;
        const source = audio.createBufferSource();
        source.buffer = noise;
        source.connect(shape);
        source.start(at, Math.random() * (1 - duration), duration);
      } else {
        if (pixel) shape.setPeriodicWave(pulse);
        shape.start(at);
        shape.stop(at + duration);
      }
    }
  }
  return { audio, strike, stop };
}

let instrument: ReturnType<typeof makeInstrument> | undefined;
let muted: () => boolean = () => false;
let pan = 0;
let generation = 0;

export function stopSound(): void {
  generation++;
  instrument?.stop();
}

export async function play(cue: Cue, round = 0): Promise<void> {
  if (muted() || document.hidden || !navigator.userActivation?.hasBeenActive) return;
  try {
    const stamp = ++generation;
    const { audio, strike } = (instrument ??= makeInstrument());
    if (audio.state !== 'running') {
      // Never replay a backlog after a browser interruption or a mute.
      const start = performance.now();
      await audio.resume();
      if (generation !== stamp || document.hidden || muted() || performance.now() - start > 180) return;
    }
    strike(cue, round, pan);
  } catch {
    // Audio can be disabled at the device. Never hold up the gesture.
    stopSound();
  }
}

const controls = 'button, a[href], input, textarea';
function control(event: Event) {
  if (!event.isTrusted || !(event.target instanceof Element)) return;
  const el = event.target.closest<HTMLElement>(controls);
  if (el && !el.matches(':disabled, [aria-disabled="true"], [data-action="sound"]')) return el;
}

/** Only physical gestures come through here. The application calls play for
 * confirmed results, so a retry, redraw or remote player never makes a noise. */
export function installFeedback(isMuted: () => boolean): void {
  muted = isMuted;
  let hovered: HTMLElement | undefined;
  let held = false;
  let ready = false;
  let dragX = 0;
  let lastBrush = -Infinity;
  let lastStroke = -Infinity;
  function locate(event: PointerEvent) {
    pan = Math.max(-0.38, Math.min(0.38, (event.clientX / innerWidth - 0.5) * 0.76));
  }
  document.addEventListener('visibilitychange', () => {
    held = false;
    hovered = undefined;
    if (document.hidden) stopSound();
  });
  document.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || event.button !== 0 || !control(event)) return;
    held = false;
    locate(event);
    dragX = event.clientX;
    const el = control(event)!;
    void play(el.matches('[data-pass].is-ready') ? 'lift' : 'press');
  });
  // Listen to movement, never pointerover, which can also fire on a redraw
  // under a stationary cursor. Travel and time both limit repeated friction.
  document.addEventListener('pointermove', (event) => {
    if (!event.isTrusted || !event.isPrimary) return;
    const el = control(event);
    const previous = hovered;
    hovered = el;
    if (!el) return;
    const sliding = el.matches('[data-pass].is-dragging');
    if (sliding) {
      if (Math.abs(event.clientX - dragX) < 21 || event.timeStamp - lastBrush < 35) return;
      dragX = event.clientX;
    } else if (event.buttons || event.pointerType !== 'mouse' || previous === el || event.timeStamp - lastBrush < 92) {
      return;
    }
    locate(event);
    lastBrush = event.timeStamp;
    void play(sliding ? 'slide' : 'brush');
  });
  // Capture the control before a busy render can disable it. A pointer on
  // Pass already made contact and may be sending a compatibility click
  // after a cancelled drag. Its only release sound is the server receipt.
  document.addEventListener(
    'click',
    (event) => {
      const el = control(event);
      if (!el || held || (event.detail && el.hasAttribute('data-pass'))) return;
      if (el.matches('[data-action="thread"]'))
        void play(el.getAttribute('aria-expanded') === 'true' ? 'tuck' : 'turn');
      else if (el.matches('.ink-choice')) void play('ink');
      else if (el.matches('[data-action="studio"],[data-action="type-size"]')) void play('turn');
      else if (el.matches('[data-action="theme"]')) void play('switch');
      else if (isEmblem(el.dataset.emblem)) void play(el.dataset.emblem);
      else if (el.matches('a, [data-action="menu"], [data-action="open-poem"], [data-action="help"]'))
        void play('page');
      else void play('tap');
    },
    true
  );
  document.addEventListener(
    'keydown',
    (event) => {
      if (!event.isTrusted) return;
      held = event.repeat;
      pan = 0;
      if (held || event.isComposing) return;
      const el = control(event);
      if (event.key === 'Escape' && document.querySelector('dialog[open], .menu')) void play('page');
      if (event.key === 'Tab' || (event.key.startsWith('Arrow') && el?.matches('[role="menuitem"]')))
        void play('brush');
      if (event.key === 'Enter' && el?.matches('textarea, input')) void play('press');
    },
    true
  );
  // The picker handles arrows on the root. Listen on the way back up so
  // we hear the newly selected character, including when the row wraps.
  document.addEventListener('keydown', (event) => {
    if (event.repeat || event.isComposing || !event.key.startsWith('Arrow') || !control(event)?.dataset.emblem) return;
    const selected = document.activeElement;
    if (selected instanceof HTMLElement && isEmblem(selected.dataset.emblem)) void play(selected.dataset.emblem);
  });
  document.addEventListener('keyup', () => {
    held = false;
  });

  function fits(event: Event) {
    const field = control(event);
    return !!field?.closest('form')?.querySelector('[data-pass].is-ready');
  }
  document.addEventListener('beforeinput', (event) => {
    ready = fits(event);
  });
  document.addEventListener('input', (event) => {
    const el = control(event);
    if (!el || held || !(event instanceof InputEvent) || event.isComposing) return;
    const fit = !ready && fits(event);
    if (!fit && event.timeStamp - lastStroke < 58) return;
    lastStroke = event.timeStamp;
    if (fit) void play('fit');
    else if (event.inputType.startsWith('delete')) void play('erase');
    else if (event.data === ' ') void play('space');
    else void play(el.matches('[data-input="code"]') ? 'tap' : 'pencil');
  });
}
