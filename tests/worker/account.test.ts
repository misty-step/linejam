import { reset } from 'cloudflare:test';
import { afterEach, describe, expect, it } from 'vitest';
import type { AccountView, ArchiveEntry, PoemView, RoomView } from '../../shared/types.ts';
import { displayEmail } from '../../src/account.ts';
import { createAuth } from '../../src/better-auth.ts';
import { getMigrations } from 'better-auth/db/migration';
import type { Env } from '../../src/env.ts';
import { scrub } from '../../src/telemetry.ts';
import worker from '../../src/worker.ts';
import { bindings, ORIGIN, line } from './helpers.ts';
import migrationSql from '../../migrations/0001_auth.sql?raw';

const AUTH_SECRET = 'local-test-better-auth-secret-0123456789abcdef';

async function initD1(db: D1Database) {
  const cleaned = migrationSql
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n');
  const statements = cleaned
    .split(/;\s*\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  for (const sql of statements) {
    await db.prepare(sql).run();
  }
}

interface SentMail {
  from: { email: string; name?: string } | string;
  to: string | string[];
  subject: string;
  text?: string;
  html?: string;
}

function makeSite(options: { authSecret?: string; failOnD1?: boolean } = {}) {
  const inbox: SentMail[] = [];
  const d1 = options.failOnD1
    ? (new Proxy(
        {},
        {
          get(_, prop) {
            throw new Error(`D1 unexpectedly touched on hot-path via DB.${String(prop)}`);
          },
        }
      ) as unknown as D1Database)
    : bindings.DB;
  const env: Env = {
    ...bindings,
    DB: d1,
    BETTER_AUTH_SECRET: options.authSecret === undefined ? AUTH_SECRET : options.authSecret || undefined,
    EMAIL: {
      send: async (msg: SentMail) => {
        inbox.push(msg);
        return { messageId: `msg_${inbox.length}` };
      },
    } as unknown as SendEmail,
    EMAIL_FROM: 'linejam@forms.mistystep.io',
  };
  const ctx = {
    waitUntil() {},
    passThroughOnException() {},
  } as unknown as ExecutionContext;

  function browser(ipSuffix = '1') {
    const cookies = new Map<string, string>();
    const cookieHeader = () => [...cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
    const send = async (
      method: string,
      path: string,
      body?: unknown,
      extraHeaders: Record<string, string> = {}
    ): Promise<Response> => {
      const headers: Record<string, string> = {
        origin: ORIGIN,
        'cf-connecting-ip': `203.0.113.${ipSuffix}`,
        ...extraHeaders,
      };
      const jar = cookieHeader();
      if (jar) headers.cookie = jar;
      let payload: string | undefined;
      if (method !== 'GET' && method !== 'HEAD') {
        headers['content-type'] ??= 'application/json';
        payload = JSON.stringify(body ?? {});
      }
      const response = await worker.fetch(new Request(ORIGIN + path, { method, headers, body: payload }), env, ctx);
      for (const raw of response.headers.getSetCookie()) {
        const [pair] = raw.split(';');
        if (!pair) continue;
        const eq = pair.indexOf('=');
        if (eq === -1) continue;
        const name = pair.slice(0, eq).trim();
        const value = pair.slice(eq + 1).trim();
        if (/max-age=0/i.test(raw) || value === '') cookies.delete(name);
        else cookies.set(name, value);
      }
      return response;
    };

    const json = async <T = any>(
      method: string,
      path: string,
      body?: unknown
    ): Promise<{ status: number; body: T }> => {
      const res = await send(method, path, body);
      const text = await res.text();
      return { status: res.status, body: (text ? JSON.parse(text) : null) as T };
    };

    const signInByEmail = async (email: string) => {
      const sent = await send('POST', '/api/auth/sign-in/magic-link', {
        email,
        callbackURL: '/account?signed-in=1',
        errorCallbackURL: '/account?auth-error=invalid',
      });
      expect(sent.status, await sent.clone().text()).toBe(200);
      const mail = inbox.at(-1)!;
      expect(mail.to).toBe(email);
      expect(mail.from).toEqual({ email: 'linejam@forms.mistystep.io', name: 'Linejam' });
      const link = mail.text!.match(/https?:\/\/\S+/)![0];
      expect(link).toContain('/api/auth/magic-link/verify?token=');
      const verified = await send('GET', link.slice(ORIGIN.length));
      expect(verified.status).toBe(302);
      expect(verified.headers.get('location')).toBe(`${ORIGIN}/account?signed-in=1`);
      return { link, verified };
    };

    return { send, json, signInByEmail, cookies };
  }

  return { env, inbox, browser };
}

async function playTwoPlayerGame(
  b1: ReturnType<ReturnType<typeof makeSite>['browser']>,
  b2: ReturnType<ReturnType<typeof makeSite>['browser']>,
  names: [string, string]
) {
  await b1.json('POST', '/api/guest');
  await b2.json('POST', '/api/guest');
  const created = await b1.json<RoomView>('POST', '/api/rooms', { penName: names[0], emblem: 'orrery' });
  expect(created.status).toBe(201);
  const code = created.body.code;
  const joined = await b2.json<RoomView>('POST', `/api/rooms/${code}/join`, { penName: names[1], emblem: 'vesper' });
  expect(joined.status).toBe(200);
  const started = await b1.json<RoomView>('POST', `/api/rooms/${code}/start`);
  expect(started.status).toBe(200);
  const words = [1, 2, 3, 4, 5, 4, 3, 2, 1];
  for (let round = 0; round < words.length; round++) {
    for (const [idx, b] of [b1, b2].entries()) {
      const view = (await b.json<RoomView>('GET', `/api/rooms/${code}`)).body;
      const a = view.game!.assignment!;
      const res = await b.json('POST', `/api/rooms/${code}/lines`, {
        poemId: a.poemId,
        lineIndex: a.lineIndex,
        text: line(`p${idx}r${round}`, words[round]!),
      });
      expect(res.status).toBe(200);
    }
  }
  for (let step = 0; step < 6; step++) {
    const v1 = (await b1.json<RoomView>('GET', `/api/rooms/${code}`)).body;
    if (v1.phase === 'complete') {
      return { code, gameId: v1.game!.id, poemIds: v1.game!.circle!.poems.map((p) => p.id) };
    }
    const v2 = (await b2.json<RoomView>('GET', `/api/rooms/${code}`)).body;
    const circle = v1.game!.circle!;
    const reading = circle.poems.find((p) => p.state === 'reading');
    const id = reading?.id ?? circle.nextPoemId!;
    const reader = circle.poems.find((p) => p.id === id)!.readerIsYou ? b1 : b2;
    const action = reading ? 'finish-reading' : 'reveal';
    expect((await reader.json('POST', `/api/rooms/${code}/${action}`, { poemId: id })).status).toBe(200);
    void v2;
  }
  throw new Error('game did not complete');
}

afterEach(async () => {
  await reset();
});

describe('optional passwordless player accounts', () => {
  it('never touches D1 on guest room joins, real-time turns, reading circle, or guest archive', async () => {
    const site = makeSite({ failOnD1: true });
    const host = site.browser('1');
    const guest = site.browser('2');

    // Checking account status as a guest has no Better Auth cookie -> zero D1 calls.
    const acct = await host.json<AccountView>('GET', '/api/account');
    expect(acct.status).toBe(200);
    expect(acct.body.user).toBeNull();
    expect(acct.body.signIn).toEqual({ enabled: true, email: true });

    // Entire 9-round game + reading circle + archive + favorite runs with D1 completely disabled.
    const { poemIds } = await playTwoPlayerGame(host, guest, ['Ada', 'Bea']);
    const list = await host.json<ArchiveEntry[]>('GET', '/api/poems');
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(2);
    const fav = await host.json('POST', `/api/poems/${poemIds[0]}/favorite`, { on: true });
    expect(fav.status).toBe(200);
    expect(fav.body.hearts).toBe(1);
  });

  it('links guest poems & hearts seamlessly on magic-link sign-in, syncs across devices, and isolates on sign-out', async () => {
    await initD1(bindings.DB!);
    const site = makeSite();
    const laptop = site.browser('10');
    const friend = site.browser('11');

    // 1. Play as a guest on Laptop first and heart one poem.
    const first = await playTwoPlayerGame(laptop, friend, ['Marlowe', 'Ines']);
    const hearted = await laptop.json('POST', `/api/poems/${first.poemIds[0]}/favorite`, { on: true });
    expect(hearted.body).toMatchObject({ favorited: true, hearts: 1 });

    // 2. Sign in on Laptop via one-tap emailed link.
    const { link } = await laptop.signInByEmail('marlowe@example.com');

    // Reusing the same magic link is refused.
    const replay = await site.browser('99').send('GET', link.slice(ORIGIN.length));
    expect(replay.status).toBe(302);
    expect(replay.headers.get('location')).toMatch(/auth-error|error=/);

    // 3. Automatic guest continuity: poems & hearts transfer with zero duplicate hearts.
    const acct1 = await laptop.json<AccountView>('GET', '/api/account?detail=1');
    expect(acct1.status).toBe(200);
    expect(acct1.body.user?.email).toBe('marlowe@example.com');
    expect(acct1.body.guestLinked).toBe(true);
    expect(acct1.body.stats).toEqual({ games: 1, poems: 2, hearted: 1 });

    const laptopPoems = await laptop.json<ArchiveEntry[]>('GET', '/api/poems');
    expect(laptopPoems.body).toHaveLength(2);
    const loved = laptopPoems.body.find((p) => p.id === first.poemIds[0])!;
    expect(loved.favorited).toBe(true);
    const poemDetail = await laptop.json<PoemView>('GET', `/api/poems/${first.poemIds[0]}`);
    expect(poemDetail.body.hearts).toBe(1);
    expect(poemDetail.body.favorited).toBe(true);
    expect(poemDetail.body.participant).toBe(true);

    // Room seat & host authority stayed intact on Laptop after signing in!
    const roomState = await laptop.json<RoomView>('GET', `/api/rooms/${first.code}`);
    expect(roomState.status).toBe(200);
    expect(roomState.body.you.isHost).toBe(true);

    // Save profile on Laptop.
    const saved = await laptop.json('PUT', '/api/account/profile', { penName: 'Marlowe', emblem: 'orrery' });
    expect(saved.status).toBe(200);
    expect(saved.body.profile).toEqual({ penName: 'Marlowe', emblem: 'orrery' });

    // 4. Sign in on a fresh Phone (no guest cookie yet) with the same email.
    const phone = site.browser('12');
    await phone.signInByEmail('marlowe@example.com');
    const phoneAcct = await phone.json<AccountView>('GET', '/api/account?detail=1');
    expect(phoneAcct.status).toBe(200);
    expect(phoneAcct.body.profile).toEqual({ penName: 'Marlowe', emblem: 'orrery' });
    expect(phoneAcct.body.stats).toEqual({ games: 1, poems: 2, hearted: 1 });
    // Re-syncing is idempotent: asking again counts nothing twice.
    expect((await laptop.json<AccountView>('GET', '/api/account?detail=1')).body.stats).toEqual(phoneAcct.body.stats);
    expect(phoneAcct.body.guestId).toBeTruthy();

    // Phone immediately sees both poems from Laptop and the heart.
    const phonePoems = await phone.json<ArchiveEntry[]>('GET', '/api/poems');
    expect(phonePoems.body.map((p) => p.id).sort()).toEqual([...first.poemIds].sort());
    expect(phonePoems.body.find((p) => p.id === first.poemIds[0])!.favorited).toBe(true);

    expect((await phone.send('GET', `/poem/${loved.id}`)).status).toBe(200);

    // 5. Phone plays a new game while signed in -> Laptop sees the new poems automatically!
    const second = await playTwoPlayerGame(phone, site.browser('13'), ['Marlowe', 'Sol']);
    const afterSecond = await laptop.json<ArchiveEntry[]>('GET', '/api/poems');
    expect(afterSecond.body).toHaveLength(4);
    expect(afterSecond.body.map((p) => p.id)).toContain(second.poemIds[0]);

    // 6. Verify RoomDO hot-path STILL never touches D1 even for a signed-in browser!
    const hotSite = makeSite({ failOnD1: true });
    const hotReq = new Request(`${ORIGIN}/api/rooms/${first.code}`, {
      method: 'GET',
      headers: {
        cookie: [...laptop.cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; '),
      },
    });
    const hotRes = await worker.fetch(hotReq, hotSite.env, { waitUntil() {} } as unknown as ExecutionContext);
    expect(hotRes.status).toBe(200);

    // 7. Another account sees zero of Marlowe's poems.
    const outsider = site.browser('14');
    await outsider.signInByEmail('ben@example.com');
    expect((await outsider.json<ArchiveEntry[]>('GET', '/api/poems')).body).toEqual([]);
    expect((await outsider.json('GET', `/api/poems/${first.poemIds[0]}`)).status).toBe(404);

    // 8. Signing out on Phone stops Phone from seeing Marlowe's archive; Laptop still has everything.
    const out = await phone.json('POST', '/api/account/sign-out');
    expect(out.status).toBe(200);
    expect((await phone.json<AccountView>('GET', '/api/account')).body.user).toBeNull();
    expect((await phone.json<ArchiveEntry[]>('GET', '/api/poems')).body).toEqual([]);
    expect((await laptop.json<ArchiveEntry[]>('GET', '/api/poems')).body).toHaveLength(4);

    // If Ben later signs in on that same Phone browser, Ben still cannot see Marlowe's poems.
    await phone.signInByEmail('ben@example.com');
    expect((await phone.json<ArchiveEntry[]>('GET', '/api/poems')).body).toEqual([]);
    // Sign-out lost nothing: both games and the heart are still Marlowe's.
    expect((await laptop.json<AccountView>('GET', '/api/account?detail=1')).body.stats).toEqual({
      games: 2,
      poems: 4,
      hearted: 1,
    });
  }, 20_000);

  it('has a D1 migration for every table and column Better Auth uses', async () => {
    await initD1(bindings.DB!);
    const { options } = createAuth({ ...bindings, BETTER_AUTH_SECRET: AUTH_SECRET }, ORIGIN);
    const pending = await getMigrations(options);
    expect(pending.toBeCreated).toEqual([]);
    expect(pending.toBeAdded).toEqual([]);
  });

  it('does not silently replace a refused guest seat during a signed-in account check', async () => {
    await initD1(bindings.DB!);
    const site = makeSite();
    const browser = site.browser();
    await browser.signInByEmail('returning@example.com');
    browser.cookies.set('linejam_guest_token', 'invalid');
    const account = await browser.json<AccountView>('GET', '/api/account');
    expect(account.body.user).not.toBeNull();
    expect(account.body.guestId).toBeNull();
    expect(browser.cookies.get('linejam_guest_token')).toBe('invalid');
    expect((await browser.json('GET', '/api/guest')).body.status).toBe('invalid');
  });

  it('keeps an active player signed in by renewing the session cookie in the browser', async () => {
    await initD1(bindings.DB!);
    const site = makeSite();
    const player = site.browser('20');
    await player.signInByEmail('robin@example.com');
    // Two days later: Better Auth's daily renewal is due.
    const age = 2 * 24 * 60 * 60 * 1000;
    await bindings
      .DB!.prepare('UPDATE session SET expiresAt = ?, updatedAt = ?')
      .bind(new Date(Date.now() + 90 * 86_400_000 - age).toISOString(), new Date(Date.now() - age).toISOString())
      .run();
    // An archive read must not use up the renewal: it cannot hand the browser a new cookie.
    await player.send('POST', '/api/guest');
    expect((await player.send('GET', '/api/poems')).status).toBe(200);
    const boot = await player.send('GET', '/api/account');
    const renewed = boot.headers.getSetCookie().find((cookie) => cookie.includes('session_token='));
    expect(renewed).toMatch(/Max-Age=7776000/);
  });

  it('rate-limits magic link requests per IP', async () => {
    await initD1(bindings.DB!);
    const site = makeSite();
    const attacker = site.browser('55');
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) {
      const res = await attacker.send('POST', '/api/auth/sign-in/magic-link', {
        email: `player${i}@example.com`,
      });
      statuses.push(res.status);
    }
    expect(statuses).toEqual([200, 200, 200, 429, 429]);
    expect(site.inbox).toHaveLength(3);
  });

  it('degrades cleanly when BETTER_AUTH_SECRET is unset and leaves guest play untouched', async () => {
    const site = makeSite({ authSecret: '' });
    const player = site.browser('70');
    const acct = await player.json<AccountView>('GET', '/api/account');
    expect(acct.status).toBe(200);
    expect(acct.body.signIn).toEqual({ enabled: false, email: false });
    expect(acct.body.user).toBeNull();
    expect((await player.send('GET', '/api/auth/get-session')).status).toBe(503);
    expect((await player.json('PUT', '/api/account/profile', { penName: 'Ada', emblem: 'loom' })).status).toBe(503);
    // Guest rooms still work immediately.
    expect((await player.json('POST', '/api/guest')).status).toBe(201);
    const created = await player.json<RoomView>('POST', '/api/rooms', { penName: 'Ada', emblem: 'loom' });
    expect(created.status).toBe(201);
  });

  it('hides synthetic passkey placeholder emails and scrubs Better Auth cookies in telemetry', () => {
    expect(displayEmail('abc123@passkey.invalid')).toBeNull();
    expect(displayEmail('poet@example.com')).toBe('poet@example.com');
    expect(scrub('cookie: better-auth.session_token=secret123; __Secure-better-auth.session_token=secret456')).toBe(
      'cookie: better-auth=[token]; better-auth=[token]'
    );
  });
});
