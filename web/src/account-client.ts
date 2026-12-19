// Browser auth client over Better Auth's same-origin `/api/auth/*` endpoints:
// one-tap email sign-in links and WebAuthn passkeys. Zero third-party scripts.
import { createAuthClient } from 'better-auth/client';
import { magicLinkClient } from 'better-auth/client/plugins';
import { passkeyClient } from '@better-auth/passkey/client';

const client = createAuthClient({
  basePath: '/api/auth',
  plugins: [magicLinkClient(), passkeyClient()],
});

function settle<T>(
  result: { data: T | null; error: { message?: string; status?: number } | null } | undefined,
  fallback: string
): T | null {
  if (!result) throw new Error(fallback);
  if (result.error) {
    throw new Error(result.error.status === 429 ? 'Too many tries. Wait a minute, then try again.' : fallback);
  }
  return result.data;
}

export async function sendMagicLink(email: string): Promise<void> {
  const result = await client.signIn.magicLink({
    email,
    callbackURL: '/account?signed-in=1',
    errorCallbackURL: '/account?auth-error=invalid',
  });
  settle(result, 'Could not send the sign-in link. Check the email address and try again.');
}

export async function signInWithPasskey(): Promise<void> {
  const result = await client.signIn.passkey();
  settle(result, 'That passkey did not sign you in. Try again, or use an email link.');
}

export async function createAccountWithPasskey(): Promise<void> {
  const result = await client.passkey.addPasskey({ name: 'Linejam', createSession: true });
  settle(result, 'This device did not create a passkey. Try again, or use an email link.');
}

export async function addPasskey(): Promise<void> {
  const result = await client.passkey.addPasskey({ name: 'Linejam' });
  settle(result, 'Could not add a passkey. Sign out and back in, then try again.');
}
