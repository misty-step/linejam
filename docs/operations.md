# Operations

`pnpm verify` runs locally. Verified production releases and their live
checks need no separate approval under the Spellbook Constitution.
Secret changes, data imports and destructive operations stay separately gated.

## Secrets and variables

| Name                   | Kind   | Purpose                                                                                         |
| ---------------------- | ------ | ----------------------------------------------------------------------------------------------- |
| `GUEST_TOKEN_SECRET`   | secret | Signs guest credentials. At least 32 characters. Without it the Worker answers `503`.           |
| `BETTER_AUTH_SECRET`   | secret | Signs optional Better Auth player sessions. At least 32 characters. Unset = accounts off.       |
| `EMAIL_FROM`           | var    | Sender address for Cloudflare Email Sending (`linejam@forms.mistystep.io`) magic sign-in links. |
| `LINEJAM_ADMIN_KEY`    | secret | Enables `POST /api/admin/import`. Unset (or under 32 characters) means the route is `401`.      |
| `RETENTION_GC_ENABLED` | var    | `"1"` lets the daily sweep delete eligible poems. Production ships `"0"`: report only.          |
| `LINEJAM_ENVIRONMENT`  | var    | Reported by `/api/health` and tagged on every Sentry event.                                     |
| `SENTRY_DSN`           | secret | Sentry project `linejam`. Bound: errors are forwarded. Unbound: forwarding is a no-op.          |

Bind secrets with `wrangler secret put <NAME> --env production`. Keep
`GUEST_TOKEN_SECRET` at its existing production value: it is what makes guest
credentials issued before the recompile keep working. Never rotate it as part
of a normal release.

## Deploy

```sh
pnpm deploy:production   # applies D1 migrations to linejam-auth, then wrangler deploy --env production
```

`wrangler` runs `scripts/build.mjs` first; a folio checksum mismatch stops the
deploy. The build also bakes the release identity (git `HEAD`, or
`LINEJAM_RELEASE`) into the Worker; deploy from a clean checkout so it is not
marked `-dirty`. After activation, read back
`GET https://linejam.mistystep.io/api/health`
(`{"status":"ok","environment":"production","release":"<deployed commit>","version":"vX.Y.Z","sentryConfigured":true}`)
and walk a real player entry ([V-4](../intent/verification.md)). `sentryConfigured` stays
`false` until an operator binds `SENTRY_DSN` with
`wrangler secret put SENTRY_DSN --env production` (a secret change). `.github/workflows/health-monitor.yml` polls the same
route.

## The legacy data object

Before the recompile, production data lived in one SQLite Durable Object of
class `LinejamBackend`. The recompiled Worker still exports that class
(`src/legacy-vault.ts`) and keeps its migration tag, with no route into it, for
one reason: dropping either would make the deploy delete that object and all
player data in it. Removing the class later (a `deleted_classes` migration) is a
separate, irreversible decision to take only after the import below is
confirmed.

## Importing pre-recompile data

1. With the _old_ Worker version still serving, freeze its backend and export
   every table through its admin route, as its ADR-0011 rollback procedure
   describes. Save one JSONL file per table (`users`, `games`, `poems`, `lines`,
   `favorites`, `shares`), one document per line.
2. Plan: `node scripts/import-legacy.mjs <dir> --dry-run`.
3. Deploy the recompiled Worker and bind `LINEJAM_ADMIN_KEY`.
4. Import: `LINEJAM_ADMIN_KEY=… node scripts/import-legacy.mjs <dir> --url https://linejam.mistystep.io`.
5. Re-run step 4: it must report zero new rows.

What the import does:

- only **completed** games with nine lines in every poem become archive
  entries; abandoned and in-progress games are never imported;
- poem and game identifiers are preserved, as are write-time bylines;
- active share slugs keep working at their original
  `/poem/<id>?share=<slug>` address; revoked ones stay revoked;
- favorites are carried for guests; participation by signed-in accounts is
  kept under an `account:` principal that no guest credential can claim.

The import is verified against a synthetic export fixture
(`tests/fixtures/legacy-export`). It has not been run against production data.

## Retention

See [architecture](architecture.md#archive). Enabling deletion in production is
setting `RETENTION_GC_ENABLED` to `"1"` — an explicit operator decision. The
sweep logs `{"event":"retention_sweep","eligible":…,"deleted":…,"dryRun":…}`.

## Measurement

The Worker logs anonymous events (`game_created`, `game_joined`,
`join_rejected`, `game_started`, `line_submitted`, `game_completed`,
`game_ended`, `artifact_action`) as structured lines with an allow-list of
bounded fields. No names, credentials, ids, room codes, poem text or URLs are
ever logged. There is no third-party analytics or error SDK in the browser;
the UI makes zero external requests.

## Error capture

`src/telemetry.ts` forwards unhandled Worker and Durable Object exceptions,
`5xx` refusals and browser error beacons (`POST /api/telemetry/error`) to the
Sentry project `linejam` as scrubbed Envelope `POST`s tagged `environment`,
`release` and `kind` (`worker_exception`, `browser_error`,
`unhandled_rejection`, `csp_violation`). Every capture also logs
`{"event":"error_captured","kind":…}`; delivery problems log
`sentry_dsn_invalid` or `sentry_forward_failed`. Production alerts route from
Sentry to Misty Step's auto-triage pipeline ([L1-8.9](../intent/observability.md)); that
routing lives in Sentry, not in this repository.
