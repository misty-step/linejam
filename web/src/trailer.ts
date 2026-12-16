/** Choose one cut at the user's tap. Keep the player outside the patched game tree. */
export function showTrailer(host: HTMLElement, muted: boolean): void {
  const tall = matchMedia('(orientation: portrait)').matches;
  const src = tall ? '/film/tall.mp4' : '/film/wide.mp4';
  const modal = document.createElement('dialog');
  modal.className = 'cinema';
  modal.setAttribute('aria-label', 'Linejam trailer');
  modal.innerHTML = `
    <div class="screening">
      <div class="cinema-bar">
        <button class="leave-film" aria-label="Close trailer" autofocus>✕ <span>Close</span></button>
        <button class="play-game">Play Linejam →</button>
      </div>
      <video class="${tall ? 'tall' : 'wide'}" playsinline controls poster="${tall ? '/film/vertical.png' : '/film/cover.png'}" aria-label="A Warmer Shade of Blue">
        <track kind="captions" srclang="en" label="English" src="/film/en.vtt">
      </video>
      <p role="alert" hidden>Couldn’t play the trailer. <a href="${src}">Open the film directly</a></p>
    </div>`;
  const video = modal.querySelector('video')!;
  video.muted = muted;
  // The gold key settles into position after the last wipe. Keep the same
  // keyboard target on the closing scene, and restore it above the film on replay.
  const syncKey = () => modal.classList.toggle('end-card', video.currentTime >= 32.84 && !video.error);
  video.addEventListener('timeupdate', syncKey);
  video.addEventListener('seeking', syncKey);
  video.addEventListener('error', () => {
    if (!modal.open) return;
    syncKey();
    video.hidden = true;
    modal.querySelector('p')!.hidden = false;
  });
  modal.querySelector('.leave-film')!.addEventListener('click', () => modal.close());
  modal.querySelector('.play-game')!.addEventListener('click', () => {
    modal.close();
    document.querySelector<HTMLElement>('.b-deck')?.scrollIntoView({ block: 'end' });
    const name = document.querySelector<HTMLInputElement>('#pen-name');
    const next = name?.value.trim() ? document.querySelector<HTMLElement>('[data-action="create"]:enabled') : null;
    (next ?? name)?.focus({ preventScroll: true });
  });
  modal.addEventListener('click', (e) => {
    if (e.target === modal) modal.close();
  });
  modal.addEventListener('close', () => {
    video.pause();
    video.removeAttribute('src');
    video.load();
    modal.remove();
  });
  host.append(modal);
  modal.showModal();
  video.src = src;
  // If the browser requires a second gesture, its native play control is available.
  void video.play().catch(() => {});
}
