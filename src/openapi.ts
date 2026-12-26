// Complete OpenAPI 3.1.0 contract for Linejam, generated directly from shared
// rules and release metadata so the contract can never drift from runtime code.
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
} from '../shared/rules.ts';
import { VERSION } from './generated/release.ts';

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });

const jsonContent = (schema: Record<string, unknown>) => ({
  'application/json': { schema },
});

const errorResponse = (description: string) => ({
  description,
  content: jsonContent(ref('ErrorResponse')),
});

const guestAuth = [{ GuestBearerAuth: [] }, { GuestCookieAuth: [] }];
const principalAuth = [{ GuestBearerAuth: [] }, { GuestCookieAuth: [] }, { AccountSessionCookie: [] }];

const roomCodeParam = {
  name: 'code',
  in: 'path',
  required: true,
  description: `4-character room code from alphabet ${CODE_ALPHABET}. Case-insensitive; punctuation is stripped.`,
  schema: { type: 'string', minLength: CODE_LENGTH, maxLength: CODE_LENGTH, example: 'K7QM' },
};

const poemIdParam = {
  name: 'id',
  in: 'path',
  required: true,
  description: 'Poem identifier (for example `p_...`).',
  schema: { type: 'string', minLength: 1 },
};

const gameIdParam = {
  name: 'gameId',
  in: 'path',
  required: true,
  description: 'Completed game identifier (for example `g2_...`).',
  schema: { type: 'string', minLength: 1 },
};

const shareQueryParam = {
  name: 'share',
  in: 'query',
  required: false,
  description: 'Active share token authorizing unauthenticated read access.',
  schema: { type: 'string', minLength: 1 },
};

const emptyObjectBody = {
  required: false,
  description: 'Optional empty JSON object (`{}`). May be omitted entirely without a request body.',
  content: jsonContent({ type: 'object', additionalProperties: false, default: {} }),
};

export function buildOpenApiSpec(serverOrigin?: string): Record<string, unknown> {
  const semver = VERSION.replace(/^v/, '');
  const servers: { url: string; description: string }[] = [];
  if (serverOrigin) {
    servers.push({ url: serverOrigin, description: 'Current server' });
  }
  servers.push({ url: 'https://linejam.mistystep.io', description: 'Production' });

  return {
    openapi: '3.1.0',
    info: {
      title: 'Linejam API',
      version: semver,
      summary: 'Headless-first HTTP JSON & WebSocket contract for Linejam.',
      description: [
        'Complete versioned HTTP API for Linejam (the pass-the-poem party game for 2-8 players).',
        'Every human action available in the web client is exposed over `/api/v1/*` so autonomous agents, CLI/MCP clients, and native iOS SwiftUI clients sit on the exact same server-authoritative contract.',
        'All `/api/*` unversioned routes remain 100% backwards-compatible aliases of `/api/v1/*`.',
        `Rules: ${ROUNDS} rounds with exact word counts [${ROUND_WORDS.join(', ')}]; max ${MAX_LINE_CHARS} chars per line; ${MIN_PLAYERS}-${ROOM_CAPACITY} players per room.`,
        'State machine: lobby -> writing (rounds 0..8) -> reading (one reader opens and finishes each poem in order) -> complete (recap + archive + sharing) -> lobby (rematch) or closed.',
      ].join('\n\n'),
      license: { name: 'MIT' },
    },
    servers,
    tags: [
      { name: 'System', description: 'Service health, rules metadata, and error telemetry.' },
      { name: 'Identity', description: 'Signed guest credentials and optional passwordless player accounts.' },
      { name: 'Preferences', description: 'Persisted player preferences for guests and signed-in accounts.' },
      { name: 'Rooms', description: 'Room lifecycle, membership, real-time state polling and WebSockets.' },
      { name: 'Gameplay', description: 'Writing assignments, line submission, and reading circle turns.' },
      { name: 'Archive', description: 'Completed poems, game recaps, favorites, and two-step share links.' },
    ],
    paths: {
      '/api/v1/health': {
        get: {
          operationId: 'getHealth',
          tags: ['System'],
          summary: 'Health and release identity',
          responses: {
            '200': { description: 'Service healthy', content: jsonContent(ref('HealthResponse')) },
            '503': errorResponse('Guest credentials secret is not configured'),
          },
        },
      },
      '/api/v1/rules': {
        get: {
          operationId: 'getRules',
          tags: ['System'],
          summary: 'Authoritative game rules, round word counts, cast emblems, and limits',
          responses: {
            '200': { description: 'Deterministic rules catalog', content: jsonContent(ref('GameRulesView')) },
          },
        },
      },
      '/api/v1/guest': {
        get: {
          operationId: 'getGuestStatus',
          tags: ['Identity'],
          summary: 'Inspect current guest credential status',
          security: [{}, ...guestAuth],
          responses: {
            '200': {
              description: 'Credential status (`none`, `ready`, or `invalid`)',
              content: jsonContent(ref('GuestStatusResponse')),
            },
            '503': errorResponse('Guest credentials secret is not configured'),
          },
        },
        post: {
          operationId: 'mintOrRenewGuest',
          tags: ['Identity'],
          summary: 'Mint a new signed guest credential or renew an existing valid one',
          description:
            'Pass `{ "fresh": true }` to force a brand-new guest identity even if a token is attached. Returns both a JSON bearer token and an HttpOnly cookie.',
          security: [{}, ...guestAuth],
          requestBody: {
            required: false,
            content: jsonContent({
              type: 'object',
              additionalProperties: false,
              properties: {
                fresh: { type: 'boolean', description: 'When true, mint a new guest identity.' },
              },
            }),
          },
          responses: {
            '200': {
              description: 'Existing guest credential verified/renewed',
              content: jsonContent(ref('GuestMintResponse')),
            },
            '201': { description: 'New guest credential minted', content: jsonContent(ref('GuestMintResponse')) },
            '400': errorResponse('Malformed JSON or non-boolean fresh flag'),
            '401': errorResponse('Presented guest credential is invalid or expired'),
            '415': errorResponse('Content-Type must be application/json'),
            '503': errorResponse('Guest credentials secret is not configured'),
          },
        },
      },
      '/api/v1/preferences': {
        get: {
          operationId: 'getPreferences',
          tags: ['Preferences'],
          summary: 'Get saved player preferences (penName, emblem, theme, muted, largeType)',
          security: principalAuth,
          responses: {
            '200': { description: 'Current player preferences', content: jsonContent(ref('PlayerPreferences')) },
            '401': errorResponse('Missing or invalid guest/account credential'),
          },
        },
        put: {
          operationId: 'putPreferences',
          tags: ['Preferences'],
          summary: 'Update saved player preferences',
          description:
            'Updates only the provided preference fields for the caller (guest or signed-in account), preserving omitted fields. For signed-in accounts, penName and emblem stay bidirectionally synced with /api/v1/account/profile without reverting when updating unrelated fields like muted or theme.',
          security: principalAuth,
          requestBody: { required: true, content: jsonContent(ref('PlayerPreferencesPatch')) },
          responses: {
            '200': { description: 'Updated player preferences', content: jsonContent(ref('PlayerPreferences')) },
            '400': errorResponse('Malformed JSON, unknown preference key, or invalid field type'),
            '401': errorResponse('Missing or invalid guest/account credential'),
            '415': errorResponse('Content-Type must be application/json'),
            '422': errorResponse('Invalid penName, emblem, theme, muted, or largeType'),
          },
        },
        patch: {
          operationId: 'patchPreferences',
          tags: ['Preferences'],
          summary: 'Partially update saved player preferences',
          security: principalAuth,
          requestBody: { required: true, content: jsonContent(ref('PlayerPreferencesPatch')) },
          responses: {
            '200': { description: 'Updated player preferences', content: jsonContent(ref('PlayerPreferences')) },
            '400': errorResponse('Malformed JSON, unknown preference key, or invalid field type'),
            '401': errorResponse('Missing or invalid guest/account credential'),
            '415': errorResponse('Content-Type must be application/json'),
            '422': errorResponse('Invalid penName, emblem, theme, muted, or largeType'),
          },
        },
      },
      '/api/v1/account': {
        get: {
          operationId: 'getAccount',
          tags: ['Identity'],
          summary: 'Read optional account status, profile, capabilities, and archive tally',
          security: [{}, ...principalAuth],
          parameters: [
            {
              name: 'detail',
              in: 'query',
              required: false,
              description: 'Set to `1` to include live archive stats (`games`, `poems`, `hearted`).',
              schema: { type: 'string', enum: ['1'] },
            },
          ],
          responses: {
            '200': { description: 'Account and guest status', content: jsonContent(ref('AccountView')) },
          },
        },
      },
      '/api/v1/account/profile': {
        put: {
          operationId: 'updateAccountProfile',
          tags: ['Identity'],
          summary: 'Save pen name and emblem for the signed-in account',
          security: [{ AccountSessionCookie: [] }],
          requestBody: {
            required: true,
            content: jsonContent({
              type: 'object',
              required: ['penName'],
              properties: {
                penName: { type: 'string', minLength: 1, maxLength: MAX_PEN_NAME_CHARS },
                emblem: { oneOf: [{ type: 'string', enum: [...EMBLEMS] }, { type: 'null' }] },
              },
            }),
          },
          responses: {
            '200': {
              description: 'Updated profile',
              content: jsonContent({
                type: 'object',
                required: ['profile'],
                properties: { profile: ref('AccountProfile') },
              }),
            },
            '401': errorResponse('Sign in first'),
            '422': errorResponse('Invalid pen name or emblem'),
            '503': errorResponse('Accounts are not connected'),
          },
        },
      },
      '/api/v1/account/sign-out': {
        post: {
          operationId: 'signOutAccount',
          tags: ['Identity'],
          summary: 'Sign out of optional account and unlink current guest session',
          security: [{ AccountSessionCookie: [] }],
          requestBody: emptyObjectBody,
          responses: {
            '200': {
              description: 'Signed out',
              content: jsonContent({ type: 'object', required: ['ok'], properties: { ok: { const: true } } }),
            },
            '503': errorResponse('Accounts are not connected'),
          },
        },
      },
      '/api/auth/sign-in/magic-link': {
        post: {
          operationId: 'requestMagicLink',
          tags: ['Identity'],
          summary: 'Send a passwordless email sign-in link (Better Auth)',
          description: 'Optional player accounts. Also reachable via `/api/v1/auth/sign-in/magic-link`.',
          requestBody: {
            required: true,
            content: jsonContent({
              type: 'object',
              required: ['email'],
              properties: {
                email: { type: 'string', format: 'email' },
                callbackURL: { type: 'string' },
                errorCallbackURL: { type: 'string' },
              },
            }),
          },
          responses: {
            '200': { description: 'Sign-in link dispatched' },
            '429': errorResponse('Rate limited'),
            '503': errorResponse('Accounts are not connected'),
          },
        },
      },
      '/api/auth/magic-link/verify': {
        get: {
          operationId: 'verifyMagicLink',
          tags: ['Identity'],
          summary: 'Verify an emailed magic link token and establish a session cookie (Better Auth)',
          description: 'Optional player accounts. Also reachable via `/api/v1/auth/magic-link/verify`.',
          parameters: [
            {
              name: 'token',
              in: 'query',
              required: true,
              description: 'One-time magic link token from the sign-in email.',
              schema: { type: 'string', minLength: 1 },
            },
            {
              name: 'callbackURL',
              in: 'query',
              required: false,
              description: 'Redirect destination after sign-in.',
              schema: { type: 'string' },
            },
            {
              name: 'errorCallbackURL',
              in: 'query',
              required: false,
              description: 'Redirect destination if the token is invalid or expired.',
              schema: { type: 'string' },
            },
          ],
          responses: {
            '302': {
              description:
                'Redirects to callbackURL (or errorCallbackURL) and sets Better Auth session cookie on success',
            },
            '503': errorResponse('Accounts are not connected'),
          },
        },
      },
      '/api/auth/get-session': {
        get: {
          operationId: 'getAuthSession',
          tags: ['Identity'],
          summary: 'Read the raw Better Auth session and user',
          description: 'Optional player accounts. Also reachable via `/api/v1/auth/get-session`.',
          security: [{}, { AccountSessionCookie: [] }],
          responses: {
            '200': {
              description: 'Active session and user, or null when signed out',
              content: jsonContent({
                oneOf: [
                  {
                    type: 'object',
                    required: ['session', 'user'],
                    properties: {
                      session: ref('AuthSession'),
                      user: ref('AuthUser'),
                    },
                  },
                  { type: 'null' },
                ],
              }),
            },
            '503': errorResponse('Accounts are not connected'),
          },
        },
      },
      '/api/auth/passkey/generate-register-options': {
        get: {
          operationId: 'generatePasskeyRegistrationOptions',
          tags: ['Identity'],
          summary: 'Generate WebAuthn registration options for creating a passkey account or adding a passkey',
          description:
            'Step 1 of passkey registration (Better Auth). Works without a session to create a new passkey-only account (no email required) or with an active AccountSessionCookie to add another passkey to an existing account. Sets a signed WebAuthn challenge cookie required by POST /api/auth/passkey/verify-registration. Also reachable via `/api/v1/auth/passkey/generate-register-options`.',
          security: [{}, { AccountSessionCookie: [] }],
          parameters: [
            {
              name: 'authenticatorAttachment',
              in: 'query',
              required: false,
              description:
                'Preferred authenticator attachment (`platform` for device biometrics/PIN or `cross-platform` for roaming keys).',
              schema: { type: 'string', enum: ['platform', 'cross-platform'] },
            },
            {
              name: 'name',
              in: 'query',
              required: false,
              description: 'Optional display label for the passkey (for example `Linejam`).',
              schema: { type: 'string' },
            },
            {
              name: 'context',
              in: 'query',
              required: false,
              description: 'Optional context string for passkey-first registration flows.',
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': {
              description: 'WebAuthn PublicKeyCredentialCreationOptions JSON plus signed challenge Set-Cookie header',
              content: jsonContent(ref('PasskeyRegistrationOptions')),
            },
            '503': errorResponse('Accounts are not connected'),
          },
        },
      },
      '/api/auth/passkey/verify-registration': {
        post: {
          operationId: 'verifyPasskeyRegistration',
          tags: ['Identity'],
          summary: 'Verify a WebAuthn passkey registration attestation',
          description:
            'Step 2 of passkey registration (Better Auth). Requires the signed WebAuthn challenge cookie issued by GET /api/auth/passkey/generate-register-options. When unauthenticated with `createSession: true`, creates a new passkey-only account and sets the Better Auth session cookie. When authenticated, attaches the passkey to the signed-in account. Also reachable via `/api/v1/auth/passkey/verify-registration`.',
          security: [{}, { AccountSessionCookie: [] }],
          requestBody: {
            required: true,
            content: jsonContent(ref('VerifyPasskeyRegistrationRequest')),
          },
          responses: {
            '200': {
              description: 'Registered passkey record (and session/user when createSession is true)',
              content: jsonContent(ref('PasskeyRegistrationResponse')),
            },
            '400': errorResponse('Challenge missing/expired or attestation verification failed'),
            '503': errorResponse('Accounts are not connected'),
          },
        },
      },
      '/api/auth/passkey/generate-authenticate-options': {
        get: {
          operationId: 'generatePasskeyAuthenticationOptions',
          tags: ['Identity'],
          summary: 'Generate WebAuthn authentication options for passkey sign-in',
          description:
            'Step 1 of passkey sign-in (Better Auth). Sets a signed WebAuthn challenge cookie required by POST /api/auth/passkey/verify-authentication. Also reachable via `/api/v1/auth/passkey/generate-authenticate-options`.',
          security: [{}, { AccountSessionCookie: [] }],
          responses: {
            '200': {
              description: 'WebAuthn PublicKeyCredentialRequestOptions JSON plus signed challenge Set-Cookie header',
              content: jsonContent(ref('PasskeyAuthenticationOptions')),
            },
            '503': errorResponse('Accounts are not connected'),
          },
        },
      },
      '/api/auth/passkey/verify-authentication': {
        post: {
          operationId: 'verifyPasskeyAuthentication',
          tags: ['Identity'],
          summary: 'Verify a WebAuthn passkey assertion and sign in',
          description:
            'Step 2 of passkey sign-in (Better Auth). Verifies the signed WebAuthn assertion against the challenge cookie and issues a Better Auth session cookie. Also reachable via `/api/v1/auth/passkey/verify-authentication`.',
          requestBody: {
            required: true,
            content: jsonContent(ref('VerifyPasskeyAuthenticationRequest')),
          },
          responses: {
            '200': {
              description: 'Authenticated session and user plus session Set-Cookie header',
              content: jsonContent({
                type: 'object',
                required: ['session', 'user'],
                properties: {
                  session: ref('AuthSession'),
                  user: ref('AuthUser'),
                },
              }),
            },
            '400': errorResponse('Challenge missing/expired or passkey verification failed'),
            '401': errorResponse('Passkey not found or assertion rejected'),
            '503': errorResponse('Accounts are not connected'),
          },
        },
      },
      '/api/auth/passkey/list-user-passkeys': {
        get: {
          operationId: 'listUserPasskeys',
          tags: ['Identity'],
          summary: 'List registered passkeys for the signed-in account',
          description:
            'Optional player accounts (Better Auth). Also reachable via `/api/v1/auth/passkey/list-user-passkeys`.',
          security: [{ AccountSessionCookie: [] }],
          responses: {
            '200': {
              description: 'Registered passkeys',
              content: jsonContent({ type: 'array', items: ref('Passkey') }),
            },
            '401': errorResponse('Sign in first'),
            '503': errorResponse('Accounts are not connected'),
          },
        },
      },
      '/api/auth/passkey/update-passkey': {
        post: {
          operationId: 'updatePasskey',
          tags: ['Identity'],
          summary: 'Rename a registered passkey for the signed-in account',
          description:
            'Optional player accounts (Better Auth). Also reachable via `/api/v1/auth/passkey/update-passkey`.',
          security: [{ AccountSessionCookie: [] }],
          requestBody: {
            required: true,
            content: jsonContent(ref('UpdatePasskeyRequest')),
          },
          responses: {
            '200': {
              description: 'Updated passkey',
              content: jsonContent({
                type: 'object',
                required: ['passkey'],
                properties: { passkey: ref('Passkey') },
              }),
            },
            '401': errorResponse('Sign in first'),
            '404': errorResponse('Passkey not found'),
            '503': errorResponse('Accounts are not connected'),
          },
        },
      },
      '/api/auth/passkey/delete-passkey': {
        post: {
          operationId: 'deletePasskey',
          tags: ['Identity'],
          summary: 'Delete a registered passkey for the signed-in account',
          description:
            'Optional player accounts (Better Auth). Also reachable via `/api/v1/auth/passkey/delete-passkey`.',
          security: [{ AccountSessionCookie: [] }],
          requestBody: {
            required: true,
            content: jsonContent(ref('DeletePasskeyRequest')),
          },
          responses: {
            '200': {
              description: 'Deletion status',
              content: jsonContent({
                type: 'object',
                required: ['status'],
                properties: { status: { type: 'boolean' } },
              }),
            },
            '401': errorResponse('Sign in first'),
            '404': errorResponse('Passkey not found'),
            '503': errorResponse('Accounts are not connected'),
          },
        },
      },
      '/api/v1/rooms': {
        post: {
          operationId: 'createRoom',
          tags: ['Rooms'],
          summary: 'Create a new room as host',
          security: guestAuth,
          requestBody: { required: true, content: jsonContent(ref('RoomEntryRequest')) },
          responses: {
            '201': { description: 'Room created in lobby phase', content: jsonContent(ref('RoomView')) },
            '400': errorResponse('Malformed JSON'),
            '401': errorResponse('Missing or invalid guest token'),
            '415': errorResponse('Content-Type must be application/json'),
            '422': errorResponse('Invalid penName or emblem'),
            '503': errorResponse('Unable to allocate room code'),
          },
        },
      },
      '/api/v1/rooms/{code}': {
        get: {
          operationId: 'getRoomState',
          tags: ['Rooms'],
          summary: 'Get caller-scoped room state (or 204 if version is unchanged)',
          security: guestAuth,
          parameters: [
            roomCodeParam,
            {
              name: 'v',
              in: 'query',
              required: false,
              description: 'Last seen room version integer. When equal to current version, returns `204 No Content`.',
              schema: { type: 'integer', minimum: -1 },
            },
          ],
          responses: {
            '200': { description: 'Current room state tailored to caller', content: jsonContent(ref('RoomView')) },
            '204': { description: 'Room version unchanged since `v`' },
            '400': errorResponse('Invalid `v` query parameter'),
            '401': errorResponse('Missing or invalid guest token'),
            '403': errorResponse('Caller is not a member of this room (`not_a_member`)'),
            '404': errorResponse('Room code not found (`room_not_found`)'),
          },
        },
      },
      '/api/v1/rooms/{code}/ws': {
        get: {
          operationId: 'connectRoomWebSocket',
          tags: ['Rooms'],
          summary: 'Upgrade to a live room WebSocket stream',
          description:
            'Requires `Upgrade: websocket`. Server pushes `{ "type": "state", "state": RoomView }` frames and auto-replies `pong` to `ping`. All mutations remain HTTP POST calls.',
          security: guestAuth,
          parameters: [roomCodeParam],
          responses: {
            '101': { description: 'Switching Protocols (WebSocket established)' },
            '401': errorResponse('Missing or invalid guest token'),
            '403': errorResponse('Caller is not a member of this room'),
            '404': errorResponse('Room code not found'),
            '426': errorResponse('Upgrade: websocket header required'),
          },
        },
      },
      '/api/v1/rooms/{code}/join': {
        post: {
          operationId: 'joinRoom',
          tags: ['Rooms'],
          summary: 'Join an open room (or rejoin with existing seat)',
          security: guestAuth,
          parameters: [roomCodeParam],
          requestBody: { required: true, content: jsonContent(ref('RoomEntryRequest')) },
          responses: {
            '200': { description: 'Joined room', content: jsonContent(ref('RoomView')) },
            '401': errorResponse('Missing or invalid guest token'),
            '404': errorResponse('Room code not found'),
            '409': errorResponse('Room is full (`room_full`)'),
            '410': errorResponse('Room is closed (`room_closed`)'),
            '422': errorResponse('Invalid penName or emblem'),
          },
        },
      },
      '/api/v1/rooms/{code}/start': {
        post: {
          operationId: 'startGame',
          tags: ['Gameplay'],
          summary: 'Start a 9-round game (host only, requires at least 2 present players)',
          security: guestAuth,
          parameters: [roomCodeParam],
          requestBody: emptyObjectBody,
          responses: {
            '200': { description: 'Game started in writing phase (round 0)', content: jsonContent(ref('RoomView')) },
            '401': errorResponse('Missing or invalid guest token'),
            '403': errorResponse('Not a member or not host (`not_host`)'),
            '404': errorResponse('Room not found'),
            '409': errorResponse(
              'Need at least 2 present players (`need_players`) or game already active (`game_active`)'
            ),
            '410': errorResponse('Room is closed'),
          },
        },
      },
      '/api/v1/rooms/{code}/assignment': {
        get: {
          operationId: 'getCurrentAssignment',
          tags: ['Gameplay'],
          summary: 'Get the caller’s current round writing prompt (only immediately preceding line)',
          security: guestAuth,
          parameters: [roomCodeParam],
          responses: {
            '200': { description: 'Current writing assignment', content: jsonContent(ref('AssignmentResponse')) },
            '401': errorResponse('Missing or invalid guest token'),
            '403': errorResponse('Not a member'),
            '404': errorResponse('Room not found'),
          },
        },
      },
      '/api/v1/rooms/{code}/lines': {
        post: {
          operationId: 'submitLine',
          tags: ['Gameplay'],
          summary: 'Submit a line for the current writing assignment (idempotent)',
          description:
            'Accepts the line when word count matches `ROUND_WORDS[lineIndex]` exactly. When all writers submit for the round, the round advances automatically (or transitions to `reading` after round 8). Retries return the stored line with `created: false`.',
          security: guestAuth,
          parameters: [roomCodeParam],
          requestBody: { required: true, content: jsonContent(ref('SubmitLineRequest')) },
          responses: {
            '200': { description: 'Line accepted (or already stored)', content: jsonContent(ref('SubmitResult')) },
            '400': errorResponse('Missing or mistyped poemId, lineIndex, or text'),
            '401': errorResponse('Missing or invalid guest token'),
            '403': errorResponse('Not a writer (`not_a_writer`) or wrong assignment (`not_your_assignment`)'),
            '404': errorResponse('Room not found'),
            '409': errorResponse(
              'Not writing (`not_writing`), game ended (`game_ended`), or future round (`future_round`)'
            ),
            '410': errorResponse('Room is closed'),
            '422': errorResponse('Wrong word count (`wrong_word_count`) or exceeds max length (`line_too_long`)'),
          },
        },
      },
      '/api/v1/rooms/{code}/reveal': {
        post: {
          operationId: 'revealPoem',
          tags: ['Gameplay'],
          summary: 'Open the next poem privately to read aloud (or take over from an away reader)',
          security: guestAuth,
          parameters: [roomCodeParam],
          requestBody: { required: true, content: jsonContent(ref('ReadingTurnRequest')) },
          responses: {
            '200': { description: 'Poem opened to the active reader only', content: jsonContent(ref('RoomView')) },
            '400': errorResponse('Missing or invalid poemId'),
            '401': errorResponse('Missing or invalid guest token'),
            '403': errorResponse('Not a writer or assigned reader is present (`reader_present`)'),
            '404': errorResponse('Room or poem not found'),
            '409': errorResponse('Not in reading phase (`not_reading`) or another poem is up first (`not_next`)'),
            '410': errorResponse('Room is closed'),
          },
        },
      },
      '/api/v1/rooms/{code}/finish-reading': {
        post: {
          operationId: 'finishReading',
          tags: ['Gameplay'],
          summary: 'Finish reading the active poem and pass the reading turn (archives game on final poem)',
          security: guestAuth,
          parameters: [roomCodeParam],
          requestBody: { required: true, content: jsonContent(ref('ReadingTurnRequest')) },
          responses: {
            '200': {
              description: 'Reading turn finished; transitions to `complete` after the final poem',
              content: jsonContent(ref('RoomView')),
            },
            '400': errorResponse('Missing or invalid poemId'),
            '401': errorResponse('Missing or invalid guest token'),
            '403': errorResponse('Only the active reader can finish (`not_reader`)'),
            '404': errorResponse('Room or poem not found'),
            '409': errorResponse('Not in reading phase (`not_reading`) or poem not opened yet (`not_open`)'),
            '410': errorResponse('Room is closed'),
          },
        },
      },
      '/api/v1/rooms/{code}/end': {
        post: {
          operationId: 'endGame',
          tags: ['Rooms'],
          summary: 'End an in-progress writing game and discard unfinished lines (host only)',
          security: guestAuth,
          parameters: [roomCodeParam],
          requestBody: emptyObjectBody,
          responses: {
            '200': { description: 'Game ended; room returned to lobby', content: jsonContent(ref('RoomView')) },
            '401': errorResponse('Missing or invalid guest token'),
            '403': errorResponse('Host only (`not_host`)'),
            '404': errorResponse('Room not found'),
            '409': errorResponse('No writing game active (`not_writing`)'),
            '410': errorResponse('Room is closed'),
          },
        },
      },
      '/api/v1/rooms/{code}/lobby': {
        post: {
          operationId: 'returnToLobby',
          tags: ['Rooms'],
          summary: 'Return a completed room to the lobby for a rematch (host only; poems remain archived)',
          security: guestAuth,
          parameters: [roomCodeParam],
          requestBody: emptyObjectBody,
          responses: {
            '200': { description: 'Room returned to lobby', content: jsonContent(ref('RoomView')) },
            '401': errorResponse('Missing or invalid guest token'),
            '403': errorResponse('Host only (`not_host`)'),
            '404': errorResponse('Room not found'),
            '409': errorResponse('Reading circle is not finished (`not_complete`)'),
            '410': errorResponse('Room is closed'),
          },
        },
      },
      '/api/v1/rooms/{code}/close': {
        post: {
          operationId: 'closeRoom',
          tags: ['Rooms'],
          summary: 'Permanently close a room so its join code stops working (host only)',
          security: guestAuth,
          parameters: [roomCodeParam],
          requestBody: emptyObjectBody,
          responses: {
            '200': {
              description: 'Room closed',
              content: jsonContent({ type: 'object', required: ['closed'], properties: { closed: { const: true } } }),
            },
            '401': errorResponse('Missing or invalid guest token'),
            '403': errorResponse('Host only (`not_host`)'),
            '404': errorResponse('Room not found'),
            '409': errorResponse('End the active game before closing (`game_active`)'),
            '410': errorResponse('Room is already closed'),
          },
        },
      },
      '/api/v1/rooms/{code}/leave': {
        post: {
          operationId: 'leaveRoom',
          tags: ['Rooms'],
          summary: 'Leave a room',
          security: guestAuth,
          parameters: [roomCodeParam],
          requestBody: emptyObjectBody,
          responses: {
            '200': {
              description: 'Left room',
              content: jsonContent({ type: 'object', required: ['left'], properties: { left: { const: true } } }),
            },
            '401': errorResponse('Missing or invalid guest token'),
            '404': errorResponse('Room not found'),
          },
        },
      },
      '/api/v1/poems': {
        get: {
          operationId: 'listPoems',
          tags: ['Archive'],
          summary: 'List caller’s archived poems from finished games (favorites first, then newest)',
          security: principalAuth,
          responses: {
            '200': {
              description: 'Caller’s archived poems',
              content: jsonContent({ type: 'array', items: ref('ArchiveEntry') }),
            },
            '401': errorResponse('Missing or invalid credential'),
          },
        },
      },
      '/api/v1/poems/{id}': {
        get: {
          operationId: 'getPoem',
          tags: ['Archive'],
          summary: 'Read a completed poem (participant or holder of an active share token)',
          security: [{}, ...principalAuth],
          parameters: [poemIdParam, shareQueryParam],
          responses: {
            '200': { description: 'Completed poem with lines and share state', content: jsonContent(ref('PoemView')) },
            '404': errorResponse('Poem not found or not authorized (`poem_not_found`)'),
          },
        },
      },
      '/api/v1/poems/{id}/favorite': {
        post: {
          operationId: 'setPoemFavorite',
          tags: ['Archive'],
          summary: 'Heart, unheart, or toggle favorite on a poem (private; never publishes)',
          security: principalAuth,
          parameters: [poemIdParam],
          requestBody: { required: false, content: jsonContent(ref('FavoriteRequest')) },
          responses: {
            '200': {
              description: 'Updated favorite state and heart count',
              content: jsonContent(ref('FavoriteResult')),
            },
            '400': errorResponse('Invalid `on` or `share` field type'),
            '401': errorResponse('Missing or invalid credential'),
            '404': errorResponse('Poem not found or not readable (`poem_not_found`)'),
          },
        },
      },
      '/api/v1/poems/{id}/share': {
        post: {
          operationId: 'beginPoemShare',
          tags: ['Archive'],
          summary: 'Step 1 of sharing a poem: create a pending share link (not public until confirmed)',
          security: principalAuth,
          parameters: [poemIdParam],
          requestBody: emptyObjectBody,
          responses: {
            '201': { description: 'Pending (or already active) share link', content: jsonContent(ref('ShareAttempt')) },
            '401': errorResponse('Missing or invalid credential'),
            '404': errorResponse('Poem not found or not a participant'),
            '409': errorResponse('Reading circle not finished (`not_revealed`)'),
          },
        },
        delete: {
          operationId: 'revokePoemShare',
          tags: ['Archive'],
          summary: 'Revoke an active or pending poem share link',
          security: principalAuth,
          parameters: [poemIdParam],
          responses: {
            '200': { description: 'Share revoked', content: jsonContent(ref('ShareRevokeResponse')) },
            '401': errorResponse('Missing or invalid credential'),
            '404': errorResponse('Poem not found or not a participant'),
          },
        },
      },
      '/api/v1/poems/{id}/share/confirm': {
        post: {
          operationId: 'confirmPoemShare',
          tags: ['Archive'],
          summary: 'Step 2 of sharing a poem: activate the pending share link',
          security: principalAuth,
          parameters: [poemIdParam],
          requestBody: { required: true, content: jsonContent(ref('ShareTokenRequest')) },
          responses: {
            '200': { description: 'Share link is now active', content: jsonContent(ref('ShareAttempt')) },
            '400': errorResponse('Missing or invalid token'),
            '401': errorResponse('Missing or invalid credential'),
            '404': errorResponse('Poem or share token not found (`share_not_found`)'),
            '409': errorResponse('Share expired/cancelled (`share_inactive`) or superseded (`share_stale`)'),
          },
        },
      },
      '/api/v1/poems/{id}/share/cancel': {
        post: {
          operationId: 'cancelPoemShare',
          tags: ['Archive'],
          summary: 'Cancel a pending poem share link so it remains inactive',
          security: principalAuth,
          parameters: [poemIdParam],
          requestBody: { required: true, content: jsonContent(ref('ShareTokenRequest')) },
          responses: {
            '200': { description: 'Cancellation result', content: jsonContent(ref('ShareCancelResponse')) },
            '400': errorResponse('Missing or invalid token'),
            '401': errorResponse('Missing or invalid credential'),
          },
        },
      },
      '/api/v1/favorites': {
        get: {
          operationId: 'listFavorites',
          tags: ['Archive'],
          summary: 'List every poem the caller has favorited, newest first',
          security: principalAuth,
          responses: {
            '200': {
              description: 'Caller’s favorited poems',
              content: jsonContent({ type: 'array', items: ref('FavoriteEntry') }),
            },
            '401': errorResponse('Missing or invalid credential'),
          },
        },
      },
      '/api/v1/recaps': {
        get: {
          operationId: 'listRecaps',
          tags: ['Archive'],
          summary: 'List caller’s completed game recaps, newest first',
          security: principalAuth,
          responses: {
            '200': {
              description: 'Caller’s completed game recaps',
              content: jsonContent({ type: 'array', items: ref('RecapSummary') }),
            },
            '401': errorResponse('Missing or invalid credential'),
          },
        },
      },
      '/api/v1/recaps/{gameId}': {
        get: {
          operationId: 'getRecap',
          tags: ['Archive'],
          summary: 'Read a completed game recap with all poems (participant or active share token)',
          security: [{}, ...principalAuth],
          parameters: [gameIdParam, shareQueryParam],
          responses: {
            '200': { description: 'Completed game recap', content: jsonContent(ref('RecapView')) },
            '404': errorResponse('Recap not found or not authorized (`recap_not_found`)'),
          },
        },
      },
      '/api/v1/recaps/{gameId}/share': {
        post: {
          operationId: 'beginRecapShare',
          tags: ['Archive'],
          summary: 'Step 1 of sharing a game recap: create a pending share link',
          security: principalAuth,
          parameters: [gameIdParam],
          requestBody: emptyObjectBody,
          responses: {
            '201': { description: 'Pending (or already active) share link', content: jsonContent(ref('ShareAttempt')) },
            '401': errorResponse('Missing or invalid credential'),
            '404': errorResponse('Recap not found or not a participant'),
            '409': errorResponse('Reading circle not finished (`not_revealed`)'),
          },
        },
        delete: {
          operationId: 'revokeRecapShare',
          tags: ['Archive'],
          summary: 'Revoke an active or pending recap share link',
          security: principalAuth,
          parameters: [gameIdParam],
          responses: {
            '200': { description: 'Share revoked', content: jsonContent(ref('ShareRevokeResponse')) },
            '401': errorResponse('Missing or invalid credential'),
            '404': errorResponse('Recap not found or not a participant'),
          },
        },
      },
      '/api/v1/recaps/{gameId}/share/confirm': {
        post: {
          operationId: 'confirmRecapShare',
          tags: ['Archive'],
          summary: 'Step 2 of sharing a game recap: activate the pending share link',
          security: principalAuth,
          parameters: [gameIdParam],
          requestBody: { required: true, content: jsonContent(ref('ShareTokenRequest')) },
          responses: {
            '200': { description: 'Share link is now active', content: jsonContent(ref('ShareAttempt')) },
            '400': errorResponse('Missing or invalid token'),
            '401': errorResponse('Missing or invalid credential'),
            '404': errorResponse('Recap or share token not found'),
            '409': errorResponse('Share expired/cancelled or superseded'),
          },
        },
      },
      '/api/v1/recaps/{gameId}/share/cancel': {
        post: {
          operationId: 'cancelRecapShare',
          tags: ['Archive'],
          summary: 'Cancel a pending recap share link',
          security: principalAuth,
          parameters: [gameIdParam],
          requestBody: { required: true, content: jsonContent(ref('ShareTokenRequest')) },
          responses: {
            '200': { description: 'Cancellation result', content: jsonContent(ref('ShareCancelResponse')) },
            '400': errorResponse('Missing or invalid token'),
            '401': errorResponse('Missing or invalid credential'),
          },
        },
      },
      '/api/v1/telemetry/error': {
        post: {
          operationId: 'reportClientError',
          tags: ['System'],
          summary: 'Submit a scrubbed client diagnostic error beacon',
          requestBody: { required: true, content: jsonContent(ref('TelemetryErrorBeacon')) },
          responses: {
            '204': { description: 'Beacon accepted' },
            '400': errorResponse('Malformed JSON or unknown beacon kind'),
            '413': errorResponse('Beacon exceeds 8 KiB'),
            '415': errorResponse('Content-Type must be application/json'),
            '429': errorResponse('Rate limited'),
          },
        },
      },
    },
    components: {
      securitySchemes: {
        GuestBearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'HMAC-SHA256 signed guest token',
          description:
            'Token returned in `POST /api/v1/guest` (`token`). Preferred for agents, CLI, MCP, and native iOS clients.',
        },
        GuestCookieAuth: {
          type: 'apiKey',
          in: 'cookie',
          name: 'linejam_guest_token',
          description: 'HttpOnly signed guest cookie set by `POST /api/v1/guest`.',
        },
        AccountSessionCookie: {
          type: 'apiKey',
          in: 'cookie',
          name: 'better-auth.session_token',
          description: 'Optional Better Auth session cookie for cross-device account archive & profile sync.',
        },
      },
      schemas: {
        ErrorResponse: {
          type: 'object',
          required: ['error'],
          properties: {
            error: {
              type: 'object',
              required: ['code', 'message'],
              properties: {
                code: { type: 'string', example: 'wrong_word_count' },
                message: { type: 'string', example: 'Use 3 words' },
              },
            },
          },
        },
        HealthResponse: {
          type: 'object',
          required: ['status', 'environment', 'release', 'version', 'sentryConfigured'],
          properties: {
            status: { const: 'ok' },
            environment: { type: 'string', example: 'production' },
            release: { type: 'string' },
            version: { type: 'string', example: VERSION },
            sentryConfigured: { type: 'boolean' },
          },
        },
        EmblemInfo: {
          type: 'object',
          required: ['id', 'name'],
          properties: {
            id: { type: 'string', enum: [...EMBLEMS] },
            name: { type: 'string', example: 'Gilly' },
          },
        },
        GameRulesView: {
          type: 'object',
          required: [
            'apiVersion',
            'rounds',
            'roundWords',
            'maxLineChars',
            'minPlayers',
            'roomCapacity',
            'maxPenNameChars',
            'codeLength',
            'codeAlphabet',
            'emblems',
            'themes',
          ],
          properties: {
            apiVersion: { type: 'integer', const: 1 },
            rounds: { type: 'integer', const: ROUNDS },
            roundWords: {
              type: 'array',
              items: { type: 'integer' },
              example: [...ROUND_WORDS],
            },
            maxLineChars: { type: 'integer', const: MAX_LINE_CHARS },
            minPlayers: { type: 'integer', const: MIN_PLAYERS },
            roomCapacity: { type: 'integer', const: ROOM_CAPACITY },
            maxPenNameChars: { type: 'integer', const: MAX_PEN_NAME_CHARS },
            codeLength: { type: 'integer', const: CODE_LENGTH },
            codeAlphabet: { type: 'string', const: CODE_ALPHABET },
            emblems: { type: 'array', items: ref('EmblemInfo'), example: emblemCatalog() },
            themes: { type: 'array', items: { type: 'string', enum: [...THEMES] }, example: [...THEMES] },
          },
        },
        GuestMintResponse: {
          type: 'object',
          required: ['guestId', 'token'],
          properties: {
            guestId: { type: 'string', format: 'uuid' },
            token: { type: 'string', description: 'Signed bearer token. Keep confidential.' },
          },
        },
        GuestStatusResponse: {
          type: 'object',
          required: ['status', 'guestId'],
          properties: {
            status: { type: 'string', enum: ['none', 'ready', 'invalid'] },
            guestId: { type: ['string', 'null'] },
          },
        },
        PlayerPreferences: {
          type: 'object',
          required: ['penName', 'emblem', 'theme', 'muted', 'largeType', 'updatedAt'],
          properties: {
            penName: { type: ['string', 'null'], maxLength: MAX_PEN_NAME_CHARS },
            emblem: { oneOf: [{ type: 'string', enum: [...EMBLEMS] }, { type: 'null' }] },
            theme: { type: 'string', enum: [...THEMES] },
            muted: { type: 'boolean' },
            largeType: { type: 'boolean' },
            updatedAt: { type: ['integer', 'null'], description: 'Epoch milliseconds of last save.' },
          },
        },
        PlayerPreferencesPatch: {
          type: 'object',
          additionalProperties: false,
          properties: {
            penName: { type: ['string', 'null'], minLength: 1, maxLength: MAX_PEN_NAME_CHARS },
            emblem: { oneOf: [{ type: 'string', enum: [...EMBLEMS] }, { type: 'null' }] },
            theme: { type: 'string', enum: [...THEMES] },
            muted: { type: 'boolean' },
            largeType: { type: 'boolean' },
          },
        },
        AccountProfile: {
          type: 'object',
          required: ['penName', 'emblem'],
          properties: {
            penName: { type: 'string', maxLength: MAX_PEN_NAME_CHARS },
            emblem: { oneOf: [{ type: 'string', enum: [...EMBLEMS] }, { type: 'null' }] },
          },
        },
        AccountUser: {
          type: 'object',
          required: ['id', 'email', 'createdAt', 'passkeys'],
          properties: {
            id: { type: 'string' },
            email: { type: ['string', 'null'] },
            createdAt: { type: 'integer' },
            passkeys: { type: 'integer', minimum: 0 },
          },
        },
        ArchiveStats: {
          type: 'object',
          required: ['games', 'poems', 'hearted'],
          properties: {
            games: { type: 'integer', minimum: 0 },
            poems: { type: 'integer', minimum: 0 },
            hearted: { type: 'integer', minimum: 0 },
          },
        },
        AccountView: {
          type: 'object',
          required: ['signIn', 'user', 'profile', 'stats', 'guestLinked', 'guestId'],
          properties: {
            signIn: {
              type: 'object',
              required: ['enabled', 'email'],
              properties: {
                enabled: { type: 'boolean' },
                email: { type: 'boolean' },
              },
            },
            user: { oneOf: [ref('AccountUser'), { type: 'null' }] },
            profile: { oneOf: [ref('AccountProfile'), { type: 'null' }] },
            stats: ref('ArchiveStats'),
            guestLinked: { type: 'boolean' },
            guestId: { type: ['string', 'null'] },
          },
        },
        RoomEntryRequest: {
          type: 'object',
          required: ['penName', 'emblem'],
          properties: {
            penName: { type: 'string', minLength: 1, maxLength: MAX_PEN_NAME_CHARS, example: 'Ada' },
            emblem: { type: 'string', enum: [...EMBLEMS], example: EMBLEMS[0] },
          },
        },
        MemberView: {
          type: 'object',
          required: ['seat', 'penName', 'emblem', 'isHost', 'isYou', 'presence'],
          properties: {
            seat: { type: 'integer', minimum: 0 },
            penName: { type: 'string' },
            emblem: { type: 'string', enum: [...EMBLEMS] },
            isHost: { type: 'boolean' },
            isYou: { type: 'boolean' },
            presence: { type: 'string', enum: ['present', 'reconnecting', 'away'] },
          },
        },
        WriterView: {
          type: 'object',
          required: ['seat', 'penName', 'emblem', 'isYou', 'presence', 'submitted'],
          properties: {
            seat: { type: 'integer', minimum: 0 },
            penName: { type: 'string' },
            emblem: { type: 'string', enum: [...EMBLEMS] },
            isYou: { type: 'boolean' },
            presence: { type: 'string', enum: ['present', 'reconnecting', 'away'] },
            submitted: { type: 'boolean' },
          },
        },
        AssignmentView: {
          type: 'object',
          required: ['poemId', 'lineIndex', 'words', 'previous', 'submitted'],
          properties: {
            poemId: { type: 'string' },
            lineIndex: { type: 'integer', minimum: 0, maximum: ROUNDS - 1 },
            words: { type: 'integer', enum: [1, 2, 3, 4, 5] },
            previous: { type: ['string', 'null'], description: 'Immediately preceding line only; null on round 0.' },
            submitted: { type: ['string', 'null'], description: 'Stored line text once submitted.' },
          },
        },
        AssignmentResponse: {
          type: 'object',
          required: ['phase', 'round', 'assignment'],
          properties: {
            phase: { type: 'string', enum: ['lobby', 'writing', 'reading', 'complete', 'closed'] },
            round: { type: ['integer', 'null'] },
            assignment: { oneOf: [ref('AssignmentView'), { type: 'null' }] },
          },
        },
        PoemLine: {
          type: 'object',
          required: ['text', 'by'],
          properties: {
            text: { type: 'string' },
            by: { type: 'string' },
          },
        },
        CirclePoemView: {
          type: 'object',
          required: ['id', 'ord', 'readerName', 'readerIsYou', 'state', 'lines', 'hearts', 'hearted'],
          properties: {
            id: { type: 'string' },
            ord: { type: 'integer', minimum: 0 },
            readerName: { type: 'string' },
            readerIsYou: { type: 'boolean' },
            state: { type: 'string', enum: ['read', 'reading', 'next', 'waiting'] },
            lines: { oneOf: [{ type: 'array', items: ref('PoemLine') }, { type: 'null' }] },
            hearts: { type: 'integer', minimum: 0 },
            hearted: { type: 'boolean' },
          },
        },
        CircleView: {
          type: 'object',
          required: ['poems', 'nextPoemId', 'nextReaderName', 'canReveal', 'mostHeartedPoemId'],
          properties: {
            poems: { type: 'array', items: ref('CirclePoemView') },
            nextPoemId: { type: ['string', 'null'] },
            nextReaderName: { type: ['string', 'null'] },
            canReveal: { type: 'boolean' },
            mostHeartedPoemId: { type: ['string', 'null'] },
          },
        },
        GameView: {
          type: 'object',
          required: ['id', 'cycle', 'status', 'round', 'role', 'writers', 'assignment', 'circle'],
          properties: {
            id: { type: 'string' },
            cycle: { type: 'integer', minimum: 1 },
            status: { type: 'string', enum: ['writing', 'reading', 'complete'] },
            round: { type: 'integer', minimum: 0, maximum: ROUNDS - 1 },
            role: { type: 'string', enum: ['writer', 'spectator'] },
            writers: { type: 'array', items: ref('WriterView') },
            assignment: { oneOf: [ref('AssignmentView'), { type: 'null' }] },
            circle: { oneOf: [ref('CircleView'), { type: 'null' }] },
          },
        },
        RoomView: {
          type: 'object',
          required: ['code', 'version', 'phase', 'capacity', 'you', 'members', 'startBlocker', 'game'],
          properties: {
            code: { type: 'string', minLength: CODE_LENGTH, maxLength: CODE_LENGTH },
            version: { type: 'integer', minimum: 0 },
            phase: { type: 'string', enum: ['lobby', 'writing', 'reading', 'complete', 'closed'] },
            capacity: { type: 'integer', const: ROOM_CAPACITY },
            you: {
              type: 'object',
              required: ['seat', 'penName', 'emblem', 'isHost'],
              properties: {
                seat: { type: 'integer', minimum: 0 },
                penName: { type: 'string' },
                emblem: { type: 'string', enum: [...EMBLEMS] },
                isHost: { type: 'boolean' },
              },
            },
            members: { type: 'array', items: ref('MemberView') },
            startBlocker: {
              oneOf: [{ type: 'string', enum: ['not_host', 'need_players', 'game_active'] }, { type: 'null' }],
            },
            game: { oneOf: [ref('GameView'), { type: 'null' }] },
          },
        },
        SubmitLineRequest: {
          type: 'object',
          required: ['poemId', 'lineIndex', 'text'],
          properties: {
            poemId: { type: 'string', minLength: 1 },
            lineIndex: { type: 'integer', minimum: 0, maximum: ROUNDS - 1 },
            text: { type: 'string', minLength: 1, maxLength: MAX_LINE_CHARS },
          },
        },
        SubmitResult: {
          type: 'object',
          required: ['poemId', 'lineIndex', 'text', 'created'],
          properties: {
            poemId: { type: 'string' },
            lineIndex: { type: 'integer', minimum: 0, maximum: ROUNDS - 1 },
            text: { type: 'string' },
            created: { type: 'boolean' },
          },
        },
        ReadingTurnRequest: {
          type: 'object',
          required: ['poemId'],
          properties: {
            poemId: { type: 'string', minLength: 1 },
          },
        },
        ArchiveEntry: {
          type: 'object',
          required: ['id', 'completedAt', 'firstLine', 'writers', 'favorited', 'shared'],
          properties: {
            id: { type: 'string' },
            completedAt: { type: 'integer' },
            firstLine: { type: 'string' },
            writers: { type: 'array', items: { type: 'string' } },
            favorited: { type: 'boolean' },
            shared: { type: 'boolean' },
          },
        },
        ShareState: {
          type: 'object',
          required: ['active', 'path'],
          properties: {
            active: { type: 'boolean' },
            path: { type: ['string', 'null'] },
          },
        },
        PoemView: {
          type: 'object',
          required: ['id', 'gameId', 'completedAt', 'lines', 'hearts', 'favorited', 'participant', 'revealed', 'share'],
          properties: {
            id: { type: 'string' },
            gameId: { type: 'string' },
            completedAt: { type: 'integer' },
            lines: { type: 'array', items: ref('PoemLine') },
            hearts: { type: 'integer', minimum: 0 },
            favorited: { type: 'boolean' },
            participant: { type: 'boolean' },
            revealed: { type: 'boolean' },
            share: ref('ShareState'),
          },
        },
        FavoriteRequest: {
          type: 'object',
          properties: {
            on: { type: ['boolean', 'null'], description: 'Explicit favorite state; omit to toggle.' },
            share: {
              type: ['string', 'null'],
              description: 'Active share token when favoriting a shared poem as a non-participant.',
            },
          },
        },
        FavoriteResult: {
          type: 'object',
          required: ['poemId', 'favorited', 'hearts'],
          properties: {
            poemId: { type: 'string' },
            favorited: { type: 'boolean' },
            hearts: { type: 'integer', minimum: 0 },
          },
        },
        FavoriteEntry: {
          type: 'object',
          required: ['id', 'favoritedAt', 'available', 'firstLine'],
          properties: {
            id: { type: 'string' },
            favoritedAt: { type: 'integer' },
            available: { type: 'boolean' },
            firstLine: { type: ['string', 'null'] },
          },
        },
        RecapSummary: {
          type: 'object',
          required: ['gameId', 'completedAt', 'writers', 'poemCount', 'shared'],
          properties: {
            gameId: { type: 'string' },
            completedAt: { type: 'integer' },
            writers: { type: 'array', items: { type: 'string' } },
            poemCount: { type: 'integer', minimum: 0 },
            shared: { type: 'boolean' },
          },
        },
        RecapView: {
          type: 'object',
          required: ['gameId', 'completedAt', 'writers', 'poems', 'share', 'participant'],
          properties: {
            gameId: { type: 'string' },
            completedAt: { type: 'integer' },
            writers: { type: 'array', items: { type: 'string' } },
            poems: {
              type: 'array',
              items: {
                type: 'object',
                required: ['id', 'ord', 'readerName', 'lines', 'hearts'],
                properties: {
                  id: { type: 'string' },
                  ord: { type: 'integer', minimum: 0 },
                  readerName: { type: 'string' },
                  lines: { type: 'array', items: ref('PoemLine') },
                  hearts: { type: 'integer', minimum: 0 },
                },
              },
            },
            share: ref('ShareState'),
            participant: { type: 'boolean' },
          },
        },
        ShareAttempt: {
          type: 'object',
          required: ['token', 'path', 'active', 'expiresAt'],
          properties: {
            token: { type: 'string' },
            path: { type: 'string' },
            active: { type: 'boolean' },
            expiresAt: { type: ['integer', 'null'] },
          },
        },
        ShareTokenRequest: {
          type: 'object',
          required: ['token'],
          properties: {
            token: { type: 'string', minLength: 1 },
          },
        },
        ShareCancelResponse: {
          type: 'object',
          required: ['cancelled'],
          properties: { cancelled: { type: 'boolean' } },
        },
        ShareRevokeResponse: {
          type: 'object',
          required: ['active'],
          properties: { active: { const: false } },
        },
        TelemetryErrorBeacon: {
          type: 'object',
          required: ['kind', 'message'],
          properties: {
            kind: { type: 'string', enum: ['browser_error', 'unhandled_rejection', 'csp_violation'] },
            type: { type: 'string', maxLength: 100 },
            message: { type: 'string', maxLength: 2000 },
            stack: { type: 'string', maxLength: 4000 },
            route: { type: 'string', maxLength: 300 },
            directive: { type: 'string', maxLength: 100 },
            blocked: { type: 'string', maxLength: 300 },
          },
        },
        AuthUser: {
          type: 'object',
          required: ['id', 'email', 'name', 'emailVerified', 'createdAt', 'updatedAt'],
          properties: {
            id: { type: 'string' },
            email: { type: 'string' },
            name: { type: 'string' },
            emailVerified: { type: 'boolean' },
            image: { type: ['string', 'null'] },
            createdAt: { type: 'string', format: 'date-time' },
            updatedAt: { type: 'string', format: 'date-time' },
          },
        },
        AuthSession: {
          type: 'object',
          required: ['id', 'userId', 'token', 'expiresAt', 'createdAt', 'updatedAt'],
          properties: {
            id: { type: 'string' },
            userId: { type: 'string' },
            token: { type: 'string' },
            expiresAt: { type: 'string', format: 'date-time' },
            createdAt: { type: 'string', format: 'date-time' },
            updatedAt: { type: 'string', format: 'date-time' },
            ipAddress: { type: ['string', 'null'] },
            userAgent: { type: ['string', 'null'] },
          },
        },
        Passkey: {
          type: 'object',
          required: ['id', 'userId', 'publicKey', 'credentialID', 'counter', 'deviceType', 'backedUp'],
          properties: {
            id: { type: 'string' },
            name: { type: ['string', 'null'] },
            publicKey: { type: 'string' },
            userId: { type: 'string' },
            credentialID: { type: 'string' },
            counter: { type: 'integer' },
            deviceType: { type: 'string' },
            backedUp: { type: 'boolean' },
            transports: { type: ['string', 'null'] },
            createdAt: { type: ['string', 'null'], format: 'date-time' },
            aaguid: { type: ['string', 'null'] },
          },
        },
        PasskeyRegistrationOptions: {
          type: 'object',
          required: ['challenge', 'rp', 'user', 'pubKeyCredParams'],
          properties: {
            challenge: { type: 'string' },
            rp: {
              type: 'object',
              required: ['name', 'id'],
              properties: { name: { type: 'string' }, id: { type: 'string' } },
            },
            user: {
              type: 'object',
              required: ['id', 'name', 'displayName'],
              properties: { id: { type: 'string' }, name: { type: 'string' }, displayName: { type: 'string' } },
            },
            pubKeyCredParams: {
              type: 'array',
              items: {
                type: 'object',
                properties: { alg: { type: 'integer' }, type: { type: 'string' } },
              },
            },
            timeout: { type: 'integer' },
            attestation: { type: 'string' },
            excludeCredentials: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  type: { type: 'string' },
                  transports: { type: 'array', items: { type: 'string' } },
                },
              },
            },
            authenticatorSelection: {
              type: 'object',
              properties: {
                authenticatorAttachment: { type: 'string' },
                residentKey: { type: 'string' },
                requireResidentKey: { type: 'boolean' },
                userVerification: { type: 'string' },
              },
            },
            extensions: { type: 'object' },
          },
        },
        PasskeyAuthenticationOptions: {
          type: 'object',
          required: ['challenge', 'rpId'],
          properties: {
            challenge: { type: 'string' },
            rpId: { type: 'string' },
            timeout: { type: 'integer' },
            userVerification: { type: 'string' },
            allowCredentials: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  type: { type: 'string' },
                  transports: { type: 'array', items: { type: 'string' } },
                },
              },
            },
            extensions: { type: 'object' },
          },
        },
        VerifyPasskeyRegistrationRequest: {
          type: 'object',
          required: ['response'],
          properties: {
            response: {
              type: 'object',
              description: 'Serialized WebAuthn RegistrationResponseJSON from navigator.credentials.create().',
            },
            name: { type: 'string', description: 'Optional display label for the passkey.' },
            createSession: {
              type: 'boolean',
              description:
                'Set true during unauthenticated passkey-first registration to immediately create and issue a session cookie.',
            },
          },
        },
        PasskeyRegistrationResponse: {
          type: 'object',
          allOf: [
            ref('Passkey'),
            {
              type: 'object',
              properties: {
                session: ref('AuthSession'),
                user: ref('AuthUser'),
              },
            },
          ],
        },
        VerifyPasskeyAuthenticationRequest: {
          type: 'object',
          required: ['response'],
          properties: {
            response: {
              type: 'object',
              description: 'Serialized WebAuthn AuthenticationResponseJSON from navigator.credentials.get().',
            },
          },
        },
        UpdatePasskeyRequest: {
          type: 'object',
          required: ['id', 'name'],
          properties: {
            id: { type: 'string', minLength: 1 },
            name: { type: 'string', minLength: 1 },
          },
        },
        DeletePasskeyRequest: {
          type: 'object',
          required: ['id'],
          properties: {
            id: { type: 'string', minLength: 1 },
          },
        },
      },
    },
  };
}
