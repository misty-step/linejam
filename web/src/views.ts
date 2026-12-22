import { valley, wordmark } from './valley.ts';
import { EMBLEMS, ROUNDS, ROUND_WORDS, emblemName, wordCountMessage } from '../../shared/rules.ts';
import type { CirclePoemView, PoemLine, PoemView, RecapView, RoomView } from '../../shared/types.ts';
import { emblem, icons, mark } from './icons.ts';
import { esc } from './morph.ts';
import { qrSvg } from './qr.ts';
import { lineBusyKey, shownPoem, type State } from './state.ts';

export const DISCLOSURE = 'Anyone with this link can read this poem';
export const RECAP_DISCLOSURE = 'Anyone with this link can read every poem';

const THEME_ICON = { system: icons.system, light: icons.light, dark: icons.dark };
const THEME_NAME = { system: 'System', light: 'Light', dark: 'Dark' };
const PRESENCE_LABEL = { present: '', reconnecting: 'Reconnecting', away: 'Away' };

function flash(state: State, key: string): string {
  const f = state.flash[key];
  return `<p class="action-status${f?.kind === 'error' ? ' is-error' : ''}" role="status" data-flash="${key}">${f ? esc(f.text) : ''}</p>`;
}

function nudge(state: State, key: string): string {
  return state.nudge === key ? ' nudge' : '';
}

// ───────────────────────── top bar ─────────────────────────

function menu(state: State): string {
  const room = state.route.name === 'room' ? state.room : null;
  const accountText = state.account.user ? 'Account' : state.account.signIn.enabled ? 'Sign in' : 'Account';
  const items: string[] = [
    `<button class="menu-item" role="menuitem" data-action="help">How to play</button>`,
    `<a class="menu-item" role="menuitem" href="/poems" data-link>Your poems</a>`,
    `<a class="menu-item" role="menuitem" href="/account" data-link>${accountText}</a>`,
  ];
  if (room && room.phase !== 'closed') {
    if (room.you.isHost && room.phase === 'writing') {
      items.push(`<button class="menu-item is-danger" role="menuitem" data-action="end-game">End game</button>`);
    }
    if (room.you.isHost && (room.phase === 'lobby' || room.phase === 'complete')) {
      items.push(`<button class="menu-item is-danger" role="menuitem" data-action="close-room">Close room</button>`);
    }
    items.push(`<button class="menu-item is-danger" role="menuitem" data-action="leave-room">Leave room</button>`);
  }
  return `<div class="menu" role="menu" aria-label="Room options">${items.join('')}</div>`;
}

function topbar(state: State): string {
  const room = state.route.name === 'room' && state.room && state.room.phase !== 'closed' ? state.room : null;
  const home = state.route.name === 'landing';
  const signedIn = Boolean(state.account.user);
  const signInOn = state.account.signIn.enabled;
  const accountName = state.account.profile?.penName || state.penName || 'Account';
  const accountLink =
    !room && (signedIn || signInOn)
      ? signedIn
        ? `<a class="quick quick-account is-signed-in" href="/account" data-link aria-label="Account: ${esc(accountName)}">${emblem(state.account.profile?.emblem ?? state.emblem)}<span class="quick-label">${esc(accountName)}</span></a>`
        : `<a class="quick quick-account" href="/account" data-link>${icons.user}Sign in</a>`
      : '';
  return `<header class="topbar${home ? ' at-home' : ''}">
    <a class="brand" href="/" data-link aria-label="Linejam home">${home ? mark() : wordmark()}</a>
    ${room ? `<span class="code-badge" aria-label="Room code ${esc(room.code)}">${esc(room.code)}</span>` : ''}
    <div class="topbar-actions">
      ${!room ? `<a class="quick" href="/poems" data-link>${icons.book}Your poems</a>${home ? '' : `<button class="quick" data-action="help">${icons.help}How to play</button>`}${accountLink}` : ''}
      <button class="icon-btn theme-btn" data-action="theme" aria-label="Theme: ${THEME_NAME[state.theme]}" title="Theme: ${THEME_NAME[state.theme]}">${THEME_ICON[state.theme]}<span class="theme-name" data-key="${state.theme}">${THEME_NAME[state.theme]}</span></button>
      <button class="icon-btn" data-action="sound" aria-pressed="${state.muted}" aria-label="${state.muted ? 'Enable sound' : 'Mute sound'}" title="${state.muted ? 'Sound off' : 'Sound on'}">${state.muted ? icons.soundOff : icons.soundOn}</button>
      <div class="menu-wrap">
        <button class="icon-btn" id="menu-button" data-action="menu" aria-haspopup="menu" aria-expanded="${state.menuOpen}" aria-label="Room options" title="Room options">${icons.menu}</button>
        ${state.menuOpen ? menu(state) : ''}
      </div>
    </div>
  </header>`;
}

// ───────────────────────── landing ─────────────────────────

const trailerLabel = (label: string) =>
  `<svg width="14" height="16" viewBox="0 0 7 8" fill="currentColor" aria-hidden="true"><path d="M0 0h2v1h2v1h1v1h2v2H5v1H4v1H2v1H0z"/></svg>${label}<span class="runtime">0:36</span>`;

function preview(): string {
  return `<section id="trailer" class="film-scene" aria-label="Linejam trailer">
    <div class="film-stage">
      <div class="film-invite">
        <p class="film-poem">
          <span>${emblem('vesper')}<i>Yesterday</i></span>
          <span>${emblem('loom')}the laundromat</span>
          <span>${emblem('vesper')}swallowed my sweater</span>
        </p>
        <p class="film-pitch">Each friend sees just the last line. Nine rounds later, everyone has a poem to read aloud.</p>
        <button class="btn btn-primary" aria-label="See how it ends · Watch trailer, 36 seconds" data-action="trailer" aria-haspopup="dialog">${trailerLabel('See how it ends')}</button>
      </div>
      <div class="film-art" aria-hidden="true">
        <img class="film-moon" src="/film/moon.png" alt="" width="170" height="170" loading="lazy" />
        <img class="film-call" src="/film/call.png" alt="" width="392" height="460" loading="lazy" />
      </div>
    </div>
  </section>`;
}

function landing(state: State): string {
  const code = state.route.name === 'landing' ? state.route.code : '';
  const guestBlocked = state.guest.status === 'invalid' || state.guest.status === 'offline';
  const disabled = state.entryBusy !== null || guestBlocked || state.guest.status === 'checking';
  const recovery =
    state.guest.status === 'invalid'
      ? `<div class="recovery" role="alert"><p>Session expired</p><button class="btn btn-secondary" data-action="fresh-guest">Start fresh</button></div>`
      : state.guest.status === 'offline'
        ? `<div class="recovery" role="alert"><p>No connection</p><button class="btn btn-secondary" data-action="retry-guest">Retry</button></div>`
        : '';
  const picker = EMBLEMS.map(
    (id) =>
      `<button type="button" class="emblem-option face" role="radio" aria-checked="${state.emblem === id}" aria-label="${emblemName(id)}" tabindex="${state.emblem === id ? 0 : -1}" data-action="emblem" data-emblem="${id}">${emblem(id)}</button>`
  ).join('');
  const joining = state.route.name === 'landing' && state.route.joining;
  const buttons = joining
    ? `<form id="join" class="join" data-form="join" novalidate>
        <div class="field${nudge(state, 'code')}">
          <label for="room-code">Room code</label>
          <input id="room-code" class="input code-input" type="text" name="code" placeholder="ABCD" value="${esc(code)}" maxlength="9" autocomplete="off" autocapitalize="characters" spellcheck="false" enterkeyhint="go" data-input="code" aria-invalid="${Boolean(state.errors.code)}" aria-describedby="room-code-error" />
          <p class="field-error" id="room-code-error" role="alert">${esc(state.errors.code ?? '')}</p>
        </div>
        <button class="btn btn-primary" data-action="join" type="submit" ${disabled ? 'disabled' : ''}>${state.entryBusy === 'join' ? 'Joining…' : 'Join'}</button>
      </form>`
    : `<div class="entry-actions">
      <button class="btn btn-primary" data-action="create" ${disabled ? 'disabled' : ''}>${state.entryBusy === 'create' ? 'Opening…' : 'New room'}</button>
      <button class="btn btn-secondary" data-action="join-form" ${state.entryBusy ? 'disabled' : ''}>Join</button>
      </div>`;
  const stripe = '<span class="b-line" aria-hidden="true"></span>';
  return `<main class="screen landing b-home" data-key="landing">
      <section class="b-world" aria-label="Linejam">
        ${valley('home')}
        <div class="b-intro"><h1>${wordmark()}</h1>
          <p>${code ? `Join room <span class="mono">${esc(code)}</span>` : 'A poetry game for <span class="mono">2–8</span> friends'}</p>
        </div>
      </section>
      <section class="b-deck" aria-label="Rooms">
        <i class="b-screw" aria-hidden="true"></i><i class="b-screw" aria-hidden="true"></i>
        <div class="b-keys">
          <div class="field namebox${nudge(state, 'penName')}">
            <label for="pen-name">Pen name</label>
            <input id="pen-name" class="input" type="text" name="penName" placeholder="Your name" value="${esc(state.penName)}" maxlength="40" autocomplete="nickname" autocapitalize="words" spellcheck="false" ${joining ? 'form="join" enterkeyhint="go"' : 'enterkeyhint="done"'} data-input="pen-name" aria-invalid="${Boolean(state.errors.penName)}" aria-describedby="pen-name-error" />
            <p class="field-error" id="pen-name-error" role="alert">${esc(state.errors.penName ?? '')}</p>
          </div>
          <div class="field faces">
            <div class="picker-head"><span id="emblem-label">Emblem</span><span class="stamp-name" data-key="${state.emblem}">${emblemName(state.emblem)}</span></div>
            <div class="emblems" role="radiogroup" aria-labelledby="emblem-label">${picker}</div>
          </div>
          ${buttons}
        </div>
        ${recovery}${flash(state, 'create')}
        <div class="b-tip">${stripe}${joining ? (code ? '<a class="learn" href="/" data-link>Back</a>' : '<button class="learn" data-action="join-form">Back</button>') : `<button class="watch" data-action="trailer" aria-haspopup="dialog">${trailerLabel('Watch trailer')}</button>`}
          <button class="learn" data-action="help">How to play</button>${stripe}</div>
      </section>
    </main>
    ${joining ? '' : preview()}
    <footer class="studio-end">
      <div class="studio-index">
        <div><a class="studio-credit" href="https://mistystep.io" target="_blank" rel="noopener">
          <img class="ms-day" width="32" height="32" src="/studio.svg" alt="" /><img class="ms-night" width="32" height="32" src="/studio-night.svg" alt="" />
          <span>A game by <b>Misty Step</b></span>${icons.arrow}</a>
          <h2>Pass it on.</h2></div>
        <nav aria-label="More Linejam">
          <button data-action="help">How to play</button>
          <a href="/poems" data-link>Your poems</a>
          ${state.account.user || state.account.signIn.enabled ? `<a href="/account" data-link>${state.account.user ? 'Account' : 'Sign in'}</a>` : ''}
          <a href="/privacy">Privacy Policy</a>
          <a href="/terms">Terms of Service</a>
          <button data-action="to-top">Back to top</button>
        </nav>
      </div>
      <div class="valley-end">${valley('footer')}</div>
    </footer>`;
}

// ───────────────────────── lobby ─────────────────────────

function roster(room: RoomView): string {
  const seats = room.members
    .map(
      (m) => `<li class="member" data-key="m${m.seat}">
        ${emblem(m.emblem, { you: m.isYou })}
        <span class="member-name">${esc(m.penName)}</span>
        ${m.isYou ? '<span class="tag">You</span>' : ''}
        ${m.isHost ? '<span class="tag tag-host">Host</span>' : ''}
        ${m.presence !== 'present' ? `<span class="presence">${PRESENCE_LABEL[m.presence]}</span>` : ''}
      </li>`
    )
    .join('');
  return seats;
}

function lobby(state: State, room: RoomView): string {
  const joinUrl = `${location.origin}/join?code=${room.code}`;
  const start = room.you.isHost
    ? `<button class="btn btn-primary" data-action="start" ${room.startBlocker || state.busy.start ? 'disabled' : ''} aria-describedby="start-note">${state.busy.start ? 'Starting…' : 'Start game'}</button>
       <p class="note" id="start-note">${room.startBlocker === 'need_players' ? 'Need 2 players' : ''}</p>`
    : `<p class="note" id="start-note">Waiting for host</p>`;
  return `<main class="screen lobby" data-key="lobby">
    <div class="spread spread-lobby">
      <section class="sheet invite" aria-label="Invitation">
        <div class="postmark"><h1 class="label">Room code</h1></div>
        <button class="code-copy" data-action="copy-code" aria-label="Copy room code ${esc(room.code)}">
          <span class="code-big">${esc(room.code)}</span>
          <span class="code-hint${state.flash['copy-code']?.kind === 'error' ? ' is-error' : ''}" role="status" data-flash="copy-code">${esc(state.flash['copy-code']?.text ?? 'Copy')}</span>
        </button>
        <div class="qr-plate" role="img" aria-label="QR code to join room ${esc(room.code)}" data-qr="${esc(joinUrl)}">${qrSvg(joinUrl)}</div>
        <button class="btn btn-secondary" data-action="share-invite">Share invite</button>
        ${flash(state, 'share-invite')}
      </section>
      <section class="players" aria-label="Players">
        <h2 class="title">Gather round.</h2>
        <div class="sheet-head">
          <p class="label">Players</p>
          <span class="count" aria-label="${room.members.length} of ${room.capacity} players">${room.members.length}/${room.capacity}</span>
        </div>
        <ul class="roster">${roster(room)}</ul>
        ${start}
        ${flash(state, 'start')}
        <p class="brief">${icons.thread}<span>Each writer gets a hidden thread. Leave clues in your lines and guess the threads after the readings.</span></p>
      </section>
    </div>
  </main>`;
}

// ───────────────────────── writing ─────────────────────────

function cadence(round: number): string {
  return `<ol class="cadence" aria-label="Words per round">${ROUND_WORDS.map(
    (words, i) =>
      `<li data-words="${words}" class="cadence-step${i < round ? ' is-done' : i === round ? ' is-current' : ''}"${i === round ? ' aria-current="step"' : ''}>${words}</li>`
  ).join('')}</ol>`;
}

function progress(room: RoomView): string {
  return `<ul class="progress" aria-label="Writers">${room
    .game!.writers.map((w) => {
      const status = w.submitted ? 'Passed' : w.presence === 'present' ? 'Writing' : PRESENCE_LABEL[w.presence];
      return `<li class="member" data-key="w${w.seat}">${emblem(w.emblem, { you: w.isYou })}<span class="member-name">${esc(w.penName)}</span><span class="presence${w.submitted ? ' is-done' : ''}">${status}</span></li>`;
    })
    .join('')}</ul>`;
}

function threadCard(state: State, room: RoomView, recap = false) {
  const cards = room.game!.writers.filter((w) => w.thread);
  if (!cards.length) return '';
  const entries = cards
    .map((w) => {
      const open = state.threadSeat === w.seat;
      return `<button type="button" class="thread-card" data-action="thread" data-seat="${w.seat}" aria-expanded="${open}" data-key="thread-${w.seat}">
      ${recap ? emblem(w.emblem, { you: w.isYou }) : icons.thread}
      <span class="fold">
        <span>${recap ? esc(w.penName) : 'Hidden thread'}</span>
        ${open ? `<strong data-key="answer">${esc(w.thread!)}</strong>${recap ? '' : '<small>Leave clues in your lines without naming it. The others guess after the readings.</small>'}` : ''}
      </span>
      <span class="turn-card">${open ? 'Hide' : recap ? 'Reveal' : 'Peek'}</span>
    </button>`;
    })
    .join('');
  return recap
    ? `<section class="guesses"><h2 class="title">Guess the <em>threads.</em></h2><p class="note">Only on your screen. Guess aloud, then turn over a name.</p>${entries}</section>`
    : entries;
}

function wordMarks(target: number, count: number) {
  return `<span class="word-marks" aria-hidden="true">${Array.from({ length: target }, (_, i) => `<i class="${i < count ? 'filled' : ''}"></i>`).join('')}</span>`;
}

function writing(state: State, room: RoomView): string {
  const game = room.game!;
  const assignment = game.assignment;
  const round = game.round;
  let right: string;
  if (!assignment) {
    right = `<section class="compose" aria-label="Writers" data-key="watch">
      <h2 class="label">Spectating</h2>
      <p class="note">You write next game</p>
      ${progress(room)}
    </section>`;
  } else if (assignment.submitted !== null) {
    right = `<section class="compose is-tucked" aria-label="Your line" data-key="tucked-${game.id}-${round}">
      <p class="tucked" role="status">${icons.check}<span>Line passed</span></p>
      <p class="my-line">${esc(assignment.submitted)}</p>
      <hr class="rule" />
      ${progress(room)}
    </section>`;
  } else {
    const over = state.tally > assignment.words;
    const problem = over ? wordCountMessage(assignment.words) : state.lineError;
    const tucking = Boolean(state.busy[lineBusyKey(game.id, assignment.lineIndex)]);
    right = `<section class="compose${nudge(state, 'compose')}" aria-label="Your line" data-key="compose-${game.id}-${round}">
      <form data-form="line" novalidate>
        <div class="compose-head">
          <label class="label" for="line-input">Write <span class="mono">${assignment.words}</span> ${assignment.words === 1 ? 'word' : 'words'}</label>
          ${wordMarks(assignment.words, state.tally)}<span class="tally${over ? ' is-over' : ''}" id="tally" aria-label="${state.tally} of ${assignment.words} words"><span class="tally-now" data-key="t${state.tally}">${state.tally}</span>/${assignment.words}</span>
        </div>
        <textarea id="line-input" class="line-input" name="line" rows="2" placeholder="${round === 0 ? 'One word…' : round === 8 ? 'The last word…' : 'Your line…'}" maxlength="600" autocomplete="off" autocapitalize="sentences" enterkeyhint="send" data-input="line" aria-describedby="tally line-error" aria-invalid="${Boolean(problem)}">${esc(state.draft)}</textarea>
        <p class="field-error" id="line-error" role="alert">${esc(problem ?? '')}</p>
        <div class="compose-foot">${threadCard(state, room)}
          <button class="btn btn-primary pass${state.tally === assignment.words ? ' is-ready' : ''}" data-pass type="submit" ${tucking || over ? 'disabled' : ''}><span class="pass-arrow" aria-hidden="true">${mark()}</span><span>${tucking ? 'Passing…' : 'Pass it on'}</span></button>
          <p class="hint">Tap or flick right</p>
        </div>
      </form>
    </section>`;
  }
  const partner = game.writers.find((w) => !w.isYou);
  return `<main class="screen writing b-write" data-key="writing">
    <div class="spread spread-writing b-unit">
      <div class="b-monitor">
        <div class="col-round b-rail">
          <h1 class="round label" aria-label="Round ${round + 1} of ${ROUNDS}">Round <span class="round-now" data-key="r${round}">${round + 1}</span> / ${ROUNDS}</h1>
          ${cadence(round)}
        </div>
        <div class="b-closeup">${valley('write', room.you.emblem, partner?.emblem)}</div>
          ${
            assignment?.previous != null
              ? `<div class="previous" data-key="prev-${round}"><h2 class="label">Passed to you</h2><p class="previous-line">${esc(assignment.previous)}</p></div>`
              : assignment && assignment.submitted === null
                ? '<div class="opening"><h2 class="label">Opening line</h2><p class="previous-line">Start anywhere.</p></div>'
                : ''
          }
      </div>
      <div class="b-letter">
        ${right}
        ${assignment?.submitted !== null ? threadCard(state, room) : ''}
      </div>
    </div>
  </main>`;
}

// ───────────────────────── reveal ─────────────────────────

const READING_LABEL = { reading: 'reading now', next: 'up next', read: 'read', waiting: '' };

function printControls(state: State): string {
  return `<button class="btn btn-quiet" data-action="studio">Make a print</button><button class="icon-btn" data-action="save-image" aria-label="Save image" title="Save image">${icons.save}</button>
    ${flash(state, 'export')}`;
}

export function poemBody(lines: PoemLine[]): string {
  return `<ol class="poem">${lines.map((l) => `<li class="poem-line"><p class="verse">${esc(l.text)}</p><p class="byline">${esc(l.by)}</p></li>`).join('')}</ol>`;
}

function heartButton(hearted: boolean, hearts: number, busy: boolean): string {
  return `<button class="heart${hearted ? ' is-on' : ''}" data-action="heart" aria-pressed="${hearted}" aria-label="Heart this poem" ${busy ? 'disabled' : ''}>${icons.heart}<span class="heart-count" data-key="h${hearts}${hearted}">${hearts}</span></button>`;
}

export function shareControl(
  state: State,
  key: string,
  share: { active: boolean; path: string | null } | undefined,
  labels: { share: string; disclosure: string }
): string {
  if (!share) return `<div class="share" data-key="share-${key}"></div>`;
  const busy = state.busy[`share-${key}`];
  if (share.active && share.path) {
    return `<div class="share is-active" data-key="share-${key}">
      <a class="share-link" href="${esc(share.path)}" target="_blank" rel="noopener" data-share-link>Shared link</a>
      <button class="btn btn-quiet" data-action="copy-share" data-share="${key}">Copy link</button>
      <button class="btn btn-quiet is-danger" data-action="revoke-share" data-share="${key}" ${busy ? 'disabled' : ''}>Revoke link</button>
      <p class="disclosure">${labels.disclosure}</p>
      ${flash(state, `share-${key}`)}
    </div>`;
  }
  return `<div class="share" data-key="share-${key}">
    <button class="btn btn-secondary" data-action="share" data-share="${key}" ${busy ? 'disabled' : ''}>${busy ? 'Sharing…' : labels.share}</button>
    <p class="disclosure">${labels.disclosure}</p>
    ${flash(state, `share-${key}`)}
  </div>`;
}

function rail(room: RoomView, selected: CirclePoemView | null): string {
  const circle = room.game!.circle!;
  const reader = circle.poems.find((p) => p.state === 'reading');
  const announcement = reader
    ? `Reading now: ${reader.readerName}`
    : circle.nextReaderName
      ? `Up next: ${circle.nextReaderName}`
      : 'All poems read';
  const items = circle.poems
    .map((p) => {
      const revealed = room.phase === 'complete' && p.lines !== null;
      const label = READING_LABEL[p.state];
      return `<li class="order-item is-${p.state}" data-key="o${p.id}">
        <button class="order-button" data-action="open-poem" data-poem="${p.id}" ${revealed ? '' : 'disabled'} ${selected?.id === p.id ? 'aria-current="true"' : ''}>
          <span class="order-n">${p.ord + 1}</span>
          <span class="order-reader">${esc(p.readerName)}</span>
          ${circle.mostHeartedPoemId === p.id ? '<span class="tag">Most hearts</span>' : ''}
          <span class="order-state">${label}</span>
        </button>
      </li>`;
    })
    .join('');
  return `<nav class="sheet rail" aria-label="Reading order">
    <h1 class="label">${room.phase === 'complete' ? 'Poems' : 'Reading circle'}</h1>
    <ol class="order">${items}</ol>
    <p class="sr-only" role="status" aria-live="polite">${esc(announcement)}</p>
  </nav>`;
}

function reading(state: State, room: RoomView): string {
  const circle = room.game!.circle!;
  if (state.link === 'reconnecting') return message('Reading paused', 'Your place is saved.');
  const active = circle.poems.find((p) => p.state === 'reading');
  const turn = active ?? circle.poems.find((p) => p.state === 'next')!;
  const position = `Poem ${turn.ord + 1} of ${circle.poems.length}`;
  const takingOver = circle.canReveal && !turn.readerIsYou;
  const reader = room.game!.writers.find((w) => w.penName === turn.readerName && w.isYou === turn.readerIsYou);
  const listener = turn.readerIsYou ? room.game!.writers.find((w) => !w.isYou) : room.you;
  const sheet =
    active?.readerIsYou && active.lines
      ? `<article class="sheet poem-sheet performing${state.largeType ? ' large-type' : ''}" aria-label="${position}" data-key="reading-${active.id}">
        <div class="page-head"><h2 class="label">${position} · Read aloud</h2><button class="type-switch" data-action="type-size" aria-pressed="${state.largeType}" aria-label="Larger type" title="Larger type">A<span>A</span></button></div>
        ${poemBody(active.lines)}
        <button class="btn btn-primary" data-action="finish-reading" data-poem="${active.id}" ${state.busy.finish ? 'disabled' : ''}>Done reading</button>
        ${flash(state, 'circle')}
      </article>`
      : `<div class="handoff" data-key="turn-${turn.id}">
        ${valley('listen', reader?.emblem, listener?.emblem)}<p class="label">${position}</p>
        <p class="turn-name">${circle.canReveal && !takingOver ? 'Your turn' : active ? `Listen to <span>${esc(turn.readerName)}</span>` : `<span class="up-next-name">${esc(turn.readerName)}</span> is up next`}</p>
        ${
          circle.canReveal
            ? `<p class="note">${takingOver ? 'The reader is away. You can read in their place.' : 'Only you will see the words. Read them aloud.'}</p>
            <button class="btn btn-primary" data-action="reveal" data-poem="${turn.id}" ${state.busy.reveal ? 'disabled' : ''}>${takingOver ? 'Take over' : 'Open my poem'}</button>`
            : active
              ? `<p class="note">${circle.poems.some((p) => p.state === 'next' && p.readerIsYou) ? 'You’re next.' : 'You can set your phone down.'}</p>`
              : ''
        }
        ${flash(state, 'circle')}
      </div>`;
  return `<main class="screen reveal" data-key="reading">
    <div class="spread spread-reveal">
      ${sheet}
      ${rail(room, active ?? null)}
    </div>
  </main>`;
}

function recap(state: State, room: RoomView): string {
  const game = room.game!;
  const circle = game.circle!;
  const selected = shownPoem(circle, state.replay);
  const sheet = selected?.lines
    ? `<article class="sheet poem-sheet" tabindex="-1" aria-label="Poem ${selected.ord + 1}" data-key="poem-${selected.id}">
        <div class="page-head"><h2 class="label">Poem ${selected.ord + 1} of ${circle.poems.length}</h2><span>${mark()}</span></div>
        ${poemBody(selected.lines)}
        <div class="poem-actions">
          ${heartButton(selected.hearted, selected.hearts, Boolean(state.busy.heart))}
          ${printControls(state)}
          ${shareControl(state, selected.id, state.shares[selected.id], { share: 'Share poem', disclosure: DISCLOSURE })}
        </div>
      </article>`
    : '';
  const host = room.you.isHost
    ? `${room.startBlocker === 'need_players' ? '<p class="note">Need 2 players</p>' : ''}
       <button class="btn btn-primary" data-action="play-again" ${room.startBlocker || state.busy.start ? 'disabled' : ''}>Play again</button>
       <button class="btn btn-secondary" data-action="to-lobby">Back to lobby</button>`
    : '<p class="note">Waiting for host</p>';
  const share =
    game.role === 'writer'
      ? shareControl(state, `recap:${game.id}`, state.shares[`recap:${game.id}`], {
          share: 'Share recap',
          disclosure: RECAP_DISCLOSURE,
        })
      : '';
  return `<main class="screen reveal" data-key="recap">
    <div class="spread spread-reveal collection">
      ${sheet || '<div class="handoff">' + valley('listen') + '<h2 class="title">All poems read</h2><p class="note">The recap is private to the writers.</p></div>'}
      <div class="binding">
        ${rail(room, selected)}
        ${threadCard(state, room, true)}
        <div class="circle-actions">${host}${flash(state, 'circle')}${share}</div>
      </div>
    </div>
  </main>`;
}

// ───────────────────────── archive, poem, recap, misc ─────────────────────────

const day = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

function message(title: string, body = '', action = ''): string {
  return `<main class="screen message" data-key="message-${esc(title)}"><div class="column">
    <h1 class="title">${esc(title)}</h1>
    ${body ? `<p class="note">${esc(body)}</p>` : ''}
    ${action}
  </div></main>`;
}

const HOME = `<a class="btn btn-secondary" href="/" data-link>Home</a>`;

function archive(state: State): string {
  const a = state.archive;
  const syncNote =
    !state.account.user && state.account.signIn.enabled
      ? `<div class="archive-sync"><p class="note">Saved on this device.</p><a class="btn btn-quiet" href="/account" data-link>Sign in to sync across devices</a></div>`
      : '';
  let body: string;
  if (a.status === 'loading') body = `<p class="note" role="status">Loading…</p>`;
  else if (a.status === 'error')
    body = `<p class="note" role="alert">Poems did not load</p><button class="btn btn-secondary" data-action="load-archive">Retry</button>`;
  else if (a.entries.length === 0)
    body =
      !state.account.user && state.account.signIn.enabled
        ? `<p class="note">No poems on this device yet. Sign in to bring poems from another device.</p><div class="account-foot">${HOME}<a class="btn btn-primary" href="/account" data-link>Sign in</a></div>`
        : `<p class="note">No poems yet</p>${HOME}`;
  else
    body = `<ul class="poem-list">${a.entries
      .map(
        (p) => `<li class="poem-row" data-key="a${p.id}">
          <a class="poem-row-link" href="/poem/${esc(p.id)}" data-link>
            <span class="poem-first">${esc(p.firstLine)}</span>
            <span class="poem-meta">${esc(p.writers.join(', '))} · ${day.format(p.completedAt)}${p.shared ? ' · Shared' : ''}</span>
          </a>
          <button class="heart${p.favorited ? ' is-on' : ''}" data-action="archive-heart" data-poem="${esc(p.id)}" aria-pressed="${p.favorited}" aria-label="Heart this poem">${icons.heart}</button>
        </li>`
      )
      .join('')}</ul>${syncNote}`;
  return `<main class="screen archive" data-key="archive"><div class="column">
    <h1 class="title">Your <em>poems</em></h1>
    ${body}
  </div></main>`;
}

function accountScreen(state: State): string {
  const acct = state.account;
  if (acct.status === 'checking') return message('Account', 'Loading…');
  if (acct.status === 'error') {
    return message(
      'Account',
      'Could not load account status right now.',
      `<button class="btn btn-secondary" data-action="load-account">Retry</button>`
    );
  }
  if (!acct.signIn.enabled) {
    return message('Account', 'Accounts are not connected', HOME);
  }
  const notice = state.accountNotice
    ? `<p class="account-banner" role="status" data-key="acct-notice">${esc(state.accountNotice)}</p>`
    : '';
  const error = state.accountError
    ? `<p class="account-banner is-error" role="alert" data-key="acct-error">${esc(state.accountError)}</p>`
    : '';

  if (acct.user) {
    const busyProfile = Boolean(state.busy['account-profile']);
    const busyPasskey = Boolean(state.busy['account-passkey']);
    const busySignOut = Boolean(state.busy['account-sign-out']);
    const picker = EMBLEMS.map(
      (id) =>
        `<button type="button" class="emblem-option face" role="radio" aria-checked="${state.emblem === id}" aria-label="${emblemName(id)}" tabindex="${state.emblem === id ? 0 : -1}" data-action="emblem" data-emblem="${id}">${emblem(id)}</button>`
    ).join('');
    const passkeyNote =
      acct.user.passkeys > 0
        ? `${acct.user.passkeys} ${acct.user.passkeys === 1 ? 'passkey' : 'passkeys'} saved for instant sign-in.`
        : 'Add a passkey to sign in with Face ID, Touch ID, or your device PIN.';
    const tally = (
      [
        ['Games', acct.stats?.games],
        ['Poems', acct.stats?.poems],
        ['Hearted', acct.stats?.hearted],
      ] as const
    )
      .map(([label, value]) => `<div><dt>${label}</dt><dd>${value ?? '–'}</dd></div>`)
      .join('');
    return `<main class="screen account-screen" data-key="account-signed-in"><div class="column account-column">
      <h1 class="title">Account</h1>
      <p class="note">Your pen name, emblem, and poem archive follow you across phones and laptops.</p>
      ${notice}${error}
      <section class="sheet account-card" aria-label="Account details">
        <div class="account-summary">
          ${emblem(state.emblem, { you: true })}
          <div class="account-identity">
            <p class="account-who">${acct.user.email ? esc(acct.user.email) : 'Signed in with passkey'}</p>
            <p class="account-meta">Member since ${day.format(acct.user.createdAt)}</p>
          </div>
        </div>
        <dl class="account-stats">${tally}</dl>
        <hr class="rule" />
        <form class="account-form" data-form="profile" novalidate>
          <div class="field${nudge(state, 'penName')}">
            <label for="account-pen-name">Pen name</label>
            <input id="account-pen-name" class="input" type="text" name="penName" placeholder="Your name" value="${esc(state.penName)}" maxlength="40" autocomplete="nickname" autocapitalize="words" spellcheck="false" data-input="pen-name" aria-invalid="${Boolean(state.errors.penName)}" aria-describedby="account-pen-name-error" />
            <p class="field-error" id="account-pen-name-error" role="alert">${esc(state.errors.penName ?? '')}</p>
          </div>
          <div class="field faces">
            <div class="picker-head"><span id="account-emblem-label">Emblem</span><span class="stamp-name" data-key="${state.emblem}">${emblemName(state.emblem)}</span></div>
            <div class="emblems" role="radiogroup" aria-labelledby="account-emblem-label">${picker}</div>
          </div>
          <div class="account-row-actions">
            <button class="btn btn-primary" type="submit" ${busyProfile ? 'disabled' : ''}>${busyProfile ? 'Saving…' : 'Save profile'}</button>
            ${flash(state, 'account-profile')}
          </div>
        </form>
        <hr class="rule" />
        <div class="account-method">
          <div>
            <h2 class="account-subhead">Passkeys</h2>
            <p class="note">${esc(passkeyNote)}</p>
          </div>
          <button class="btn btn-secondary" type="button" data-action="passkey-add" ${busyPasskey ? 'disabled' : ''}>${icons.key}${busyPasskey ? 'Adding…' : acct.user.passkeys > 0 ? 'Add passkey' : 'Add a passkey'}</button>
        </div>
        ${flash(state, 'account-passkey')}
        <hr class="rule" />
        <div class="account-method">
          <div>
            <h2 class="account-subhead">Sign out</h2>
            <p class="note">Your poems stay safely in your account. You can keep playing as a guest anytime.</p>
          </div>
          <button class="btn btn-quiet is-danger" type="button" data-action="sign-out" ${busySignOut ? 'disabled' : ''}>${busySignOut ? 'Signing out…' : 'Sign out'}</button>
        </div>
      </section>
      <div class="account-foot">
        <a class="btn btn-secondary" href="/" data-link>Back to rooms</a>
        <a class="btn btn-quiet" href="/poems" data-link>Your poems</a>
      </div>
    </div></main>`;
  }

  const busyMail = Boolean(state.busy['account-email']);
  const busyPasskey = Boolean(state.busy['account-passkey']);
  const { games = 0, poems = 0 } = acct.stats ?? {};
  const guestNote =
    poems > 0
      ? `You have ${poems === 1 ? '1 poem' : `${poems} poems`} from ${games === 1 ? '1 game' : `${games} games`} saved as a guest on this device. Signing in brings them into your account automatically.`
      : 'Signing in is always optional. Keep your pen name, emblem, and poem archive across your phone and laptop.';

  const emailSection = state.accountMailSent
    ? `<div class="account-sent" role="status" data-key="mail-sent">
        <h2 class="account-subhead">Check your email</h2>
        <p class="note">We sent a one-tap sign-in link to <strong>${esc(state.accountMailSent)}</strong>. Open it in this browser within 10 minutes to finish signing in.</p>
        <button class="btn btn-secondary" type="button" data-action="reset-email">Use a different email</button>
      </div>`
    : acct.signIn.email
      ? `<form class="account-form" data-form="magic-link" novalidate>
          <div class="field${nudge(state, 'accountEmail')}">
            <label for="account-email">Email</label>
            <input id="account-email" class="input" type="email" name="email" placeholder="you@example.com" value="${esc(state.accountEmail)}" autocomplete="email" inputmode="email" autocapitalize="none" spellcheck="false" data-input="account-email" />
          </div>
          <button class="btn btn-primary" type="submit" ${busyMail || busyPasskey ? 'disabled' : ''}>${busyMail ? 'Sending link…' : 'Email sign-in link'}</button>
          <p class="note">No password needed. Works for new and returning players.</p>
        </form>`
      : '';

  const divider =
    emailSection && !state.accountMailSent ? `<div class="account-or" aria-hidden="true"><span>or</span></div>` : '';

  const passkeySection = state.accountMailSent
    ? ''
    : `<div class="account-passkeys">
        <button class="btn btn-secondary" type="button" data-action="passkey-sign-in" ${busyMail || busyPasskey ? 'disabled' : ''}>${icons.key}${busyPasskey ? 'Working…' : 'Sign in with passkey'}</button>
        <button class="btn btn-quiet" type="button" data-action="passkey-create" ${busyMail || busyPasskey ? 'disabled' : ''}>Create account with passkey only</button>
        <p class="note">Use Face ID, Touch ID, or your device PIN—no email required.</p>
      </div>`;

  return `<main class="screen account-screen" data-key="account-guest"><div class="column account-column">
    <h1 class="title">Account</h1>
    <p class="note">${esc(guestNote)}</p>
    ${notice}${error}
    <section class="sheet account-card" aria-label="Sign in">
      ${emailSection}
      ${divider}
      ${passkeySection}
    </section>
    <div class="account-foot">
      <a class="btn btn-secondary" href="/" data-link>Play as guest</a>
    </div>
  </div></main>`;
}

function readingPage(state: State, name: 'poem' | 'recap'): string {
  const title = name === 'poem' ? 'Poem' : 'Recap';
  const page = state.page;
  switch (page.status) {
    case 'loading':
      return message('Loading…');
    case 'missing':
      return message(title + ' not found', '', HOME);
    case 'error':
      return message(
        title + ' did not load',
        '',
        `<button class="btn btn-secondary" data-action="load-page">Retry</button>`
      );
    case 'poem':
      return poemPage(state, page.view);
    case 'recap':
      return recapPage(page.view);
  }
}

// A shared link is often a stranger's first look at Linejam: say what it is and offer a game.
function invitation(title: string): string {
  return `<header class="invitation">
    <h1 class="title">${title}</h1>
    <p>Friends write it one line at a time, each seeing only the line before.</p>
    <a class="btn btn-primary" href="/" data-link>Play Linejam →</a>
  </header>`;
}

function poemPage(state: State, view: PoemView): string {
  const visiting = !view.participant || (state.route.name === 'poem' && state.route.share !== null);
  const canHeart = state.guest.status === 'ready' || state.account.user !== null;
  // [L1-3.11] No available action, no footer: a signed-out reader sees the poem and bylines only.
  const actions =
    canHeart || view.participant
      ? `<div class="poem-actions">
        ${canHeart ? heartButton(view.favorited, view.hearts, Boolean(state.busy.heart)) : ''}
        ${
          view.participant
            ? `<button class="btn btn-quiet" data-action="copy-text">Copy text</button>
               ${printControls(state)}
               ${view.revealed ? shareControl(state, view.id, view.share, { share: 'Share poem', disclosure: DISCLOSURE }) : ''}`
            : ''
        }
      </div>`
      : '';
  return `<main class="screen poem-page" data-key="poem-page"><div class="column">
    ${visiting ? invitation('A Linejam poem') : ''}
    <article class="sheet poem-sheet" aria-label="Poem">
      ${valley('listen')}${poemBody(view.lines)}
      ${actions}
    </article>
  </div></main>`;
}

function recapPage(view: RecapView): string {
  return `<main class="screen recap-page" data-key="recap-page"><div class="column">
    ${invitation('Linejam poems')}
    <p class="note">${esc(view.writers.join(', '))} · ${day.format(view.completedAt)}</p>
    ${view.poems.map((p) => `<article class="sheet poem-sheet" aria-label="Poem ${p.ord + 1}">${poemBody(p.lines)}</article>`).join('')}
  </div></main>`;
}

function roomScreen(state: State): string {
  const room = state.room;
  if (state.roomGone === 'closed' || room?.phase === 'closed') return message('Room closed', '', HOME);
  if (!room) {
    return state.roomError
      ? message(state.roomError, '', `<button class="btn btn-secondary" data-action="retry-room">Retry</button>`)
      : message('Loading…');
  }
  if (room.phase === 'lobby') return lobby(state, room);
  if (room.phase === 'writing') return writing(state, room);
  return room.phase === 'reading' ? reading(state, room) : recap(state, room);
}

export function view(state: State): string {
  let screen: string;
  switch (state.route.name) {
    case 'landing':
      screen = landing(state);
      break;
    case 'room':
      screen = roomScreen(state);
      break;
    case 'poems':
      screen =
        state.account.user !== null || state.guest.status === 'ready' || state.guest.status === 'checking'
          ? archive(state)
          : message(
              'No poems yet',
              state.account.signIn.enabled
                ? 'Finish a reading together to keep the poems here, or sign in to bring poems from another device.'
                : 'Finish a reading together to keep the poems here.',
              state.account.signIn.enabled
                ? `<div class="account-foot">${HOME}<a class="btn btn-primary" href="/account" data-link>Sign in</a></div>`
                : HOME
            );
      break;
    case 'poem':
    case 'recap':
      screen = readingPage(state, state.route.name);
      break;
    case 'account':
      screen = accountScreen(state);
      break;
    case 'notfound':
      screen = message('Page not found', '', HOME);
  }
  const offline =
    state.route.name === 'room' && state.room && state.link === 'reconnecting'
      ? `<p class="link-status" role="status">Reconnecting…</p>`
      : '';
  return `${topbar(state)}${offline}${screen}`;
}
