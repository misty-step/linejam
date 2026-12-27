import { createWakeLockController } from 'parlor/packages/web/src/browser.ts';
import './telemetry.ts';
import {
  CODE_LENGTH,
  EMBLEMS,
  checkLine,
  countWords,
  decodePathSegment,
  isEmblem,
  isRoomCode,
  normalizeCode,
  normalizePenName,
  roomCodeFromPath,
  type Emblem,
} from '../../shared/rules.ts';
import type {
  AccountProfile,
  AccountView,
  ArchiveEntry,
  PoemView,
  RecapView,
  RoomView,
  ShareAttempt,
  SubmitResult,
} from '../../shared/types.ts';

const authClient = () => import('./account-client.ts');
import { morph } from './morph.ts';
import { ApiError, NetworkError, RoomLink, api } from './net.ts';
import { installFeedback, play, stopSound } from './sound.ts';
import { printStudio, saveImage } from './print.ts';
import { acknowledgePass, installFlick } from './flick.ts';
import { lineBusyKey, shownPoem, type Route, type State, type Theme } from './state.ts';
import { showTrailer } from './trailer.ts';
import { view } from './views.ts';

const root = document.getElementById('app')!;
const dialogs = document.getElementById('dialogs')!;

// ───────────────────────── storage ─────────────────────────

function read(storage: Storage, key: string): string | null {
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function write(storage: Storage, key: string, value: string | null): void {
  try {
    if (value === null) storage.removeItem(key);
    else storage.setItem(key, value);
  } catch {
    // Storage unavailable: the value lives in memory for this page only.
  }
}

// ───────────────────────── state ─────────────────────────

function parseRoute(): Route {
  const { pathname, searchParams } = new URL(location.href);
  const share = searchParams.get('share');
  let match: RegExpExecArray | null;
  if (pathname === '/') return { name: 'landing', code: '' };
  if (pathname === '/join')
    return {
      name: 'landing',
      joining: true,
      code: normalizeCode(searchParams.get('code') ?? '').slice(0, CODE_LENGTH),
    };
  if ((match = /^\/room\/([^/]+)$/.exec(pathname))) return { name: 'room', code: roomCodeFromPath(match[1]!) };
  if (pathname === '/poems') return { name: 'poems' };
  if ((match = /^\/(poem|recap)\/([^/]+)$/.exec(pathname))) {
    const id = decodePathSegment(match[2]!);
    if (id === null) return { name: 'notfound' };
    return { name: match[1] === 'poem' ? 'poem' : 'recap', id, share };
  }
  if (pathname === '/account') return { name: 'account' };
  return { name: 'notfound' };
}

/** True while the page on screen is the document the server answered with a 404. */
function servedNotFound(): boolean {
  const entry = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
  return entry?.responseStatus === 404 && new URL(entry.name).href === location.href;
}

const savedTheme = read(localStorage, 'linejam:theme');
const savedEmblem = read(localStorage, 'linejam:emblem');

const state: State = {
  route: parseRoute(),
  guest: { status: 'checking', guestId: null },
  account: {
    status: 'checking',
    signIn: { enabled: false, email: false },
    user: null,
    profile: null,
    stats: null,
    guestLinked: false,
  },
  accountEmail: '',
  accountMailSent: null,
  accountNotice: null,
  accountError: null,
  theme: savedTheme === 'light' || savedTheme === 'dark' ? savedTheme : 'system',
  muted: read(localStorage, 'linejam:muted') === '1',
  menuOpen: false,
  penName: read(localStorage, 'linejam:penName') ?? '',
  // A random supported emblem is preselected; the player can change it.
  emblem: isEmblem(savedEmblem) ? savedEmblem : EMBLEMS[Math.floor(Math.random() * EMBLEMS.length)]!,
  entryBusy: null,
  errors: {},
  room: null,
  roomError: null,
  roomGone: null,
  link: 'connecting',
  draft: '',
  tally: 0,
  lineError: null,
  replay: null,
  largeType: false,
  shares: {},
  archive: { status: 'loading', entries: [] },
  page: { status: 'loading' },
  busy: {},
  flash: {},
  nudge: null,
};

let link: RoomLink | null = null;
let composeKey = '';

function cue(action: Parameters<typeof play>[0], round?: number): void {
  if (!state.muted) play(action, round);
}

const wakeLock = createWakeLockController();
let inGame = false;
function render(): void {
  const playing = state.route.name === 'room' && (state.room?.phase === 'writing' || state.room?.phase === 'reading');
  if (playing !== inGame) {
    inGame = playing;
    if (playing) void wakeLock.start();
    else void wakeLock.stop();
  }
  syncCompose();
  syncReading();
  morph(root, view(state));
  if (state.route.name !== 'landing' || state.route.joining)
    dialogs.querySelector<HTMLDialogElement>('.cinema[open]')?.close();
  if (!currentPrint()) dialogs.querySelector<HTMLDialogElement>('.studio[open]')?.close();
  document.title =
    state.route.name === 'room' && state.room && state.room.phase !== 'closed'
      ? `${state.room.code} · Linejam`
      : 'Linejam';
}

function flash(key: string, text: string, kind: 'ok' | 'error' = 'ok'): void {
  cue(kind === 'error' ? 'error' : 'success');
  state.flash[key] = { text, kind };
  render();
  window.setTimeout(() => {
    if (state.flash[key]?.text === text) {
      state.flash[key] = undefined;
      render();
    }
  }, 3200);
}

function nudge(key: string): void {
  cue('error');
  state.nudge = key;
  render();
  window.setTimeout(() => {
    if (state.nudge === key) {
      state.nudge = null;
      render();
    }
  }, 260);
}

function describe(error: unknown): string {
  if (error instanceof ApiError || error instanceof NetworkError) return error.message;
  return 'Something went wrong. Try again';
}

async function busy<T>(key: string, run: () => Promise<T>): Promise<T | undefined> {
  if (state.busy[key]) return undefined;
  state.busy[key] = true;
  render();
  try {
    return await run();
  } finally {
    state.busy[key] = false;
    render();
  }
}

// ───────────────────────── drafts ─────────────────────────

// A room seat survives sign-in, but its unfinished line stays with the
// person who typed it. Keep the existing key for a verified guest.
let verifiedGuestOnly = false;
function draftKey(): string | null {
  const game = state.room?.game;
  if (!game?.assignment || !state.guest.guestId || (!verifiedGuestOnly && state.account.status !== 'ready'))
    return null;
  const owner = state.account.user ? `:account:${state.account.user.id}` : '';
  return `linejam:draft:${state.guest.guestId}${owner}:${game.id}:${game.assignment.lineIndex}`;
}

/** Keep writing interactive while the account check is in flight. */
function syncCompose(): void {
  const game = state.room?.game;
  const assignment = game?.assignment;
  const pending = game && assignment ? `checking:${game.id}:${assignment.lineIndex}` : '';
  const key = draftKey();
  const next = key ?? pending;
  if (next === composeKey) return;
  const typedDuringCheck = key && composeKey === pending && state.draft;
  composeKey = next;
  if (typedDuringCheck) {
    write(sessionStorage, key, state.draft);
    return;
  }
  state.draft = key ? (read(sessionStorage, key) ?? '') : '';
  state.tally = countWords(state.draft);
  state.lineError = null;
  // morph normally preserves the live textarea across updates. An identity
  // switch on the same assignment must replace its value as well as the tally.
  const input = document.querySelector<HTMLTextAreaElement>('#line-input');
  if (input) input.value = state.draft;
  if (next && matchMedia('(pointer: fine)').matches) {
    queueMicrotask(() => document.getElementById('line-input')?.focus({ preventScroll: true }));
  }
}

function syncReading(): void {
  const game = state.room?.game;
  const circle = game?.circle;
  if (!circle || game.role !== 'writer' || game.status !== 'complete') return;
  const shown = shownPoem(circle, state.replay);
  if (shown) void loadShare(shown.id, `/api/poems/${shown.id}`);
  void loadShare(`recap:${game.id}`, `/api/recaps/${game.id}`);
}

const shareLoads = new Set<string>();
async function loadShare(key: string, path: string): Promise<void> {
  if (state.shares[key] || shareLoads.has(key)) return;
  shareLoads.add(key);
  try {
    const loaded = await api<PoemView | RecapView>('GET', path);
    state.shares[key] = loaded.share;
    render();
  } catch {
    // The control stays absent rather than guessing a status; the next state update retries.
  } finally {
    shareLoads.delete(key);
  }
}

// ───────────────────────── guest identity ─────────────────────────

async function loadGuest(): Promise<void> {
  try {
    const guest = await api<{ status: 'ready' | 'none' | 'invalid'; guestId: string | null; accountPending?: boolean }>(
      'GET',
      '/api/guest'
    );
    verifiedGuestOnly = guest.status === 'ready' && !guest.accountPending;
    // A refused credential shows recovery. It never silently becomes a different writer.
    state.guest = { status: guest.status, guestId: guest.guestId };
  } catch {
    state.guest = { status: 'offline', guestId: null };
  }
}

async function ensureGuest(fresh = false): Promise<void> {
  if (state.guest.status === 'ready' && !fresh) return;
  const guest = await api<{ guestId: string }>('POST', '/api/guest', fresh ? { fresh: true } : {});
  state.guest = { status: 'ready', guestId: guest.guestId };
}

// ───────────────────────── optional accounts ─────────────────────────

async function loadAccount(detail = false, options: { syncFromAccount?: boolean } = {}): Promise<AccountView | null> {
  try {
    const data = await api<AccountView>('GET', detail ? '/api/account?detail=1' : '/api/account');
    const wasSignedIn = state.account.user !== null;
    const sameUser = state.account.user?.id === data.user?.id;
    state.account = {
      status: 'ready',
      signIn: data.signIn,
      user: data.user,
      profile: data.profile,
      // Only a detailed answer carries real numbers; the other must not read as an empty history.
      stats: detail ? data.stats : sameUser ? state.account.stats : null,
      guestLinked: data.guestLinked,
    };
    // Other open tabs hear a change of who is signed in through the storage event.
    write(localStorage, ACCOUNT_KEY, data.user?.id ?? null);
    if (data.user) {
      if (data.guestId && state.guest.status !== 'ready') {
        state.guest = { status: 'ready', guestId: data.guestId };
      }
      const syncFromAccount = options.syncFromAccount || !wasSignedIn;
      if (data.profile) {
        if (data.profile.penName && (syncFromAccount || !state.penName)) {
          state.penName = data.profile.penName;
          write(localStorage, 'linejam:penName', data.profile.penName);
        }
        if (data.profile.emblem && (syncFromAccount || !read(localStorage, 'linejam:emblem'))) {
          state.emblem = data.profile.emblem;
          write(localStorage, 'linejam:emblem', data.profile.emblem);
        }
      } else if (state.penName) {
        // First sign-in after playing as a guest: keep the player's current pen name and emblem.
        void api<{ profile: AccountProfile }>('PUT', '/api/account/profile', {
          penName: state.penName,
          emblem: state.emblem,
        })
          .then(({ profile }) => {
            if (state.account.user) {
              state.account.profile = profile;
              render();
            }
          })
          .catch(() => undefined);
      }
    }
    return data;
  } catch {
    state.account = {
      ...state.account,
      status: 'error',
    };
    return null;
  }
}

const ACCOUNT_KEY = 'linejam:account';

/** Another tab signed in or out: drop what belonged to the old identity, then ask again. */
async function followAccount(userId: string | null): Promise<void> {
  if (userId === (state.account.user?.id ?? null)) return;
  verifiedGuestOnly = false;
  state.account = { ...state.account, status: 'checking', user: null, profile: null };
  state.archive = { status: 'loading', entries: [] };
  state.page = { status: 'loading' };
  render();
  await loadAccount(false);
  // A live room belongs to the guest seat, so it keeps its connection.
  const { name } = state.route;
  if (name === 'poems' || name === 'poem' || name === 'recap' || name === 'account') await enter();
  else render();
}

addEventListener('storage', (event) => {
  if (event.key === ACCOUNT_KEY) void followAccount(event.newValue);
});

async function enterAccount(): Promise<void> {
  const params = new URL(location.href).searchParams;
  const signedInCallback = params.get('signed-in') === '1';
  const authError = params.get('auth-error') ?? params.get('error');
  if (signedInCallback || authError) {
    history.replaceState(null, '', '/account');
  }
  state.accountMailSent = null;
  state.accountError = authError ? 'That sign-in link expired or was already used. Request a fresh one below.' : null;
  state.accountNotice = null;
  const data = await loadAccount(true, { syncFromAccount: signedInCallback });
  if (signedInCallback && data?.user) {
    state.accountNotice =
      data.guestLinked || data.stats.poems > 0
        ? 'You are signed in. Your poems and profile now follow you across devices.'
        : 'You are signed in. Your profile and future poems now follow you across devices.';
  }
  render();
}

// ───────────────────────── navigation ─────────────────────────

function navigate(path: string, replace = false): void {
  if (replace) history.replaceState(null, '', path);
  else history.pushState(null, '', path);
  void enter();
}

async function enter(): Promise<void> {
  link?.stop();
  link = null;
  state.route = parseRoute();
  state.menuOpen = false;
  state.errors = {};
  state.room = null;
  state.roomError = null;
  state.roomGone = null;
  state.shares = {};
  state.replay = null;
  state.page = { status: 'loading' };
  render();
  const trailer = location.hash === '#trailer' && document.getElementById('trailer');
  window.scrollTo(0, trailer ? trailer.offsetTop : 0);
  const route = state.route;
  if (route.name === 'room') await enterRoom(route.code);
  else if (route.name === 'poems') await loadArchive();
  else if (route.name === 'poem' || route.name === 'recap') await loadPage();
  else if (route.name === 'account') await enterAccount();
}

function accept(room: RoomView): void {
  if (state.route.name === 'room' && state.route.code === room.code) link?.accept(room);
}

function showRoom(room: RoomView): void {
  const turn = (r: RoomView | null) => r?.game?.circle?.poems.find((p) => p.state === 'reading');
  const changed =
    room.phase !== state.room?.phase ||
    turn(room)?.id !== turn(state.room)?.id ||
    turn(room)?.readerIsYou !== turn(state.room)?.readerIsYou;
  if (changed) state.replay = null;
  state.room = room;
  render();
  if (changed) window.scrollTo(0, 0);
}

async function enterRoom(code: string): Promise<void> {
  if (!isRoomCode(code)) return navigate('/', true);
  if (state.guest.status === 'checking') await loadGuest();
  if (state.guest.status !== 'ready') return navigate(`/join?code=${code}`, true);
  try {
    const room = await api<RoomView>('GET', `/api/rooms/${code}`);
    if (state.route.name !== 'room' || state.route.code !== code) return;
    link = new RoomLink(code, {
      state: showRoom,
      link(status) {
        if (status === state.link) return;
        state.link = status;
        render();
      },
      ended(reason) {
        link = null;
        if (reason === 'closed') {
          state.roomGone = 'closed';
          render();
        } else if (reason === 'left') navigate('/', true);
        else navigate(`/join?code=${code}`, true);
      },
    });
    link.accept(room);
  } catch (error) {
    if (
      error instanceof ApiError &&
      (error.code === 'not_a_member' || error.code === 'room_not_found' || error.code === 'guest_invalid')
    ) {
      if (error.code === 'guest_invalid') state.guest = { status: 'invalid', guestId: null };
      navigate(`/join?code=${code}`, true);
      if (error.code === 'room_not_found') {
        state.errors.code = error.message;
        render();
      }
      return;
    }
    state.roomError = describe(error);
    render();
  }
}

async function loadArchive(): Promise<void> {
  if (state.guest.status === 'checking') await loadGuest();
  if (state.guest.status !== 'ready' && state.account.status === 'checking') await loadAccount(false);
  if (state.guest.status !== 'ready' && !state.account.user) return render();
  state.archive = { status: 'loading', entries: [] };
  render();
  try {
    state.archive = { status: 'ready', entries: await api<ArchiveEntry[]>('GET', '/api/poems') };
  } catch {
    state.archive = { status: 'error', entries: [] };
  }
  render();
}

async function loadPage(): Promise<void> {
  const route = state.route;
  if (route.name !== 'poem' && route.name !== 'recap') return;
  if (servedNotFound()) {
    state.page = { status: 'missing' };
    return render();
  }
  state.page = { status: 'loading' };
  render();
  const query = route.share === null ? '' : `?share=${encodeURIComponent(route.share)}`;
  const path = `/api/${route.name}s/${encodeURIComponent(route.id)}${query}`;
  let page: State['page'];
  try {
    page =
      route.name === 'poem'
        ? { status: 'poem', view: await api<PoemView>('GET', path) }
        : { status: 'recap', view: await api<RecapView>('GET', path) };
  } catch (error) {
    page = { status: error instanceof ApiError && error.status === 404 ? 'missing' : 'error' };
  }
  if (route !== state.route) return;
  state.page = page;
  render();
}

// ───────────────────────── dialogs ─────────────────────────

/** A native modal dialog: traps focus, closes on Escape, returns focus to its opener. */
function dialog(options: { title: string; body: string; safe: string; confirm?: { label: string } }): Promise<boolean> {
  return new Promise((resolve) => {
    const el = document.createElement('dialog');
    el.className = 'dialog';
    el.setAttribute('aria-labelledby', 'dialog-title');
    const title = document.createElement('h2');
    title.id = 'dialog-title';
    title.className = 'dialog-title';
    title.textContent = options.title;
    const body = document.createElement('div');
    body.className = 'dialog-body';
    body.innerHTML = options.body;
    const actions = document.createElement('div');
    actions.className = 'dialog-actions';
    const safe = document.createElement('button');
    safe.className = 'btn btn-secondary';
    safe.textContent = options.safe;
    safe.value = 'safe';
    safe.autofocus = true;
    safe.addEventListener('click', () => el.close('safe'));
    actions.append(safe);
    if (options.confirm) {
      const confirm = document.createElement('button');
      confirm.className = 'btn btn-danger';
      confirm.textContent = options.confirm.label;
      confirm.addEventListener('click', () => el.close('confirm'));
      actions.append(confirm);
    }
    el.append(title, body, actions);
    el.addEventListener('click', (event) => {
      if (event.target === el) el.close('safe');
    });
    el.addEventListener('close', () => {
      el.remove();
      resolve(el.returnValue === 'confirm');
    });
    dialogs.append(el);
    el.showModal();
  });
}

// ───────────────────────── clipboard and sharing ─────────────────────────

const SHARE_TIMEOUT_MS = 30_000;

/** Hand `url` to the native share sheet, or copy it. Resolves only when that really completed. */
async function deliver(url: string, title: string): Promise<'shared' | 'copied'> {
  const run = async (): Promise<'shared' | 'copied'> => {
    // A touchscreen alone does not mean a desktop has a working share sheet.
    const { userAgentData } = navigator as Navigator & { userAgentData?: { mobile: boolean } };
    const mobile = userAgentData?.mobile ?? matchMedia('(pointer: coarse)').matches;
    if (mobile && typeof navigator.share === 'function' && navigator.canShare?.({ title, url })) {
      await navigator.share({ title, url });
      return 'shared';
    }
    await navigator.clipboard.writeText(url);
    return 'copied';
  };
  return Promise.race([
    run(),
    new Promise<never>((_, reject) => window.setTimeout(() => reject(new Error('timeout')), SHARE_TIMEOUT_MS)),
  ]);
}

function shareApi(key: string): string {
  return key.startsWith('recap:') ? `/api/recaps/${key.slice(6)}` : `/api/poems/${key}`;
}

function setShare(key: string, share: { active: boolean; path: string | null }): void {
  state.shares[key] = share;
  if (state.page.status === 'poem' && state.page.view.id === key) state.page.view.share = share;
}

/**
 * Publishing is two steps on purpose: the server issues a link that exposes
 * nothing, and only after the copy or share really completes does this
 * confirm it. Cancel, clipboard failure or timeout leaves it inactive.
 */
async function share(key: string): Promise<void> {
  const flashKey = `share-${key}`;
  await busy(flashKey, async () => {
    let attempt: ShareAttempt;
    try {
      attempt = await api<ShareAttempt>('POST', `${shareApi(key)}/share`);
    } catch (error) {
      flash(flashKey, describe(error), 'error');
      return;
    }
    const url = location.origin + attempt.path;
    try {
      const how = await deliver(url, 'Linejam');
      if (!attempt.active) await api('POST', `${shareApi(key)}/share/confirm`, { token: attempt.token });
      setShare(key, { active: true, path: attempt.path });
      flash(flashKey, how === 'copied' ? 'Link copied' : 'Shared');
    } catch {
      if (!attempt.active)
        await api('POST', `${shareApi(key)}/share/cancel`, { token: attempt.token }).catch(() => undefined);
      flash(flashKey, 'Not shared. Try again', 'error');
    }
  });
}

// ───────────────────────── actions ─────────────────────────

function entryFields(): { penName: string; code: string } {
  const pen = document.getElementById('pen-name') as HTMLInputElement | null;
  const code = document.getElementById('room-code') as HTMLInputElement | null;
  return { penName: normalizePenName(pen?.value ?? ''), code: normalizeCode(code?.value ?? '') };
}

async function enterGame(kind: 'create' | 'join'): Promise<void> {
  if (state.entryBusy) return;
  const { penName, code } = entryFields();
  state.errors = {};
  if (!penName) {
    state.errors.penName = 'Enter a pen name';
    nudge('penName');
    document.getElementById('pen-name')?.focus();
    return;
  }
  if (kind === 'join' && !isRoomCode(code)) {
    state.errors.code = 'Enter the 4-character code';
    nudge('code');
    document.getElementById('room-code')?.focus();
    return;
  }
  write(localStorage, 'linejam:penName', penName);
  write(localStorage, 'linejam:emblem', state.emblem);
  state.penName = penName;
  state.entryBusy = kind;
  render();
  try {
    await ensureGuest();
    const body = { penName, emblem: state.emblem };
    const room =
      kind === 'create'
        ? await api<RoomView>('POST', '/api/rooms', body)
        : await api<RoomView>('POST', `/api/rooms/${code}/join`, body);
    cue('join');
    state.entryBusy = null;
    if (
      state.account.user &&
      (state.account.profile?.penName !== penName || state.account.profile?.emblem !== state.emblem)
    ) {
      // Quietly sync the signed-in player's latest pen name/emblem without adding latency to room entry.
      void api<{ profile: AccountProfile }>('PUT', '/api/account/profile', { penName, emblem: state.emblem })
        .then(({ profile }) => {
          state.account.profile = profile;
        })
        .catch(() => undefined);
    }
    navigate(`/room/${room.code}`);
  } catch (error) {
    state.entryBusy = null;
    if (error instanceof ApiError && error.code === 'guest_invalid') state.guest = { status: 'invalid', guestId: null };
    else if (error instanceof ApiError && (error.code === 'pen_name_required' || error.code === 'pen_name_too_long')) {
      state.errors.penName = error.message;
      nudge('penName');
    } else if (kind === 'join') {
      state.errors.code = describe(error);
      nudge('code');
    } else flash('create', describe(error), 'error');
    render();
  }
}

async function roomAction(key: string, path: string, body: unknown = {}, flashKey = key): Promise<boolean> {
  const code = state.room?.code;
  if (!code) return false;
  let ok = false;
  await busy(key, async () => {
    try {
      const result = await api<RoomView | { closed?: true; left?: true }>('POST', `/api/rooms/${code}/${path}`, body);
      if (result && 'version' in result) accept(result);
      ok = true;
    } catch (error) {
      flash(flashKey, describe(error), 'error');
    }
  });
  return ok;
}

async function copy(text: string, flashKey: string, done: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    flash(flashKey, done);
  } catch {
    // Never claim success; offer the retry by leaving the control as it was.
    flash(flashKey, 'Not copied. Try again', 'error');
  }
}

function poemText(lines: { text: string }[]): string {
  return lines.map((l) => l.text).join('\n');
}

function currentPrint() {
  if (state.route.name === 'poem' && state.page.status === 'poem' && state.page.view.participant)
    return state.page.view;
  const game = state.room?.game;
  if (state.route.name !== 'room' || game?.role !== 'writer' || game.status !== 'complete' || !game.circle) return;
  const poem = shownPoem(game.circle, state.replay);
  if (poem?.lines) return { id: poem.id, lines: poem.lines, writers: game.writers };
}

const THEMES: Theme[] = ['system', 'light', 'dark'];

const actions: Record<string, (el: HTMLElement) => void | Promise<void>> = {
  theme(el) {
    state.theme = THEMES[(THEMES.indexOf(state.theme) + 1) % THEMES.length]!;
    if (state.theme === 'system') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = state.theme;
    write(localStorage, 'linejam:theme', state.theme === 'system' ? null : state.theme);
    render();
    el.classList.add('is-turned');
  },
  sound() {
    state.muted = !state.muted;
    if (state.muted) stopSound();
    write(localStorage, 'linejam:muted', state.muted ? '1' : '0');
    render();
    cue('tap');
  },
  menu() {
    state.menuOpen = !state.menuOpen;
    render();
    if (state.menuOpen) (root.querySelector('.menu-item') as HTMLElement | null)?.focus();
  },
  trailer() {
    showTrailer(dialogs, state.muted);
  },
  async help() {
    closeMenu(true);
    await dialog({
      title: 'How to play',
      body: `<ol class="help"><li><strong>Write</strong> one line each round. You see the line before yours, nothing else.</li><li><strong>Pass</strong> for nine rounds: <span class="mono">1 2 3 4 5 4 3 2 1</span> words.</li><li><strong>Read</strong> your poem aloud. Only you see the words. Listen to the others, then revisit the poems together.</li></ol>`,
      safe: 'Close',
    });
  },
  async 'leave-room'() {
    closeMenu(true);
    const confirmed = await dialog({ title: 'Leave room?', body: '', safe: 'Stay', confirm: { label: 'Leave room' } });
    if (!confirmed) return;
    const code = state.room?.code;
    try {
      await api('POST', `/api/rooms/${code}/leave`);
      navigate('/');
    } catch (error) {
      flash('circle', describe(error), 'error');
    }
  },
  async 'end-game'() {
    closeMenu(true);
    const confirmed = await dialog({
      title: 'End game?',
      body: '<p>Unfinished poems are discarded.</p>',
      safe: 'Keep playing',
      confirm: { label: 'End game' },
    });
    if (confirmed) await roomAction('end', 'end');
  },
  async 'close-room'() {
    closeMenu(true);
    const confirmed = await dialog({
      title: 'Close room?',
      body: '<p>The room code stops working.</p>',
      safe: 'Keep open',
      confirm: { label: 'Close room' },
    });
    if (confirmed && (await roomAction('close', 'close'))) {
      state.roomGone = 'closed';
      render();
    }
  },
  emblem(el) {
    const id = el.dataset.emblem;
    if (!isEmblem(id)) return;
    state.emblem = id;
    write(localStorage, 'linejam:emblem', id);
    render();
    el.classList.add('is-picked');
  },
  'join-form'() {
    if (state.route.name !== 'landing' || state.entryBusy) return;
    state.route.joining = !state.route.joining;
    state.errors = {};
    render();
    const field = document.getElementById(state.route.joining ? 'room-code' : 'pen-name');
    field?.focus({ preventScroll: true });
    if (field) {
      const { top, bottom } = field.getBoundingClientRect();
      if (top < 0 || bottom > innerHeight) field.scrollIntoView({ block: 'nearest' });
    }
  },
  'to-top'() {
    window.scrollTo(0, 0);
    root.querySelector<HTMLElement>('.brand')?.focus({ preventScroll: true });
  },
  create: () => enterGame('create'),
  async 'fresh-guest'() {
    try {
      await ensureGuest(true);
    } catch {
      state.guest = { status: 'offline', guestId: null };
    }
    render();
  },
  async 'retry-guest'() {
    state.guest = { status: 'checking', guestId: null };
    render();
    await loadGuest();
    render();
  },
  'retry-room': () => enter(),
  'copy-code': () => copy(state.room!.code, 'copy-code', 'Code copied'),
  async 'share-invite'() {
    const url = `${location.origin}/join?code=${state.room!.code}`;
    try {
      const how = await deliver(url, 'Join my Linejam room');
      flash('share-invite', how === 'copied' ? 'Link copied' : 'Shared');
    } catch {
      flash('share-invite', 'Not shared. Try again', 'error');
    }
  },
  'type-size'() {
    state.largeType = !state.largeType;
    render();
  },
  studio() {
    const poem = currentPrint();
    if (poem) printStudio(poem, dialogs);
  },
  async start() {
    if (await roomAction('start', 'start')) cue('start');
  },
  async 'play-again'() {
    if (await roomAction('start', 'start', {}, 'circle')) cue('start');
  },
  'to-lobby': async () => void (await roomAction('lobby', 'lobby', {}, 'circle')),
  async reveal(el) {
    const poemId = el.dataset.poem;
    if (poemId && (await roomAction('reveal', 'reveal', { poemId }, 'circle'))) cue('reveal');
  },
  async 'finish-reading'(el) {
    const poemId = el.dataset.poem;
    if (poemId && (await roomAction('finish', 'finish-reading', { poemId }, 'circle'))) cue('finish');
  },
  'open-poem'(el) {
    state.replay = el.dataset.poem ?? null;
    render();
    const sheet = root.querySelector<HTMLElement>('.poem-sheet');
    sheet?.focus({ preventScroll: true });
    if (sheet && sheet.getBoundingClientRect().top < 0) window.scrollTo(0, 0);
  },
  async heart() {
    const onPage = state.page.status === 'poem' ? state.page.view : null;
    const circle = state.room?.game?.circle;
    const shown = circle && shownPoem(circle, state.replay);
    const poemId = onPage?.id ?? shown?.id;
    if (!poemId) return;
    const hearted = onPage?.favorited ?? shown?.hearted;
    await busy('heart', async () => {
      try {
        const shareToken = state.route.name === 'poem' ? state.route.share : null;
        const result = await api<{ favorited: boolean; hearts: number }>('POST', `/api/poems/${poemId}/favorite`, {
          on: !hearted,
          ...(shareToken ? { share: shareToken } : {}),
        });
        if (onPage) Object.assign(onPage, { favorited: result.favorited, hearts: result.hearts });
        if (result.favorited) cue('heart');
      } catch (error) {
        flash(onPage ? 'export' : 'circle', describe(error), 'error');
      }
    });
  },
  async 'archive-heart'(el) {
    const entry = state.archive.entries.find((p) => p.id === el.dataset.poem);
    if (!entry) return;
    try {
      const result = await api<{ favorited: boolean }>('POST', `/api/poems/${entry.id}/favorite`, {
        on: !entry.favorited,
      });
      entry.favorited = result.favorited;
      if (result.favorited) cue('heart');
      // Favorites first, then newest.
      state.archive.entries.sort((a, b) => Number(b.favorited) - Number(a.favorited) || b.completedAt - a.completedAt);
      render();
    } catch {
      await loadArchive();
    }
  },
  share: (el) => share(el.dataset.share!),
  async 'copy-share'(el) {
    const key = el.dataset.share!;
    const path = state.page.status === 'poem' ? state.page.view.share.path : state.shares[key]?.path;
    if (path) await copy(location.origin + path, `share-${key}`, 'Link copied');
  },
  async 'revoke-share'(el) {
    const key = el.dataset.share!;
    await busy(`share-${key}`, async () => {
      try {
        await api('DELETE', `${shareApi(key)}/share`);
        setShare(key, { active: false, path: null });
        flash(`share-${key}`, 'Link revoked');
      } catch (error) {
        flash(`share-${key}`, describe(error), 'error');
      }
    });
  },
  'copy-text'() {
    if (state.page.status === 'poem') return copy(poemText(state.page.view.lines), 'export', 'Text copied');
  },
  async 'save-image'() {
    const poem = currentPrint();
    if (!poem) return;
    try {
      await saveImage(poem);
      cue('print');
      flash('export', 'Image saved');
    } catch {
      flash('export', 'Not saved. Try again', 'error');
    }
  },
  'load-archive': () => loadArchive(),
  'load-page': loadPage,
  async 'load-account'() {
    state.account.status = 'checking';
    render();
    await loadAccount(true);
    render();
  },
  'reset-email'() {
    state.accountMailSent = null;
    state.accountError = null;
    render();
    document.getElementById('account-email')?.focus();
  },
  async 'passkey-sign-in'() {
    state.accountError = null;
    state.accountNotice = null;
    await busy('account-passkey', async () => {
      try {
        const { signInWithPasskey } = await authClient();
        await signInWithPasskey();
        const data = await loadAccount(true, { syncFromAccount: true });
        if (data?.user) {
          state.accountNotice = 'Signed in with your passkey.';
          cue('success');
        }
      } catch (error) {
        state.accountError = error instanceof Error ? error.message : 'Passkey sign-in failed. Try again.';
        cue('error');
      }
    });
  },
  async 'passkey-create'() {
    state.accountError = null;
    state.accountNotice = null;
    await busy('account-passkey', async () => {
      try {
        const { createAccountWithPasskey } = await authClient();
        await createAccountWithPasskey();
        const data = await loadAccount(true, { syncFromAccount: true });
        if (data?.user) {
          state.accountNotice =
            data.guestLinked || data.stats.poems > 0
              ? 'Account created with your passkey. Your saved poems are now linked.'
              : 'Account created with your passkey.';
          cue('success');
        }
      } catch (error) {
        state.accountError = error instanceof Error ? error.message : 'Could not create a passkey. Try again.';
        cue('error');
      }
    });
  },
  async 'passkey-add'() {
    state.accountError = null;
    await busy('account-passkey', async () => {
      try {
        const { addPasskey } = await authClient();
        await addPasskey();
        await loadAccount(true);
        flash('account-passkey', 'Passkey added');
      } catch (error) {
        flash('account-passkey', error instanceof Error ? error.message : 'Could not add a passkey', 'error');
      }
    });
  },
  async 'sign-out'() {
    state.accountError = null;
    state.accountNotice = null;
    await busy('account-sign-out', async () => {
      try {
        await api('POST', '/api/account/sign-out');
        state.account.user = null;
        state.account.profile = null;
        state.account.guestLinked = false;
        state.archive = { status: 'loading', entries: [] };
        await loadAccount(true);
        state.accountNotice = 'Signed out. Your poems stay safely in your account.';
        cue('tap');
      } catch (error) {
        state.accountError = describe(error);
        cue('error');
      }
    });
  },
};

async function submitMagicLink(): Promise<void> {
  const input = document.getElementById('account-email') as HTMLInputElement | null;
  const email = (input?.value ?? state.accountEmail).trim();
  state.accountEmail = email;
  state.accountError = null;
  state.accountNotice = null;
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    state.accountError = 'Enter a valid email address.';
    nudge('accountEmail');
    input?.focus();
    return;
  }
  await busy('account-email', async () => {
    try {
      const { sendMagicLink } = await authClient();
      await sendMagicLink(email);
      state.accountMailSent = email;
      cue('success');
    } catch (error) {
      state.accountError = error instanceof Error ? error.message : 'Could not send the sign-in link.';
      cue('error');
    }
  });
}

async function submitProfile(): Promise<void> {
  const input = document.getElementById('account-pen-name') as HTMLInputElement | null;
  const penName = normalizePenName(input?.value ?? state.penName);
  state.errors = {};
  if (!penName) {
    state.errors.penName = 'Enter a pen name';
    nudge('penName');
    input?.focus();
    return;
  }
  await busy('account-profile', async () => {
    try {
      const { profile } = await api<{ profile: AccountProfile }>('PUT', '/api/account/profile', {
        penName,
        emblem: state.emblem,
      });
      state.penName = profile.penName;
      write(localStorage, 'linejam:penName', profile.penName);
      write(localStorage, 'linejam:emblem', state.emblem);
      state.account.profile = profile;
      flash('account-profile', 'Profile saved');
    } catch (error) {
      if (error instanceof ApiError && (error.code === 'pen_name_required' || error.code === 'pen_name_too_long')) {
        state.errors.penName = error.message;
        nudge('penName');
      } else {
        flash('account-profile', describe(error), 'error');
      }
    }
  });
}

/** True while the assignment on screen is still `busyKey`'s. */
function onAssignment(busyKey: string): boolean {
  const game = state.room?.game;
  return Boolean(game?.assignment && lineBusyKey(game.id, game.assignment.lineIndex) === busyKey);
}

async function submitLine(): Promise<void> {
  const room = state.room;
  const game = room?.game;
  const assignment = game?.assignment;
  const input = document.getElementById('line-input') as HTMLTextAreaElement | null;
  if (!room || !game || !assignment || !input) return;
  const busyKey = lineBusyKey(game.id, assignment.lineIndex);
  if (state.busy[busyKey]) return;
  const problem = checkLine(input.value, assignment.lineIndex);
  if (problem) {
    state.lineError = problem.message;
    nudge('compose');
    input.focus();
    return;
  }
  state.lineError = null;
  const key = draftKey();
  const origin = input.form?.querySelector('[data-pass]')?.getBoundingClientRect();
  // Pending feedback at once; the acknowledgement only after the server accepts.
  await busy(busyKey, async () => {
    try {
      const receipt = await api<SubmitResult>('POST', `/api/rooms/${room.code}/lines`, {
        poemId: assignment.poemId,
        lineIndex: assignment.lineIndex,
        text: input.value,
      });
      if (key) write(sessionStorage, key, null);
      if (receipt.created && state.room?.game?.id === game.id) {
        cue(assignment.words, assignment.lineIndex);
        if (origin) acknowledgePass(origin);
      }
      accept(await api<RoomView>('GET', `/api/rooms/${room.code}`));
    } catch (error) {
      // The draft stays exactly as typed. A retry of an accepted line is harmless.
      // A failure that settles after the round moved on belongs to no composer on screen.
      if (!onAssignment(busyKey)) return;
      state.lineError = error instanceof NetworkError ? 'Not sent. Try again' : describe(error);
      nudge('compose');
    }
  });
}

function closeMenu(refocus: boolean): void {
  if (!state.menuOpen) return;
  state.menuOpen = false;
  render();
  if (refocus) document.getElementById('menu-button')?.focus();
}

// ───────────────────────── events ─────────────────────────

installFlick(root);
installFeedback(() => state.muted);

root.addEventListener('click', (event) => {
  const target = event.target as HTMLElement;
  const link = target.closest<HTMLAnchorElement>('a[data-link]');
  if (link && !event.metaKey && !event.ctrlKey && !event.shiftKey && event.button === 0) {
    event.preventDefault();
    navigate(link.getAttribute('href')!);
    return;
  }
  const el = target.closest<HTMLElement>('[data-action]');
  if (el && !(el as HTMLButtonElement).disabled) {
    void actions[el.dataset.action!]?.(el);
    return;
  }
});

document.addEventListener('click', (event) => {
  if (state.menuOpen && !(event.target as HTMLElement).closest('.menu-wrap')) closeMenu(false);
});

// Tapping a composer key must not blur the line first: that would drop the phone
// keyboard and restore the art, moving the key before the tap lands.
root.addEventListener('pointerdown', (event) => {
  const key = (event.target as HTMLElement).closest('.compose button');
  if (key && document.activeElement?.id === 'line-input') event.preventDefault();
});

root.addEventListener('submit', (event) => {
  event.preventDefault();
  const form = (event.target as HTMLElement).dataset.form;
  if (form === 'join') void enterGame('join');
  else if (form === 'line') void submitLine();
  else if (form === 'magic-link') void submitMagicLink();
  else if (form === 'profile') void submitProfile();
});

root.addEventListener('input', (event) => {
  const el = event.target as HTMLInputElement | HTMLTextAreaElement;
  switch (el.dataset.input) {
    case 'pen-name':
      if (state.errors.penName) {
        state.errors.penName = undefined;
        render();
      }
      break;
    case 'account-email':
      state.accountEmail = el.value;
      if (state.accountError) {
        state.accountError = null;
        render();
      }
      break;
    case 'code': {
      const clean = normalizeCode(el.value).slice(0, CODE_LENGTH);
      if (clean !== el.value) el.value = clean;
      if (state.errors.code) {
        state.errors.code = undefined;
        render();
      }
      break;
    }
    case 'line': {
      state.draft = el.value;
      const key = draftKey();
      if (key) write(sessionStorage, key, el.value || null);
      const target = state.room?.game?.assignment?.words ?? 0;
      const before = state.tally;
      state.tally = countWords(el.value);
      // The browser owns the actual text. Rebuild the console only when
      // a word mark, a validation message or the pass key changes.
      if (before === state.tally && !state.lineError) return;
      state.lineError = null;
      if (state.tally > target && before <= target) nudge('compose');
      else render();
      break;
    }
  }
});

root.addEventListener('keydown', (event) => {
  const target = event.target as HTMLElement;
  if (
    event.key === 'Escape' &&
    !state.menuOpen &&
    state.route.name === 'landing' &&
    state.route.joining &&
    !state.route.code
  ) {
    void actions['join-form']!(target);
    return;
  }
  if (event.key === 'Escape' && state.menuOpen) {
    event.preventDefault();
    closeMenu(true);
    return;
  }
  if (event.repeat && event.key === 'Enter' && !event.isComposing && target.matches('button, #line-input')) {
    event.preventDefault();
    return;
  }
  // Enter passes the line; Shift+Enter is not needed — a line has no line breaks.
  if (event.key === 'Enter' && target.id === 'line-input' && !event.isComposing) {
    event.preventDefault();
    void submitLine();
    return;
  }
  if (
    target.getAttribute('role') === 'radio' &&
    ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].includes(event.key)
  ) {
    event.preventDefault();
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1;
    const index = EMBLEMS.indexOf(state.emblem);
    const next = EMBLEMS[(index + step + EMBLEMS.length) % EMBLEMS.length] as Emblem;
    const key = root.querySelector<HTMLElement>(`[data-emblem="${next}"]`);
    if (key) {
      void actions.emblem!(key);
      key.focus();
    }
  }
  if (target.classList.contains('menu-item') && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
    event.preventDefault();
    const items = [...root.querySelectorAll<HTMLElement>('.menu-item')];
    const next = items[(items.indexOf(target) + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length];
    next?.focus();
  }
});

window.addEventListener('popstate', () => void enter());

// A mute change in another tab applies here too.
window.addEventListener('storage', (event) => {
  if (event.key === 'linejam:muted') {
    state.muted = event.newValue === '1';
    if (state.muted) stopSound();
    render();
  }
});

const initialRoute = state.route;
render();
// The landing form is already interactive. A late guest check must not
// reparse the URL, close Join or move the player back to the top.
if (initialRoute.name === 'landing' && location.hash === '#trailer') {
  document.getElementById('trailer')?.scrollIntoView();
}
void loadAccount(initialRoute.name === 'account').then(() => render());
void loadGuest().then(() => {
  render();
  if (state.route === initialRoute && initialRoute.name !== 'landing') return enter();
});
