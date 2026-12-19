// Better Auth runtime, isolated in its own module so pure guest room joins and
// real-time Durable Object paths never pay its module parse cost on cold start.
import { betterAuth } from 'better-auth';
import { magicLink } from 'better-auth/plugins';
import { passkey } from '@better-auth/passkey';
import type { Env } from './env.ts';
import { Reject } from './http.ts';

export const PASSKEY_PLACEHOLDER_DOMAIN = '@passkey.invalid';
const FRESH_PASSKEY_PREFIX = 'new:';

export type MailSender = (to: string, link: string) => Promise<unknown>;

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function defaultMail(env: Env): MailSender {
  return (to, link) => {
    if (!env.EMAIL || !env.EMAIL_FROM) {
      throw new Reject(503, 'email_unavailable', 'Email sign-in is not available right now');
    }
    const safeLink = escapeHtml(link);
    return env.EMAIL.send({
      from: { email: env.EMAIL_FROM, name: 'Linejam' },
      to,
      subject: 'Your Linejam sign-in link',
      text: `Open this link to sign in to Linejam. It works once, for the next ten minutes.\n\n${link}\n\nIf you didn't ask for this link, you can ignore this email.`,
      html: `<p>Open this link to sign in to Linejam. It works once, for the next ten minutes.</p><p><a href="${safeLink}">Sign in to Linejam</a></p><p>If you didn't ask for this link, you can ignore this email.</p>`,
    });
  };
}

/** Build a Better Auth instance over D1 for the given origin. */
export function createAuth(env: Env, origin: string, arrives = origin, mail: MailSender = defaultMail(env)) {
  const trustedOrigins = origin === arrives ? [origin] : [origin, arrives];
  return betterAuth({
    database: env.DB!,
    secret: env.BETTER_AUTH_SECRET,
    baseURL: origin,
    trustedOrigins,
    basePath: '/api/auth',
    session: { expiresIn: 60 * 60 * 24 * 90, updateAge: 60 * 60 * 24 },
    rateLimit: { enabled: true, storage: 'database' },
    advanced: { ipAddress: { ipAddressHeaders: ['cf-connecting-ip'] } },
    telemetry: { enabled: false },
    plugins: [
      magicLink({
        expiresIn: 600,
        storeToken: 'hashed',
        rateLimit: { window: 60, max: 3 },
        sendMagicLink: ({ email, url }) => mail(email, url).then(() => undefined),
      }),
      passkey({
        rpID: new URL(origin).hostname,
        rpName: 'Linejam',
        origin,
        registration: {
          // A guest can create an account with a passkey alone (no email needed).
          // The user row is created only after the authenticator proves possession.
          requireSession: false,
          resolveUser: () => ({
            id: FRESH_PASSKEY_PREFIX + crypto.randomUUID(),
            name: 'Linejam',
          }),
          afterVerification: async ({ ctx, user }) => {
            if (!user.id.startsWith(FRESH_PASSKEY_PREFIX)) return;
            const created = await ctx.context.internalAdapter.createUser(
              {
                name: '',
                email: crypto.randomUUID() + PASSKEY_PLACEHOLDER_DOMAIN,
                emailVerified: false,
              },
              { method: 'passkey' }
            );
            return { userId: created.id };
          },
        },
      }),
    ],
  });
}

export type AuthInstance = ReturnType<typeof createAuth>;
