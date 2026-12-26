import { play } from './sound.ts';
import { mark } from './icons.ts';

// The tactile threshold and the release must agree, including on diagonal drags.
function inRange(button: HTMLButtonElement, dx: number, dy: number): boolean {
  return dx >= button.clientWidth / 3 && Math.abs(dy) <= button.clientHeight;
}

// A drag is an alternative to activating the submit button. Its form is
// keyed by assignment, so a late release cannot send the next round's draft.
export function installFlick(root: HTMLElement): void {
  const tapSlop = 9;
  let drag:
    { start: PointerEvent; button: HTMLButtonElement; travel: number; moved: boolean; snapped: boolean } | undefined;
  let suppress: HTMLButtonElement | undefined;

  root.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || event.button !== 0) return;
    suppress = undefined;
    const button = (event.target as Element).closest<HTMLButtonElement>('button[data-pass].is-ready:enabled');
    if (!button) return;
    event.preventDefault(); // Keep focus in the composer if the writer pulls back.
    button.setPointerCapture(event.pointerId);
    const arrow = button.querySelector<HTMLElement>('.pass-arrow')!;
    const travel = button.clientWidth - arrow.offsetWidth - 2 * arrow.offsetLeft;
    drag = { start: event, button, travel, moved: false, snapped: false };
  });

  root.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.start.pointerId) return;
    const dx = event.clientX - drag.start.clientX;
    const dy = event.clientY - drag.start.clientY;
    drag.moved ||= Math.hypot(dx, dy) > tapSlop;
    if (!drag.moved) return;
    drag.button.classList.add('is-dragging');
    const armed = inRange(drag.button, dx, dy);
    drag.button.classList.toggle('is-armed', armed);
    if (armed && !drag.snapped && event.isTrusted) {
      drag.snapped = true;
      void play('snap');
    }
    drag.button.style.setProperty('--bank', `${Math.max(-16, Math.min(12, dy * 0.8 - dx * 0.05))}deg`);
    drag.button.style.setProperty('--travel', `${Math.max(0, Math.min(dx, drag.travel))}px`);
  });

  function release(event: PointerEvent): void {
    if (!drag || event.pointerId !== drag.start.pointerId) return;
    const { button, start, moved } = drag;
    drag = undefined;
    button.classList.remove('is-dragging', 'is-armed');
    button.style.removeProperty('--travel');
    button.style.removeProperty('--bank');
    const dx = event.clientX - start.clientX;
    const dy = event.clientY - start.clientY;
    if (event.type === 'pointerup' && !moved && Math.hypot(dx, dy) <= tapSlop) return;
    suppress = button;
    if (
      event.type === 'pointerup' &&
      root.contains(button) &&
      button.matches('.is-ready:enabled') &&
      inRange(button, dx, dy)
    ) {
      button.form?.requestSubmit(button);
    } else if (moved && event.type === 'pointerup' && root.contains(button)) void play('spring');
  }
  root.addEventListener('pointerup', release);
  root.addEventListener('pointercancel', release);
  root.addEventListener('lostpointercapture', release);

  // Some pointers also produce a click after a drag, even a cancelled one.
  // A new press clears this guard. Keyboard and assistive clicks always work.
  root.addEventListener('click', (event) => {
    if (event.detail && suppress?.contains(event.target as Node)) event.preventDefault();
  });
}

// The last writer can already be looking at the next round when the receipt
// arrives. Keep the heart animation independent of the old form and its draft.
export function acknowledgePass(origin: DOMRect): void {
  if (document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const letter = document.createElement('span');
  letter.innerHTML = mark();
  letter.className = 'dispatch';
  letter.setAttribute('aria-hidden', 'true');
  letter.style.left = `${origin.x + origin.width / 2}px`;
  letter.style.top = `${origin.y + origin.height / 2}px`;
  document.body.append(letter);
  void Promise.allSettled(letter.getAnimations().map((motion) => motion.finished)).then(() => letter.remove());
}
