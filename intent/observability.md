# [L1-8] Production observability and automated incident triage

1. **[L1-8.1]** Cloudflare Workers Observability stays enabled
   (`observability.enabled = true` in `wrangler.jsonc`). The Worker emits
   structured, anonymous operational logs — never names, guest tokens, room
   codes, share tokens or poem text.
2. **[L1-8.2]** The browser loads no third-party SDK and makes no request to
   another origin. `connect-src 'self'` stays strict.
3. **[L1-8.3]** The browser UI captures uncaught `error`, `unhandledrejection` and
   `securitypolicyviolation` events and posts a scrubbed diagnostic beacon to
   same-origin `POST /api/telemetry/error`.
4. **[L1-8.4]** The Worker forwards unhandled server and Durable Object exceptions
   (`5xx`) and rate-limited, scrubbed browser error beacons to Sentry. Forwarding
   is asynchronous (`ctx.waitUntil`) and uses a lean, zero-dependency Sentry
   Envelope HTTP `POST`. It is active whenever `SENTRY_DSN` or
   `NEXT_PUBLIC_SENTRY_DSN` is bound.
5. **[L1-8.5]** Every forwarded event is tagged with `environment`, `release` (the
   deployed commit/version identity returned by `/api/health`) and one error
   kind: `worker_exception`, `browser_error`, `unhandled_rejection` or
   `csp_violation`.
6. **[L1-8.6]** Payloads are scrubbed before they leave the Worker: no query
   strings, share slugs, room codes, guest cookies or tokens, or poem lines. The
   limits in `[L1-4.10]` apply to every forwarded event.
7. **[L1-8.7]** With no DSN secret configured (local development and tests),
   forwarding is a clean no-op and no request fails because of it.
8. **[L1-8.8]** `GET /api/health` returns
   `{ status: "ok", environment, release, sentryConfigured }`, where
   `sentryConfigured` is a boolean. It never exposes a secret value or a DSN
   string. Live gates and uptime checks use it to verify the deployed version
   and the observability wiring deterministically.
9. **[L1-8.9]** Production alerts from the Sentry project `linejam` route
   automatically to Misty Step's Sentry Auto-Triage pipeline (`supercortex`
   `tools/sentry-triage`).

## Privacy boundary

Observability is zero-SDK and privacy-preserving, with zero external browser
requests.

## Privacy-safe measurement across US-001–003

As the product owner, I want anonymous story outcomes so I can steer the
product without reading players' private work.

- The Worker records bounded, anonymous events as structured log lines:
  `game_created` and `game_joined` (US-001), `line_submitted` and
  `game_completed` (US-002), `artifact_action` (US-003), plus `join_rejected`,
  `game_started` and `game_ended`.
- An event carries only an allow-list of bounded fields: writer count, round
  number, a bounded rejection reason, an action name. Never names, emails,
  account IDs, guest credentials or ids, room codes, poem text, URLs, query
  strings or location.
- The browser loads no analytics or error SDK and makes no request to another
  origin. An unavailable log sink never prevents admission, writing, reveal,
  saving or sharing.

## Production observability and error triage (`[L1-8]`)

As the operator, I want every production failure to reach Sentry tagged with
the deployed release, without any player's private data and without a browser
SDK.

- Cloudflare Workers Observability stays enabled (`wrangler.jsonc`
  `observability.enabled`). Every captured error also writes an anonymous
  `{"event":"error_captured","kind":…,"type":…}` log line.
- The browser listens for uncaught `error`, `unhandledrejection` and
  `securitypolicyviolation` and sends at most one beacon per distinct error
  (ten per page) to same-origin `POST /api/telemetry/error`, without
  credentials. The beacon carries the kind, error type, message, stack, the
  page as a route template (`/room/:id`) and, for CSP, the directive and the
  blocked origin. The route needs no guest identity; it refuses cross-origin
  posts (`403`), non-JSON (`415`), unknown kinds (`400`), bodies over 8 KiB
  (`413`), and answers `429` past 30 beacons per minute per isolate.
- The Worker forwards unhandled Worker and Durable Object exceptions (a `500`
  answer, or a failing Durable Object alarm), `5xx` refusals and accepted
  beacons to Sentry as one Envelope `POST` per event, asynchronously
  (`ctx.waitUntil`), with no SDK. Each event is tagged `environment`,
  `release` and one kind: `worker_exception`, `browser_error`,
  `unhandled_rejection` or `csp_violation`.
- Before an event leaves the Worker, every text field is scrubbed: query
  strings and fragments, path identifiers, room codes, guest cookies, bearer
  and token-shaped strings, and email addresses are removed; fields are
  length-bounded. Request bodies, names and poem lines are never part of an
  event.
- Forwarding is active when `SENTRY_DSN` (or `NEXT_PUBLIC_SENTRY_DSN`) is bound
  to a valid DSN. With none, it is a no-op and every request answers as before;
  a malformed DSN is logged as `sentry_dsn_invalid`, and a failed delivery as
  `sentry_forward_failed`, never failing the request.
- `GET /api/health` answers `{ status: "ok", environment, release, version,
sentryConfigured }`. `version` is the semantic release tag from package.json. `release` is the commit the Worker was built from
  (`-dirty` when built from uncommitted changes; `LINEJAM_RELEASE` names it
  explicitly). The answer never contains the DSN or any secret.
- Sentry alert routing to Misty Step's auto-triage pipeline (`[L1-8.9]`) is
  configured in Sentry, outside this repository.
