import { allocateRoomCode, parseRoomCode } from 'parlor/packages/core/src/index.ts';
import {
  CODE_ALPHABET,
  CODE_LENGTH,
  MAX_LINE_CHARS,
  MAX_PEN_NAME_CHARS,
  MIN_PLAYERS,
  ROOM_CAPACITY,
  ROUNDS,
  ROUND_WORDS,
  THEMES,
  decodePathSegment,
  emblemCatalog,
  roomCodeFromPath,
} from '../shared/rules.ts';
import {
  accountPrincipal,
  authFor,
  clearProfile,
  countPasskeys,
  displayEmail,
  hasAuthSessionCookie,
  isGuestLinkedTo,
  proxyRequest,
  publicOrigin,
  readProfile,
  readSession,
  recordGuestLink,
  removeGuestLink,
  saveProfile,
  signInCapabilities,
} from './account.ts';
import type { ArchiveStats, GameRulesView, PlayerPreferences } from '../shared/types.ts';
import { buildOpenApiSpec } from './openapi.ts';
import type { ShareKind } from './archive.ts';
import {
  guestCookie,
  presentedToken,
  requireGuest,
  requireSecret,
  shouldRenew,
  signGuestToken,
  verifyGuestToken,
} from './auth.ts';
import { TRAILER_BYTES, VERSION } from './generated/release.ts';
import { trailerResponse } from './trailer.ts';
import type { Env } from './env.ts';
import { Reject, failure, json, unwrap, type Result } from './http.ts';
import {
  BEACON_MAX_BYTES,
  RELEASE,
  beaconAllowed,
  beaconCapture,
  environment,
  exceptionCapture,
  report,
  sentryConfigured,
} from './telemetry.ts';

export { ArchiveDO } from './archive.ts';
export { LinejamBackend } from './legacy-vault.ts';
export { RoomDO } from './room.ts';

const SECURITY_HEADERS: Record<string, string> = {
  'content-security-policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
};

const NO_STATS: ArchiveStats = { games: 0, poems: 0, hearted: 0 };

function gameRules(): GameRulesView {
  return {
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
  };
}

/** Client-rendered pages. Anything else that is not an asset or an API route is a 404. */
const PAGES = [
  /^\/$/,
  /^\/join$/,
  /^\/room\/[^/]+$/,
  /^\/poems$/,
  /^\/poems\/[^/]+$/,
  /^\/poem\/[^/]+$/,
  /^\/recap\/[^/]+$/,
  /^\/account$/,
];

function secured(response: Response): Response {
  if (response.status === 101) return response;
  const out = new Response(response.body, response);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) out.headers.set(name, value);
  return out;
}

function roomCode(raw: string): string {
  const code = parseRoomCode(roomCodeFromPath(raw));
  if (!code.ok) throw new Reject(404, 'room_not_found', 'Room code not found');
  return code.value;
}

async function body(request: Request): Promise<Record<string, unknown>> {
  if (!(request.headers.get('content-type') ?? '').includes('application/json')) {
    throw new Reject(415, 'bad_request', 'Expected application/json');
  }
  let parsed: unknown;
  try {
    parsed = await request.json();
  } catch {
    throw new Reject(400, 'bad_request', 'Malformed JSON');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Reject(400, 'bad_request', 'Expected a JSON object');
  }
  return parsed as Record<string, unknown>;
}

async function optionalBody(request: Request): Promise<Record<string, unknown>> {
  const contentType = request.headers.get('content-type');
  const raw = await request.text();
  if (contentType && !contentType.includes('application/json')) {
    throw new Reject(415, 'bad_request', 'Expected application/json');
  }
  if (!raw.trim()) return {};
  if (!contentType) {
    throw new Reject(415, 'bad_request', 'Expected application/json');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Reject(400, 'bad_request', 'Malformed JSON');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Reject(400, 'bad_request', 'Expected a JSON object');
  }
  return parsed as Record<string, unknown>;
}

function send<T>(result: Result<T>, status = 200): Response {
  return json(unwrap(result), status);
}

/** [L1-8.3] A same-origin diagnostic beacon from the browser UI. No identity needed. */
async function telemetry(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (!(request.headers.get('content-type') ?? '').includes('application/json')) {
    throw new Reject(415, 'bad_request', 'Expected application/json');
  }
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > BEACON_MAX_BYTES) throw new Reject(413, 'too_large', 'Beacon too large');
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new Reject(400, 'bad_request', 'Malformed JSON');
  }
  const capture =
    typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? beaconCapture(parsed as Record<string, unknown>)
      : null;
  if (!capture) throw new Reject(400, 'bad_request', 'Not an error beacon');
  if (!beaconAllowed(Date.now())) throw new Reject(429, 'rate_limited', 'Too many error reports');
  ctx.waitUntil(report(env, capture));
  return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
}

async function optionalGuestId(request: Request, env: Env, now: number): Promise<string | null> {
  const token = presentedToken(request);
  if (!token || !env.GUEST_TOKEN_SECRET) return null;
  try {
    return (await verifyGuestToken(requireSecret(env.GUEST_TOKEN_SECRET), token, now)).guestId;
  } catch {
    return null;
  }
}

async function api(request: Request, env: Env, url: URL, ctx: ExecutionContext, isV1: boolean): Promise<Response> {
  const now = Date.now();
  const method = request.method;
  const path = isV1 ? url.pathname.slice('/api/v1'.length) : url.pathname.slice('/api'.length);
  const segments = path.split('/').filter(Boolean);
  const is = (m: string, ...shape: (string | null)[]) =>
    method === m && segments.length === shape.length && shape.every((part, i) => part === null || part === segments[i]);

  if (is('GET', 'openapi.json')) {
    return json(buildOpenApiSpec(publicOrigin(request, env)), 200, { 'cache-control': 'no-cache' });
  }

  if (is('GET', 'rules')) {
    return json(gameRules(), 200, { 'cache-control': 'no-cache' });
  }

  if (is('GET', 'health')) {
    requireSecret(env.GUEST_TOKEN_SECRET);
    // [L1-8.8] The release identity and whether error forwarding is wired; never a secret or DSN.
    return json({
      status: 'ok',
      environment: environment(env),
      release: RELEASE,
      version: VERSION,
      sentryConfigured: sentryConfigured(env),
    });
  }

  // A cross-site page cannot drive a player's session.
  if (method !== 'GET' && method !== 'HEAD') {
    const origin = request.headers.get('origin');
    const allowedOrigin = publicOrigin(request, env);
    if (origin && origin !== url.origin && origin !== allowedOrigin) {
      throw new Reject(403, 'cross_origin', 'Cross-origin request refused');
    }
  }

  if (is('POST', 'telemetry', 'error')) return telemetry(request, env, ctx);

  // ── optional passwordless accounts (Better Auth + D1; never on RoomDO hot-paths) ──
  if (segments[0] === 'auth') {
    const authRequest = isV1 ? new Request(new URL('/api' + path + url.search, url.origin).href, request) : request;
    const auth = await authFor(authRequest, env);
    return auth.handler(proxyRequest(authRequest, env));
  }

  const archive = () => env.ARCHIVE.get(env.ARCHIVE.idFromName('archive'));
  const room = (code: string) => env.ROOM.get(env.ROOM.idFromName(code));
  const origin = publicOrigin(request, env);

  const ensureLinked = async (userId: string, guestId: string): Promise<boolean> => {
    if (!env.DB) return false;
    if (await isGuestLinkedTo(env.DB, guestId, userId)) return false;
    const accountId = accountPrincipal(userId);
    unwrap(await archive().linkGuest({ guestId, accountId }));
    const existingProfile = await readProfile(env.DB, userId);
    if (existingProfile?.penName) {
      unwrap(
        await archive().setPreferences({
          guestId: accountId,
          patch: { penName: existingProfile.penName, emblem: existingProfile.emblem },
        })
      );
    }
    await recordGuestLink(env.DB, guestId, userId);
    return true;
  };

  if (segments[0] === 'account') {
    if (is('GET', 'account')) {
      const signIn = signInCapabilities(env);
      const detail = url.searchParams.get('detail') === '1';
      let guestId = await optionalGuestId(request, env, now);
      // The app asks this on every load, so this is where an active session is renewed.
      const headers = new Headers();
      const session = signIn.enabled ? await readSession(request, env, headers) : null;
      if (!session) {
        const stats = detail && guestId ? unwrap(await archive().statsFor({ guestId })) : NO_STATS;
        return json({ signIn, user: null, profile: null, stats, guestLinked: false, guestId }, 200, headers);
      }
      const acct = accountPrincipal(session.id);
      let guestLinked = false;
      if (!guestId && !presentedToken(request) && env.GUEST_TOKEN_SECRET) {
        const secret = requireSecret(env.GUEST_TOKEN_SECRET);
        guestId = crypto.randomUUID();
        const token = await signGuestToken(secret, guestId, now);
        headers.append('set-cookie', guestCookie(request, token, origin));
        await ensureLinked(session.id, guestId);
      } else if (guestId) {
        guestLinked = await ensureLinked(session.id, guestId);
      }
      const [profile, passkeys, stats] = await Promise.all([
        readProfile(env.DB!, session.id),
        countPasskeys(env.DB!, session.id),
        detail ? archive().statsFor({ guestId: acct }).then(unwrap) : NO_STATS,
      ]);
      return json(
        {
          signIn,
          user: {
            id: session.id,
            email: displayEmail(session.email),
            createdAt: session.createdAt.getTime(),
            passkeys,
          },
          profile,
          stats,
          guestLinked,
          guestId,
        },
        200,
        headers
      );
    }
    if (is('PUT', 'account', 'profile')) {
      if (!signInCapabilities(env).enabled) throw new Reject(503, 'accounts_unavailable', 'Accounts are not connected');
      const session = await readSession(request, env);
      if (!session) throw new Reject(401, 'unauthorized', 'Sign in first');
      const input = await body(request);
      const profile = await saveProfile(env.DB!, session.id, { penName: input.penName, emblem: input.emblem });
      unwrap(
        await archive().setPreferences({
          guestId: accountPrincipal(session.id),
          patch: { penName: profile.penName, emblem: profile.emblem },
        })
      );
      return json({ profile });
    }
    if (is('POST', 'account', 'sign-out')) {
      await optionalBody(request);
      const auth = await authFor(request, env);
      const session = await readSession(request, env);
      const guestId = await optionalGuestId(request, env, now);
      if (session && guestId) {
        unwrap(await archive().unlinkGuest({ guestId, accountId: accountPrincipal(session.id) }));
        await removeGuestLink(env.DB!, guestId, session.id);
      }
      const headers = new Headers({
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      });
      if (session) {
        const out = await auth.api.signOut({ headers: request.headers, asResponse: true });
        for (const cookie of out.headers.getSetCookie()) headers.append('set-cookie', cookie);
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
    }
    throw new Reject(404, 'not_found', 'Not found');
  }

  // ── guest identity ──
  if (is('POST', 'guest')) {
    const secret = requireSecret(env.GUEST_TOKEN_SECRET);
    const input = await optionalBody(request);
    if (input.fresh !== undefined && typeof input.fresh !== 'boolean') {
      throw new Reject(400, 'bad_request', 'Expected fresh to be a boolean');
    }
    const presented = presentedToken(request);
    if (presented && input.fresh !== true) {
      // A presented credential is either honored or refused. It is never
      // silently replaced by a different writer.
      const identity = await verifyGuestToken(secret, presented, now);
      const token = shouldRenew(identity, now) ? await signGuestToken(secret, identity.guestId, now) : presented;
      return json({ guestId: identity.guestId, token }, 200, { 'set-cookie': guestCookie(request, token, origin) });
    }
    const guestId = crypto.randomUUID();
    const token = await signGuestToken(secret, guestId, now);
    return json({ guestId, token }, 201, { 'set-cookie': guestCookie(request, token, origin) });
  }
  if (is('GET', 'guest')) {
    // Asking "who am I" is not an error for a first-time visitor: the answer is
    // a 200 that says none, ready, or invalid (so the browser can show recovery).
    if (!presentedToken(request)) return json({ status: 'none', guestId: null });
    let identity;
    try {
      identity = await requireGuest(request, env.GUEST_TOKEN_SECRET, now);
    } catch (error) {
      if (error instanceof Reject && error.code === 'guest_invalid') return json({ status: 'invalid', guestId: null });
      throw error;
    }
    const headers: Record<string, string> = {};
    if (shouldRenew(identity, now) && !request.headers.get('authorization')) {
      headers['set-cookie'] = guestCookie(
        request,
        await signGuestToken(requireSecret(env.GUEST_TOKEN_SECRET), identity.guestId, now),
        origin
      );
    }
    // A guest without an account cookie can restore a local draft immediately,
    // even if the parallel account check is slow or unavailable.
    return json(
      {
        status: 'ready',
        guestId: identity.guestId,
        ...(hasAuthSessionCookie(request) ? { accountPending: true } : {}),
      },
      200,
      headers
    );
  }

  // Archive principal: signed-in account if a Better Auth session cookie is present
  // (auto-linking the browser's guest id if not yet linked); otherwise pure guest token
  // with zero D1 queries.
  const archivePrincipal = async (required: boolean): Promise<string | null> => {
    const session = await readSession(request, env);
    if (session) {
      const guestId = await optionalGuestId(request, env, now);
      if (guestId) await ensureLinked(session.id, guestId);
      return accountPrincipal(session.id);
    }
    if (required) return (await requireGuest(request, env.GUEST_TOKEN_SECRET, now)).guestId;
    return requireGuest(request, env.GUEST_TOKEN_SECRET, now).then(
      (identity) => identity.guestId,
      (error: unknown) => {
        if (error instanceof Reject && error.status === 401) return null;
        throw error;
      }
    );
  };

  // ── public reads through a share link (no identity needed) ──
  const shareToken = url.searchParams.get('share');
  if (is('GET', 'poems', null) || is('GET', 'recaps', null)) {
    const principal = await archivePrincipal(false);
    const id = decodePathSegment(segments[1]!);
    if (id === null) throw new Reject(404, 'not_found', 'Not found');
    return segments[0] === 'poems'
      ? send(await archive().poem({ guestId: principal, poemId: id, shareToken }))
      : send(await archive().recap({ guestId: principal, gameId: id, shareToken }));
  }

  // ── operator import of pre-recompile data ──
  if (is('POST', 'admin', 'import')) {
    const key = env.LINEJAM_ADMIN_KEY;
    const given = request.headers.get('authorization');
    if (!key || key.length < 32 || given !== `Bearer ${key}`) throw new Reject(401, 'unauthorized', 'Unauthorized');
    return json(await archive().importLegacy(await body(request)));
  }

  // ── rooms (strictly off D1: pure signed guest token + RoomDO SQLite only) ──
  if (segments[0] === 'rooms') {
    const { guestId } = await requireGuest(request, env.GUEST_TOKEN_SECRET, now);
    if (is('POST', 'rooms')) {
      const input = await body(request);
      // The object's atomic create is the reservation. A separate availability
      // probe would race another creator between checking and claiming the code.
      let created: Response | undefined;
      const allocation = await allocateRoomCode({
        maxAttempts: 12,
        async isAvailable(code) {
          const result = await room(code).create({ code, guestId, penName: input.penName, emblem: input.emblem });
          if (!result.ok && result.code === 'code_taken') return false;
          created = send(result, 201);
          return true;
        },
      });
      if (allocation.ok && created) return created;
      throw new Reject(503, 'no_code_available', 'Try again');
    }
    if (segments[1]) {
      const code = roomCode(segments[1]);
      const stub = room(code);
      if (is('GET', 'rooms', null)) {
        const since = url.searchParams.get('v');
        if (since !== null && !/^-?\d+$/.test(since)) {
          throw new Reject(400, 'bad_request', 'Expected v to be an integer');
        }
        const view = unwrap(await stub.state({ guestId, since: since === null ? null : Number(since) }));
        return view === null
          ? new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } })
          : json(view);
      }
      if (is('GET', 'rooms', null, 'ws')) {
        if (request.headers.get('upgrade') !== 'websocket')
          throw new Reject(426, 'bad_request', 'Expected a WebSocket');
        const headers = new Headers(request.headers);
        headers.set('x-linejam-guest', guestId);
        return stub.fetch(new Request(request, { headers }));
      }
      if (is('GET', 'rooms', null, 'assignment')) return send(await stub.assignment({ guestId }));
      if (method === 'POST' && segments.length === 3) {
        switch (segments[2]) {
          case 'join': {
            const input = await body(request);
            return send(await stub.join({ guestId, penName: input.penName, emblem: input.emblem }));
          }
          case 'start':
            await optionalBody(request);
            return send(await stub.start({ guestId }));
          case 'lines': {
            const input = await body(request);
            return send(
              await stub.submit({ guestId, poemId: input.poemId, lineIndex: input.lineIndex, text: input.text })
            );
          }
          case 'reveal': {
            const input = await body(request);
            return send(await stub.reveal({ guestId, poemId: input.poemId }));
          }
          case 'finish-reading': {
            const input = await body(request);
            return send(await stub.finishReading({ guestId, poemId: input.poemId }));
          }
          case 'end':
            await optionalBody(request);
            return send(await stub.endGame({ guestId }));
          case 'lobby':
            await optionalBody(request);
            return send(await stub.toLobby({ guestId }));
          case 'close':
            await optionalBody(request);
            return send(await stub.close({ guestId }));
          case 'leave':
            await optionalBody(request);
            return send(await stub.leave({ guestId }));
        }
      }
    }
    throw new Reject(404, 'not_found', 'Not found');
  }

  // ── archive, preferences, recaps, favorites, sharing (signed-in account or guest) ──
  const principal = (await archivePrincipal(true))!;
  if (is('GET', 'preferences')) {
    const prefs: PlayerPreferences = unwrap(await archive().getPreferences({ guestId: principal }));
    if (principal.startsWith('account:') && env.DB) {
      const profile = await readProfile(env.DB, principal.slice('account:'.length));
      if (profile) {
        return json({
          ...prefs,
          penName: profile.penName || prefs.penName,
          emblem: profile.emblem,
        });
      }
    }
    return json(prefs);
  }
  if (is('PUT', 'preferences') || is('PATCH', 'preferences')) {
    const input = await body(request);
    const patch: Record<string, unknown> = { ...input };
    const profileTouched = 'penName' in input || 'emblem' in input;
    if (principal.startsWith('account:') && env.DB && (!('penName' in patch) || !('emblem' in patch))) {
      const profile = await readProfile(env.DB, principal.slice('account:'.length));
      if (profile) {
        if (!('penName' in patch) && profile.penName) patch.penName = profile.penName;
        if (!('emblem' in patch)) patch.emblem = profile.emblem;
      }
    }
    const saved = unwrap(await archive().setPreferences({ guestId: principal, patch }));
    if (principal.startsWith('account:') && env.DB && profileTouched) {
      const userId = principal.slice('account:'.length);
      if (saved.penName !== null) {
        await saveProfile(env.DB, userId, {
          penName: saved.penName,
          emblem: saved.emblem,
        });
      } else if ('penName' in input) {
        await clearProfile(env.DB, userId);
      }
    }
    return json(saved);
  }
  if (is('GET', 'poems')) return send(await archive().list({ guestId: principal }));
  if (is('GET', 'recaps')) return send(await archive().listRecaps({ guestId: principal }));
  if (is('GET', 'favorites')) return send(await archive().favorites({ guestId: principal }));
  const kind: ShareKind | null = segments[0] === 'poems' ? 'poem' : segments[0] === 'recaps' ? 'recap' : null;
  if (kind && segments[1] && method !== 'GET') {
    const id = decodePathSegment(segments[1]);
    if (id === null) throw new Reject(404, 'not_found', 'Not found');
    if (kind === 'poem' && is('POST', 'poems', null, 'favorite')) {
      const input = await optionalBody(request);
      if (input.on !== undefined && input.on !== null && typeof input.on !== 'boolean') {
        throw new Reject(400, 'bad_request', 'Expected on to be a boolean');
      }
      if (input.share !== undefined && input.share !== null && typeof input.share !== 'string') {
        throw new Reject(400, 'bad_request', 'Expected share to be a string');
      }
      const on = typeof input.on === 'boolean' ? input.on : null;
      const token = typeof input.share === 'string' ? input.share : null;
      return send(await archive().setFavorite({ guestId: principal, poemId: id, on, shareToken: token }));
    }
    if (is('POST', segments[0]!, null, 'share')) {
      await optionalBody(request);
      return send(await archive().beginShare({ guestId: principal, kind, id }), 201);
    }
    if (is('POST', segments[0]!, null, 'share', 'confirm')) {
      const input = await body(request);
      return send(await archive().confirmShare({ guestId: principal, kind, id, token: input.token }));
    }
    if (is('POST', segments[0]!, null, 'share', 'cancel')) {
      const input = await body(request);
      return send(await archive().cancelShare({ guestId: principal, token: input.token }));
    }
    if (is('DELETE', segments[0]!, null, 'share')) {
      return send(await archive().revokeShare({ guestId: principal, kind, id }));
    }
  }

  throw new Reject(404, 'not_found', 'Not found');
}

async function page(request: Request, env: Env, url: URL, ctx: ExecutionContext): Promise<Response> {
  const shell = async (status: number) => {
    const path = new URL(url.pathname === '/' ? '/home.html' : '/index.html', url);
    const asset = await env.ASSETS.fetch(new Request(path, { headers: request.headers }));
    // A conditional request may answer 304; a page with a non-200 status always carries the body.
    if (status === 200 && asset.status === 304) {
      const headers = new Headers(asset.headers);
      headers.set('cache-control', 'no-cache');
      return new Response(null, { status: 304, headers });
    }
    const full = asset.status === 200 ? asset : await env.ASSETS.fetch(path);
    const headers = new Headers(full.headers);
    headers.set('cache-control', status === 200 ? 'no-cache' : 'no-store');
    if (status !== 200) {
      headers.delete('etag');
      headers.set('x-robots-tag', 'noindex');
    }
    return new Response(full.body, { status, headers });
  };

  if (url.pathname === '/privacy' || url.pathname === '/terms') {
    return env.ASSETS.fetch(new Request(new URL(url.pathname + '.html', url), request));
  }

  if (!PAGES.some((pattern) => pattern.test(url.pathname))) {
    const asset = await env.ASSETS.fetch(request);
    const filmSize = TRAILER_BYTES[url.pathname];
    if (filmSize) return trailerResponse(request, asset, filmSize);
    // Only successful reads of build-fingerprinted assets are immutable.
    // Stable aliases, HTML, missing files and private reads keep their own policies.
    if (
      (asset.ok || asset.status === 304) &&
      /^(?:\/(?:fonts\/)?[\w-]+\.[a-f0-9]{20}\.(?:js|css|woff2)|\/chunks\/[\w-]+-[A-Z0-9]{8}\.js)$/.test(url.pathname)
    ) {
      const cached = new Response(asset.body, asset);
      cached.headers.set('cache-control', 'public, max-age=31536000, immutable');
      return cached;
    }
    if (asset.status !== 404) return asset;
    // Includes the retired /changelog, /releases and /releases.xml.
    return request.method === 'GET' && (request.headers.get('accept') ?? '').includes('text/html')
      ? shell(404)
      : new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  }

  // People also type the plural: send them to the poem, share token intact.
  const plural = /^\/poems(\/[^/]+)$/.exec(url.pathname);
  if (plural) return Response.redirect(`${url.origin}/poem${plural[1]}${url.search}`, 301);

  // A page reached through a share link gets the same access decision as the
  // poem: an inactive link is a not-found page, decided before any HTML leaves.
  const share = url.searchParams.get('share');
  const shared = /^\/(poem|recap)\/([^/]+)$/.exec(url.pathname);
  if (shared) {
    const id = decodePathSegment(shared[2]!);
    if (id === null) return shell(404);
    try {
      const principals: string[] = [];
      if (share === null) {
        // A first visit after sign-in can precede guest linking. Check both
        // verified principals without mutating account data during a page read.
        const session = await readSession(request, env);
        if (session) principals.push(accountPrincipal(session.id));
        const guest = await optionalGuestId(request, env, Date.now());
        if (guest) principals.push(guest);
      }
      const available = await env.ARCHIVE.get(env.ARCHIVE.idFromName('archive')).pageAvailable({
        kind: shared[1] as ShareKind,
        id,
        token: share,
        principals,
      });
      if (!available) return shell(404);
    } catch (error) {
      // Keep the shell so the client can retry the read via JSON. A failed
      // storage lookup says nothing about whether the poem exists.
      ctx.waitUntil(report(env, exceptionCapture(error, { route: url.pathname, method: request.method, status: 503 })));
      return shell(503);
    }
  }
  return shell(200);
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    try {
      if (url.pathname === '/openapi.json') {
        if (request.method !== 'GET' && request.method !== 'HEAD') {
          return secured(new Response('Method not allowed', { status: 405 }));
        }
        const spec = json(buildOpenApiSpec(publicOrigin(request, env)), 200, { 'cache-control': 'no-cache' });
        return secured(request.method === 'HEAD' ? new Response(null, { status: 200, headers: spec.headers }) : spec);
      }
      if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
        const isV1 = url.pathname === '/api/v1' || url.pathname.startsWith('/api/v1/');
        const response = secured(await api(request, env, url, ctx, isV1));
        // Some handlers (notably Better Auth) return a failure response directly.
        if (response.status >= 500) {
          ctx.waitUntil(
            report(env, {
              kind: 'worker_exception',
              type: 'Error',
              route: url.pathname,
              method: request.method,
              status: response.status,
            })
          );
        }
        if (isV1 && response.status !== 101) {
          const versioned = new Response(response.body, response);
          versioned.headers.set('x-linejam-api-version', '1');
          return versioned;
        }
        return response;
      }
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return secured(new Response('Method not allowed', { status: 405 }));
      }
      return secured(await page(request, env, url, ctx));
    } catch (error) {
      // [L1-8.4] Server failures (an unhandled exception here or in a Durable
      // Object, or a 5xx refusal) are forwarded asynchronously; the answer is not delayed.
      const at = { route: url.pathname, method: request.method };
      if (error instanceof Reject) {
        if (error.status >= 500) {
          const capture = exceptionCapture(error, { ...at, status: error.status });
          ctx.waitUntil(report(env, { ...capture, type: `Reject:${error.code}` }));
        }
        return secured(failure(error));
      }
      ctx.waitUntil(report(env, exceptionCapture(error, { ...at, status: 500 })));
      return secured(json({ error: { code: 'internal', message: 'Something went wrong. Try again' } }, 500));
    }
  },
} satisfies ExportedHandler<Env>;
