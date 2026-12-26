// Optional passwordless player accounts on Better Auth + Cloudflare D1 +
// Cloudflare Email Sending. Kept strictly off live RoomDO turn hot-paths so
// 3-second guest room join and round turns never touch D1 or load Better Auth.
import { MAX_PEN_NAME_CHARS, isEmblem, normalizePenName, type Emblem } from '../shared/rules.ts';
import type { AccountProfile, SignInCapabilities } from '../shared/types.ts';
import type { AuthInstance } from './better-auth.ts';
import type { Env } from './env.ts';
import { Reject } from './http.ts';

const PASSKEY_PLACEHOLDER_DOMAIN = '@passkey.invalid';

/** Whether optional accounts and emailed sign-in links are configured. */
export function signInCapabilities(env: Env): SignInCapabilities {
  const enabled = Boolean(env.DB && typeof env.BETTER_AUTH_SECRET === 'string' && env.BETTER_AUTH_SECRET.length >= 32);
  return {
    enabled,
    email: Boolean(enabled && env.EMAIL && env.EMAIL_FROM),
  };
}

/** The email address the player provided, or null for a passkey-only account. */
export function displayEmail(email: string): string | null {
  return email.endsWith(PASSKEY_PLACEHOLDER_DOMAIN) ? null : email;
}

/** Archive principal identifier for a signed-in account. */
export function accountPrincipal(userId: string): string {
  return `account:${userId}`;
}

/**
 * Fast cookie check so pure guests (who hold no Better Auth session cookie)
 * never trigger a D1 query or load Better Auth on archive or account checks.
 */
export function hasAuthSessionCookie(request: Request): boolean {
  const cookie = request.headers.get('cookie');
  return Boolean(cookie && /(?:^|;\s*)(?:__Secure-)?better-auth\.session_token=/.test(cookie));
}

/** Public origin players use (differs from incoming URL only behind a preview proxy). */
export function publicOrigin(request: Request, env: Env): string {
  return env.ORIGIN ? new URL(env.ORIGIN).origin : new URL(request.url).origin;
}

/** Rewrite incoming request URL to `env.ORIGIN` when proxied so Better Auth URLs/cookies match. */
export function proxyRequest(request: Request, env: Env): Request {
  if (!env.ORIGIN) return request;
  const incoming = new URL(request.url);
  const target = new URL(incoming.pathname + incoming.search, env.ORIGIN);
  if (target.href === incoming.href) return request;
  return new Request(target.href, request);
}

const instances = new WeakMap<D1Database, Map<string, { email: SendEmail | undefined; instance: AuthInstance }>>();

export async function authFor(request: Request, env: Env): Promise<AuthInstance> {
  const caps = signInCapabilities(env);
  if (!caps.enabled || !env.DB) {
    throw new Reject(503, 'accounts_unavailable', 'Accounts are not connected');
  }
  const arrives = new URL(request.url).origin;
  const origin = publicOrigin(request, env);
  const key = `${origin}|${arrives}|${env.EMAIL_FROM ?? ''}|${env.BETTER_AUTH_SECRET ?? ''}`;
  let known = instances.get(env.DB);
  if (!known) instances.set(env.DB, (known = new Map()));
  let cached = known.get(key);
  if (!cached || cached.email !== env.EMAIL) {
    const { createAuth } = await import('./better-auth.ts');
    cached = { email: env.EMAIL, instance: createAuth(env, origin, arrives) };
    known.set(key, cached);
  }
  return cached.instance;
}

export interface SessionUser {
  id: string;
  email: string;
  createdAt: Date;
}

/**
 * Resolve the signed-in Better Auth user if a session cookie is present, else null.
 *
 * Better Auth renews an active session at most daily, and the browser only keeps
 * it if that response carries the new cookie. Only a caller that passes
 * `cookies` renews; every other read leaves the renewal for it.
 */
export async function readSession(request: Request, env: Env, cookies?: Headers): Promise<SessionUser | null> {
  if (!signInCapabilities(env).enabled || !hasAuthSessionCookie(request)) return null;
  const auth = await authFor(request, env);
  const { response: session, headers } = await auth.api.getSession({
    headers: request.headers,
    query: { disableRefresh: !cookies },
    returnHeaders: true,
  });
  for (const cookie of headers.getSetCookie()) cookies?.append('set-cookie', cookie);
  if (!session?.user) return null;
  return {
    id: session.user.id,
    email: session.user.email,
    createdAt: new Date(session.user.createdAt),
  };
}

export async function countPasskeys(db: D1Database, userId: string): Promise<number> {
  const row = await db
    .prepare('SELECT COUNT(*) AS n FROM "passkey" WHERE "userId" = ?')
    .bind(userId)
    .first<{ n: number }>();
  return Number(row?.n ?? 0);
}

export async function readProfile(db: D1Database, userId: string): Promise<AccountProfile | null> {
  const row = await db
    .prepare('SELECT pen_name, emblem FROM player_profile WHERE user_id = ?')
    .bind(userId)
    .first<{ pen_name: string; emblem: string }>();
  if (!row) return null;
  return {
    penName: row.pen_name,
    emblem: isEmblem(row.emblem) ? row.emblem : null,
  };
}

export async function saveProfile(
  db: D1Database,
  userId: string,
  input: { penName: unknown; emblem: unknown }
): Promise<AccountProfile> {
  const penName = typeof input.penName === 'string' ? normalizePenName(input.penName) : '';
  if (!penName) throw new Reject(422, 'pen_name_required', 'Enter a pen name');
  if (penName.length > MAX_PEN_NAME_CHARS) {
    throw new Reject(422, 'pen_name_too_long', `Use ${MAX_PEN_NAME_CHARS} characters or fewer`);
  }
  let emblem: Emblem | null = null;
  if (input.emblem !== undefined && input.emblem !== null && input.emblem !== '') {
    if (!isEmblem(input.emblem)) throw new Reject(422, 'invalid_emblem', 'Choose an emblem');
    emblem = input.emblem;
  }
  await db
    .prepare(
      `INSERT INTO player_profile (user_id, pen_name, emblem, updated_at) VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT (user_id) DO UPDATE SET pen_name = ?2, emblem = ?3, updated_at = ?4`
    )
    .bind(userId, penName, emblem ?? '', Date.now())
    .run();
  return { penName, emblem };
}

export async function clearProfile(db: D1Database, userId: string): Promise<void> {
  await db.prepare('DELETE FROM player_profile WHERE user_id = ?').bind(userId).run();
}

export async function isGuestLinkedTo(db: D1Database, guestId: string, userId: string): Promise<boolean> {
  const row = await db
    .prepare('SELECT user_id FROM player_guest WHERE guest_id = ?')
    .bind(guestId)
    .first<{ user_id: string }>();
  return row?.user_id === userId;
}

export async function recordGuestLink(db: D1Database, guestId: string, userId: string): Promise<void> {
  await db
    .prepare('INSERT OR REPLACE INTO player_guest (guest_id, user_id, linked_at) VALUES (?, ?, ?)')
    .bind(guestId, userId, Date.now())
    .run();
}

export async function removeGuestLink(db: D1Database, guestId: string, userId: string): Promise<void> {
  await db.prepare('DELETE FROM player_guest WHERE guest_id = ? AND user_id = ?').bind(guestId, userId).run();
}
