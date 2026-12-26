import { reset } from 'cloudflare:test';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CODE_ALPHABET,
  CODE_LENGTH,
  EMBLEMS,
  MAX_LINE_CHARS,
  MAX_PEN_NAME_CHARS,
  MIN_PLAYERS,
  ROOM_CAPACITY,
  ROUNDS,
  ROUND_WORDS,
  THEMES,
  emblemCatalog,
} from '../../shared/rules.ts';
import type {
  AccountView,
  GameRulesView,
  PlayerPreferences,
  PoemView,
  RecapSummary,
  RecapView,
  RoomView,
  ShareAttempt,
  SubmitResult,
} from '../../shared/types.ts';
import type { Env } from '../../src/env.ts';
import worker from '../../src/worker.ts';
import { bindings, call, line, ORIGIN } from './helpers.ts';
import migrationSql from '../../migrations/0001_auth.sql?raw';

afterEach(async () => {
  await reset();
});

async function initD1(db: D1Database) {
  const cleaned = migrationSql
    .split('\n')
    .filter((row) => !row.trim().startsWith('--'))
    .join('\n');
  for (const sql of cleaned
    .split(/;\s*\n/)
    .map((s) => s.trim())
    .filter(Boolean)) {
    await db.prepare(sql).run();
  }
}

describe('Headless-by-Default contract: /openapi.json, /llms.txt, /api/v1/rules', () => {
  it('serves a complete OpenAPI 3.1.0 contract at /openapi.json, /api/v1/openapi.json, and /api/openapi.json', async () => {
    const rootRes = await call<any>('GET', '/openapi.json');
    expect(rootRes.status).toBe(200);
    expect(rootRes.headers.get('content-type')).toContain('application/json');
    expect(rootRes.headers.get('x-content-type-options')).toBe('nosniff');

    const headRes = await call('HEAD', '/openapi.json');
    expect(headRes.status).toBe(200);

    const v1Res = await call<any>('GET', '/api/v1/openapi.json');
    expect(v1Res.status).toBe(200);
    expect(v1Res.headers.get('x-linejam-api-version')).toBe('1');
    expect(v1Res.body).toEqual(rootRes.body);

    const unversionedRes = await call<any>('GET', '/api/openapi.json');
    expect(unversionedRes.status).toBe(200);
    expect(unversionedRes.body).toEqual(rootRes.body);

    const spec = rootRes.body;
    expect(spec.openapi).toBe('3.1.0');
    expect(spec.info.title).toBe('Linejam API');
    expect(spec.components.securitySchemes).toHaveProperty('GuestBearerAuth');
    expect(spec.components.securitySchemes).toHaveProperty('GuestCookieAuth');
    expect(spec.components.securitySchemes).toHaveProperty('AccountSessionCookie');

    const requiredPaths = [
      '/api/v1/health',
      '/api/v1/rules',
      '/api/v1/guest',
      '/api/v1/preferences',
      '/api/v1/account',
      '/api/v1/account/profile',
      '/api/v1/account/sign-out',
      '/api/auth/sign-in/magic-link',
      '/api/auth/magic-link/verify',
      '/api/auth/get-session',
      '/api/auth/passkey/generate-register-options',
      '/api/auth/passkey/verify-registration',
      '/api/auth/passkey/generate-authenticate-options',
      '/api/auth/passkey/verify-authentication',
      '/api/auth/passkey/list-user-passkeys',
      '/api/auth/passkey/update-passkey',
      '/api/auth/passkey/delete-passkey',
      '/api/v1/rooms',
      '/api/v1/rooms/{code}',
      '/api/v1/rooms/{code}/ws',
      '/api/v1/rooms/{code}/join',
      '/api/v1/rooms/{code}/start',
      '/api/v1/rooms/{code}/assignment',
      '/api/v1/rooms/{code}/lines',
      '/api/v1/rooms/{code}/reveal',
      '/api/v1/rooms/{code}/finish-reading',
      '/api/v1/rooms/{code}/end',
      '/api/v1/rooms/{code}/lobby',
      '/api/v1/rooms/{code}/close',
      '/api/v1/rooms/{code}/leave',
      '/api/v1/poems',
      '/api/v1/poems/{id}',
      '/api/v1/poems/{id}/favorite',
      '/api/v1/poems/{id}/share',
      '/api/v1/poems/{id}/share/confirm',
      '/api/v1/poems/{id}/share/cancel',
      '/api/v1/favorites',
      '/api/v1/recaps',
      '/api/v1/recaps/{gameId}',
      '/api/v1/recaps/{gameId}/share',
      '/api/v1/recaps/{gameId}/share/confirm',
      '/api/v1/recaps/{gameId}/share/cancel',
      '/api/v1/telemetry/error',
    ];
    for (const p of requiredPaths) {
      expect(spec.paths, `Missing OpenAPI path ${p}`).toHaveProperty(p);
    }

    // Verify zero drift with shared/rules.ts
    expect(spec.components.schemas.GameRulesView.properties.roundWords.example).toEqual([...ROUND_WORDS]);
    expect(spec.components.schemas.EmblemInfo.properties.id.enum).toEqual([...EMBLEMS]);
    expect(spec.components.schemas.PlayerPreferences.properties.theme.enum).toEqual([...THEMES]);
  });

  it('serves deterministic rules metadata at GET /api/v1/rules and GET /api/rules', async () => {
    const v1 = await call<GameRulesView>('GET', '/api/v1/rules');
    const alias = await call<GameRulesView>('GET', '/api/rules');
    expect(v1.status).toBe(200);
    expect(v1.headers.get('x-linejam-api-version')).toBe('1');
    expect(alias.status).toBe(200);
    expect(alias.headers.get('x-linejam-api-version')).toBeNull();
    expect(v1.body).toEqual({
      apiVersion: 1,
      rounds: ROUNDS,
      roundWords: [...ROUND_WORDS],
      maxLineChars: MAX_LINE_CHARS,
      minPlayers: MIN_PLAYERS,
      roomCapacity: ROOM_CAPACITY,
      maxPenNameChars: MAX_PEN_NAME_CHARS,
      codeLength: CODE_LENGTH,
      codeAlphabet: CODE_ALPHABET,
      emblems: emblemCatalog(),
      themes: [...THEMES],
    });
    expect(alias.body).toEqual(v1.body);
  });

  it('enriches /llms.txt with OpenAPI discovery and /api/v1/ gameplay guide', async () => {
    const res = await call<string>('GET', '/llms.txt');
    expect(res.status).toBe(200);
    expect(res.body).toContain('/openapi.json');
    expect(res.body).toContain('/api/v1/rules');
    expect(res.body).toContain('/api/v1/guest');
    expect(res.body).toContain('/api/v1/preferences');
    expect(res.body).toContain('/api/v1/rooms');
    expect(res.body).toContain('/api/v1/recaps');
  });
});

describe('Headless player preferences (/api/v1/preferences)', () => {
  it('supports guest defaults, partial updates, clearing, isolation, and strict validation', async () => {
    expect((await call('GET', '/api/v1/preferences')).status).toBe(401);
    expect((await call('PUT', '/api/v1/preferences', { body: { theme: 'dark' } })).status).toBe(401);

    const a = (await call<{ guestId: string; token: string }>('POST', '/api/v1/guest', { body: { fresh: true } })).body;
    const b = (await call<{ guestId: string; token: string }>('POST', '/api/v1/guest', { body: { fresh: true } })).body;

    const initial = await call<PlayerPreferences>('GET', '/api/v1/preferences', { token: a.token });
    expect(initial.status).toBe(200);
    expect(initial.body).toEqual({
      penName: null,
      emblem: null,
      theme: 'system',
      muted: false,
      largeType: false,
      updatedAt: null,
    });

    const saved = await call<PlayerPreferences>('PUT', '/api/v1/preferences', {
      token: a.token,
      body: { penName: '  Ada   Lovelace ', emblem: 'prism', theme: 'dark', muted: true, largeType: true },
    });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({
      penName: 'Ada Lovelace',
      emblem: 'prism',
      theme: 'dark',
      muted: true,
      largeType: true,
    });
    expect(typeof saved.body.updatedAt).toBe('number');

    // Partial PATCH preserves untouched fields
    const patched = await call<PlayerPreferences>('PATCH', '/api/v1/preferences', {
      token: a.token,
      body: { muted: false, emblem: null },
    });
    expect(patched.status).toBe(200);
    expect(patched.body).toMatchObject({
      penName: 'Ada Lovelace',
      emblem: null,
      theme: 'dark',
      muted: false,
      largeType: true,
    });

    // Clear penName with null
    const cleared = await call<PlayerPreferences>('PUT', '/api/v1/preferences', {
      token: a.token,
      body: { penName: null },
    });
    expect(cleared.status).toBe(200);
    expect(cleared.body.penName).toBeNull();

    // Isolated from guest B
    const bPrefs = await call<PlayerPreferences>('GET', '/api/v1/preferences', { token: b.token });
    expect(bPrefs.body.theme).toBe('system');
    expect(bPrefs.body.penName).toBeNull();

    // Strict validation errors
    const cases: [Record<string, unknown>, number, string][] = [
      [{ bogus: true }, 400, 'bad_request'],
      [{ penName: 123 }, 400, 'bad_request'],
      [{ penName: '   ' }, 422, 'pen_name_required'],
      [{ penName: 'x'.repeat(MAX_PEN_NAME_CHARS + 1) }, 422, 'pen_name_too_long'],
      [{ emblem: 42 }, 400, 'bad_request'],
      [{ emblem: 'dragon' }, 422, 'invalid_emblem'],
      [{ theme: 'midnight' }, 422, 'invalid_theme'],
      [{ muted: 'yes' }, 422, 'invalid_preference'],
      [{ largeType: 1 }, 422, 'invalid_preference'],
    ];
    for (const [body, status, code] of cases) {
      const res = await call<any>('PUT', '/api/v1/preferences', { token: a.token, body });
      expect(res.status, JSON.stringify(body)).toBe(status);
      expect(res.body.error.code, JSON.stringify(body)).toBe(code);
    }
  });

  it('migrates guest preferences to a signed-in account and syncs profile penName/emblem', async () => {
    await initD1(bindings.DB!);
    const inbox: { text?: string }[] = [];
    const env: Env = {
      ...bindings,
      BETTER_AUTH_SECRET: 'local-test-better-auth-secret-0123456789abcdef',
      EMAIL: {
        send: async (msg: { text?: string }) => {
          inbox.push(msg);
          return { messageId: 'm1' };
        },
      } as unknown as SendEmail,
      EMAIL_FROM: 'linejam@forms.mistystep.io',
    };
    const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
    const cookies = new Map<string, string>();
    const req = async (method: string, path: string, body?: unknown) => {
      const headers: Record<string, string> = { origin: ORIGIN, 'cf-connecting-ip': '203.0.113.9' };
      const jar = [...cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
      if (jar) headers.cookie = jar;
      const hasBody = method !== 'GET' && method !== 'HEAD' && method !== 'DELETE';
      if (hasBody) headers['content-type'] = 'application/json';
      const res = await worker.fetch(
        new Request(ORIGIN + path, { method, headers, body: hasBody ? JSON.stringify(body ?? {}) : undefined }),
        env,
        ctx
      );
      for (const raw of res.headers.getSetCookie()) {
        const [pair] = raw.split(';');
        if (!pair) continue;
        const eq = pair.indexOf('=');
        if (eq === -1) continue;
        const name = pair.slice(0, eq).trim();
        const value = pair.slice(eq + 1).trim();
        if (/max-age=0/i.test(raw) || value === '') cookies.delete(name);
        else cookies.set(name, value);
      }
      const text = await res.text();
      return { status: res.status, body: text ? JSON.parse(text) : null };
    };

    // Mint guest and save preferences before sign-in
    expect((await req('POST', '/api/v1/guest', { fresh: true })).status).toBe(201);
    expect(
      (await req('PUT', '/api/v1/preferences', { penName: 'Grace', emblem: 'orrery', theme: 'light', muted: true }))
        .status
    ).toBe(200);

    // Sign in via /api/v1/auth/sign-in/magic-link (verifies /api/v1/auth rewrite too)
    expect((await req('POST', '/api/v1/auth/sign-in/magic-link', { email: 'grace@example.com' })).status).toBe(200);
    const link = inbox.at(-1)!.text!.match(/https?:\/\/\S+/)![0];
    expect((await req('GET', link.slice(ORIGIN.length))).status).toBe(302);

    // Account link triggers guest preference migration
    const acct = (await req('GET', '/api/v1/account')).body as AccountView;
    expect(acct.user?.email).toBe('grace@example.com');
    const migrated = (await req('GET', '/api/v1/preferences')).body as PlayerPreferences;
    expect(migrated).toMatchObject({ penName: 'Grace', emblem: 'orrery', theme: 'light', muted: true });

    // Updating preferences while signed in syncs D1 account profile
    await req('PUT', '/api/v1/preferences', { penName: 'Admiral Grace', emblem: 'arch', largeType: true });
    const updatedAcct = (await req('GET', '/api/v1/account')).body as AccountView;
    expect(updatedAcct.profile).toEqual({ penName: 'Admiral Grace', emblem: 'arch' });

    // Saving a new name and emblem via /api/account/profile (as Chrome does) must NOT revert
    // when subsequently changing only mute through /api/v1/preferences
    const savedProfile = await req('PUT', '/api/account/profile', { penName: 'Grace Hopper', emblem: 'vesper' });
    expect(savedProfile.status).toBe(200);
    expect(savedProfile.body.profile).toEqual({ penName: 'Grace Hopper', emblem: 'vesper' });

    const mutePatch = await req('PATCH', '/api/v1/preferences', { muted: false });
    expect(mutePatch.status).toBe(200);
    expect(mutePatch.body).toMatchObject({
      penName: 'Grace Hopper',
      emblem: 'vesper',
      theme: 'light',
      muted: false,
      largeType: true,
    });
    expect((await req('GET', '/api/v1/preferences')).body).toMatchObject({
      penName: 'Grace Hopper',
      emblem: 'vesper',
      muted: false,
    });
    expect((await req('GET', '/api/account')).body.profile).toEqual({
      penName: 'Grace Hopper',
      emblem: 'vesper',
    });

    // Also verify PUT /api/v1/preferences with only muted preserves profile
    const mutePut = await req('PUT', '/api/v1/preferences', { muted: true });
    expect(mutePut.status).toBe(200);
    expect(mutePut.body).toMatchObject({ penName: 'Grace Hopper', emblem: 'vesper', muted: true });
    expect((await req('GET', '/api/account')).body.profile).toEqual({
      penName: 'Grace Hopper',
      emblem: 'vesper',
    });

    // Clearing penName via preferences clears D1 profile consistently (does not resurrect on GET)
    const cleared = await req('PATCH', '/api/v1/preferences', { penName: null });
    expect(cleared.status).toBe(200);
    expect(cleared.body.penName).toBeNull();
    expect((await req('GET', '/api/v1/preferences')).body.penName).toBeNull();
    expect((await req('GET', '/api/account')).body.profile).toBeNull();

    // Verify passkey registration options endpoint documented in OpenAPI works live (both /api/auth and /api/v1/auth)
    const pkOpts = await req('GET', '/api/auth/passkey/generate-register-options?name=Linejam');
    expect(pkOpts.status).toBe(200);
    expect(typeof pkOpts.body.challenge).toBe('string');
    expect(pkOpts.body.rp?.name).toBe('Linejam');
    const pkOptsV1 = await req('GET', '/api/v1/auth/passkey/generate-register-options?name=Linejam');
    expect(pkOptsV1.status).toBe(200);
    expect(typeof pkOptsV1.body.challenge).toBe('string');

    // Sign out without a request body (optional body parity)
    const rawSignOut = await worker.fetch(
      new Request(ORIGIN + '/api/v1/account/sign-out', {
        method: 'POST',
        headers: {
          origin: ORIGIN,
          cookie: [...cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; '),
        },
      }),
      env,
      ctx
    );
    expect(rawSignOut.status).toBe(200);
    expect(await rawSignOut.json()).toEqual({ ok: true });
  }, 20_000);
});

describe('Strict input validation across /api/v1/* endpoints', () => {
  it('rejects malformed fresh flag, ?v= poll cursor, reading poemId, favorite options, and share tokens', async () => {
    const badFresh = await call<any>('POST', '/api/v1/guest', { body: { fresh: 'yes' } });
    expect(badFresh.status).toBe(400);
    expect(badFresh.body.error.code).toBe('bad_request');

    const host = (await call<{ guestId: string; token: string }>('POST', '/api/v1/guest', { body: { fresh: true } }))
      .body;
    const guest2 = (await call<{ guestId: string; token: string }>('POST', '/api/v1/guest', { body: { fresh: true } }))
      .body;
    const room = (
      await call<RoomView>('POST', '/api/v1/rooms', {
        token: host.token,
        body: { penName: 'Ada', emblem: 'loom' },
      })
    ).body;
    await call('POST', `/api/v1/rooms/${room.code}/join`, {
      token: guest2.token,
      body: { penName: 'Bea', emblem: 'vesper' },
    });

    // ?v= validation
    expect((await call('GET', `/api/v1/rooms/${room.code}?v=-1`, { token: host.token })).status).toBe(200);
    const badV = await call<any>('GET', `/api/v1/rooms/${room.code}?v=abc`, { token: host.token });
    expect(badV.status).toBe(400);
    expect(badV.body.error.code).toBe('bad_request');
    const floatV = await call<any>('GET', `/api/v1/rooms/${room.code}?v=1.5`, { token: host.token });
    expect(floatV.status).toBe(400);

    // reveal / finish-reading poemId validation
    for (const action of ['reveal', 'finish-reading']) {
      const missing = await call<any>('POST', `/api/v1/rooms/${room.code}/${action}`, {
        token: host.token,
        body: {},
      });
      expect(missing.status).toBe(400);
      expect(missing.body.error.code).toBe('bad_request');
      const wrongType = await call<any>('POST', `/api/v1/rooms/${room.code}/${action}`, {
        token: host.token,
        body: { poemId: 123 },
      });
      expect(wrongType.status).toBe(400);
    }

    // favorite validation
    const badFavOn = await call<any>('POST', '/api/v1/poems/p_x/favorite', {
      token: host.token,
      body: { on: 'true' },
    });
    expect(badFavOn.status).toBe(400);
    expect(badFavOn.body.error.code).toBe('bad_request');
    const badFavShare = await call<any>('POST', '/api/v1/poems/p_x/favorite', {
      token: host.token,
      body: { share: 42 },
    });
    expect(badFavShare.status).toBe(400);

    // share confirm / cancel token validation
    for (const suffix of ['confirm', 'cancel']) {
      const badTok = await call<any>('POST', `/api/v1/poems/p_x/share/${suffix}`, {
        token: host.token,
        body: { token: '' },
      });
      expect(badTok.status).toBe(400);
      expect(badTok.body.error.code).toBe('bad_request');
    }
  });
});

describe('Full 3-player game lifecycle purely over /api/v1/* HTTP JSON', () => {
  it('completes create -> join -> 9 rounds -> reading circle -> recaps/poems -> share -> lobby -> end -> leave -> close', async () => {
    const names = ['Ada', 'Bea', 'Cam'];
    const players = await Promise.all(
      names.map(async (name, i) => {
        const res = await call<{ guestId: string; token: string }>('POST', '/api/v1/guest', { body: { fresh: true } });
        expect(res.status).toBe(201);
        return { name, emblem: EMBLEMS[i]!, guestId: res.body.guestId, token: res.body.token };
      })
    );
    const host = players[0]!;

    const created = await call<RoomView>('POST', '/api/v1/rooms', {
      token: host.token,
      body: { penName: host.name, emblem: host.emblem },
    });
    expect(created.status).toBe(201);
    const code = created.body.code;

    for (const p of players.slice(1)) {
      const joined = await call<RoomView>('POST', `/api/v1/rooms/${code}/join`, {
        token: p.token,
        body: { penName: p.name, emblem: p.emblem },
      });
      expect(joined.status).toBe(200);
    }

    const started = await call<RoomView>('POST', `/api/v1/rooms/${code}/start`, { token: host.token });
    expect(started.status).toBe(200);
    expect(started.body.phase).toBe('writing');
    const gameId = started.body.game!.id;

    // 9 rounds
    for (let round = 0; round < ROUNDS; round++) {
      for (const p of players) {
        const assign = await call<{
          phase: string;
          round: number;
          assignment: RoomView['game'] extends null ? never : any;
        }>('GET', `/api/v1/rooms/${code}/assignment`, { token: p.token });
        expect(assign.status).toBe(200);
        expect(assign.body.assignment.lineIndex).toBe(round);
        expect(assign.body.assignment.words).toBe(ROUND_WORDS[round]);
        const text = line(`${p.name}r${round + 1}`, ROUND_WORDS[round]!);
        const sub = await call<SubmitResult>('POST', `/api/v1/rooms/${code}/lines`, {
          token: p.token,
          body: { poemId: assign.body.assignment.poemId, lineIndex: round, text },
        });
        expect(sub.status).toBe(200);
        expect(sub.body).toEqual({ poemId: assign.body.assignment.poemId, lineIndex: round, text, created: true });
      }
    }

    // Reading circle
    let lastView = (await call<RoomView>('GET', `/api/v1/rooms/${code}`, { token: host.token })).body;
    expect(lastView.phase).toBe('reading');
    for (let i = 0; i < players.length; i++) {
      const views = await Promise.all(
        players.map(async (p) => ({
          player: p,
          view: (await call<RoomView>('GET', `/api/v1/rooms/${code}`, { token: p.token })).body,
        }))
      );
      const reader = views.find((v) => v.view.game!.circle!.canReveal)!;
      const poemId = reader.view.game!.circle!.nextPoemId!;
      expect(
        (await call('POST', `/api/v1/rooms/${code}/reveal`, { token: reader.player.token, body: { poemId } })).status
      ).toBe(200);
      const finished = await call<RoomView>('POST', `/api/v1/rooms/${code}/finish-reading`, {
        token: reader.player.token,
        body: { poemId },
      });
      expect(finished.status).toBe(200);
      lastView = finished.body;
    }
    expect(lastView.phase).toBe('complete');

    // Recaps list + detail + poems
    const recaps = await call<RecapSummary[]>('GET', '/api/v1/recaps', { token: host.token });
    expect(recaps.status).toBe(200);
    expect(recaps.body).toHaveLength(1);
    expect(recaps.body[0]).toMatchObject({ gameId, poemCount: 3, shared: false });

    const recap = await call<RecapView>('GET', `/api/v1/recaps/${gameId}`, { token: host.token });
    expect(recap.status).toBe(200);
    expect(recap.body.poems).toHaveLength(3);

    // Two-step share cancel + confirm + revoke on recap
    const cancelledAttempt = (await call<ShareAttempt>('POST', `/api/v1/recaps/${gameId}/share`, { token: host.token }))
      .body;
    expect(
      (
        await call('POST', `/api/v1/recaps/${gameId}/share/cancel`, {
          token: host.token,
          body: { token: cancelledAttempt.token },
        })
      ).body
    ).toEqual({ cancelled: true });

    const activeAttempt = (await call<ShareAttempt>('POST', `/api/v1/recaps/${gameId}/share`, { token: host.token }))
      .body;
    expect(
      (
        await call<ShareAttempt>('POST', `/api/v1/recaps/${gameId}/share/confirm`, {
          token: host.token,
          body: { token: activeAttempt.token },
        })
      ).body.active
    ).toBe(true);
    expect((await call<RecapSummary[]>('GET', '/api/v1/recaps', { token: host.token })).body[0]!.shared).toBe(true);
    expect((await call<RecapView>('GET', `/api/v1/recaps/${gameId}?share=${activeAttempt.token}`)).status).toBe(200);
    expect((await call('DELETE', `/api/v1/recaps/${gameId}/share`, { token: host.token })).body).toEqual({
      active: false,
    });
    expect((await call('GET', `/api/v1/recaps/${gameId}?share=${activeAttempt.token}`)).status).toBe(404);

    // Also read a poem via /api/v1/poems/:id
    const poemId = recap.body.poems[0]!.id;
    const poem = await call<PoemView>('GET', `/api/v1/poems/${poemId}`, { token: players[2]!.token });
    expect(poem.status).toBe(200);
    expect(poem.body.lines).toHaveLength(ROUNDS);

    // Return to lobby, start a second game and end it early, then leave & close
    expect((await call<RoomView>('POST', `/api/v1/rooms/${code}/lobby`, { token: host.token })).body.phase).toBe(
      'lobby'
    );
    expect((await call<RoomView>('POST', `/api/v1/rooms/${code}/start`, { token: host.token })).body.phase).toBe(
      'writing'
    );
    expect((await call<RoomView>('POST', `/api/v1/rooms/${code}/end`, { token: host.token })).body.phase).toBe('lobby');
    expect((await call('POST', `/api/v1/rooms/${code}/leave`, { token: players[1]!.token })).body).toEqual({
      left: true,
    });
    expect((await call('POST', `/api/v1/rooms/${code}/close`, { token: host.token })).body).toEqual({ closed: true });
  });

  it('accepts omitted bodies on every optional-body POST endpoint while still rejecting non-JSON content types', async () => {
    const rawFetch = async (
      method: string,
      path: string,
      options: { token?: string; body?: string; contentType?: string } = {}
    ) => {
      const headers: Record<string, string> = {};
      if (options.token) headers.authorization = `Bearer ${options.token}`;
      if (options.contentType) headers['content-type'] = options.contentType;
      const res = await worker.fetch(new Request(ORIGIN + path, { method, headers, body: options.body }), bindings, {
        waitUntil() {},
        passThroughOnException() {},
      } as unknown as ExecutionContext);
      const text = await res.text();
      return { status: res.status, body: text ? JSON.parse(text) : null };
    };

    // POST /api/v1/guest with NO body and NO Content-Type
    const g1 = await rawFetch('POST', '/api/v1/guest');
    expect(g1.status).toBe(201);
    const g2 = await rawFetch('POST', '/api/v1/guest', { contentType: 'application/json', body: '' });
    expect(g2.status).toBe(201);

    const created = await call<RoomView>('POST', '/api/v1/rooms', {
      token: g1.body.token,
      body: { penName: 'Ada', emblem: 'loom' },
    });
    expect(created.status).toBe(201);
    const code = created.body.code;
    await call('POST', `/api/v1/rooms/${code}/join`, {
      token: g2.body.token,
      body: { penName: 'Bea', emblem: 'vesper' },
    });

    // Reject text/plain even with empty body, and reject non-empty body without application/json
    expect(
      (await rawFetch('POST', `/api/v1/rooms/${code}/start`, { token: g1.body.token, contentType: 'text/plain' }))
        .status
    ).toBe(415);
    expect((await rawFetch('POST', `/api/v1/rooms/${code}/start`, { token: g1.body.token, body: '{}' })).status).toBe(
      415
    );
    expect(
      (
        await rawFetch('POST', `/api/v1/rooms/${code}/start`, {
          token: g1.body.token,
          contentType: 'application/json',
          body: '{bad',
        })
      ).status
    ).toBe(400);

    // POST /api/v1/rooms/{code}/start with NO body and NO Content-Type succeeds
    const started = await rawFetch('POST', `/api/v1/rooms/${code}/start`, { token: g1.body.token });
    expect(started.status).toBe(200);
    expect(started.body.phase).toBe('writing');
    const gameId = started.body.game.id;

    // Play through writing + reading
    const players = [
      { token: g1.body.token, name: 'Ada' },
      { token: g2.body.token, name: 'Bea' },
    ];
    for (let round = 0; round < ROUNDS; round++) {
      for (const p of players) {
        const assign = (await call<any>('GET', `/api/v1/rooms/${code}/assignment`, { token: p.token })).body.assignment;
        await call('POST', `/api/v1/rooms/${code}/lines`, {
          token: p.token,
          body: { poemId: assign.poemId, lineIndex: round, text: line(`${p.name}r${round}`, ROUND_WORDS[round]!) },
        });
      }
    }
    for (let i = 0; i < players.length; i++) {
      for (const p of players) {
        const view = (await call<RoomView>('GET', `/api/v1/rooms/${code}`, { token: p.token })).body;
        if (view.game?.circle?.canReveal) {
          const poemId = view.game.circle.nextPoemId!;
          await call('POST', `/api/v1/rooms/${code}/reveal`, { token: p.token, body: { poemId } });
          await call('POST', `/api/v1/rooms/${code}/finish-reading`, { token: p.token, body: { poemId } });
          break;
        }
      }
    }

    const recap = (await call<RecapView>('GET', `/api/v1/recaps/${gameId}`, { token: g1.body.token })).body;
    const poemId = recap.poems[0]!.id;

    // POST /favorite, /poems/{id}/share, /recaps/{gameId}/share all succeed with NO body and NO Content-Type
    const fav = await rawFetch('POST', `/api/v1/poems/${poemId}/favorite`, { token: g1.body.token });
    expect(fav.status).toBe(200);
    expect(fav.body.favorited).toBe(true);

    const poemShare = await rawFetch('POST', `/api/v1/poems/${poemId}/share`, { token: g1.body.token });
    expect(poemShare.status).toBe(201);
    expect(poemShare.body.active).toBe(false);

    const recapShare = await rawFetch('POST', `/api/v1/recaps/${gameId}/share`, {
      token: g1.body.token,
      contentType: 'application/json',
      body: '',
    });
    expect(recapShare.status).toBe(201);
    expect(recapShare.body.active).toBe(false);

    // Room lifecycle POST endpoints succeed without body
    expect((await rawFetch('POST', `/api/v1/rooms/${code}/lobby`, { token: g1.body.token })).status).toBe(200);
    expect(
      (
        await rawFetch('POST', `/api/v1/rooms/${code}/start`, {
          token: g1.body.token,
          contentType: 'application/json',
          body: '',
        })
      ).status
    ).toBe(200);
    expect((await rawFetch('POST', `/api/v1/rooms/${code}/end`, { token: g1.body.token })).status).toBe(200);
    expect((await rawFetch('POST', `/api/v1/rooms/${code}/leave`, { token: g2.body.token })).body).toEqual({
      left: true,
    });
    expect((await rawFetch('POST', `/api/v1/rooms/${code}/close`, { token: g1.body.token })).body).toEqual({
      closed: true,
    });
  });
});
