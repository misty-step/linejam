# Operations

Nothing here is run by `pnpm verify`. Each operation below changes a live
system and needs its own explicit authority.

## Secrets and variables

| Name                   | Kind   | Purpose                                                                                    |
| ---------------------- | ------ | ------------------------------------------------------------------------------------------ |
| `GUEST_TOKEN_SECRET`   | secret | Signs guest credentials. At least 32 characters. Without it the Worker answers `503`.      |
| `LINEJAM_ADMIN_KEY`    | secret | Enables `POST /api/admin/import`. Unset (or under 32 characters) means the route is `401`. |
| `RETENTION_GC_ENABLED` | var    | `"1"` lets the daily sweep delete eligible poems. Production ships `"0"`: report only.     |
| `LINEJAM_ENVIRONMENT`  | var    | Reported by `/api/health` and tagged on every Sentry event.                                |
| `SENTRY_DSN`           | secret | Sentry project `linejam`. Bound: errors are forwarded. Unbound: forwarding is a no-op.     |

Bind secrets with `wrangler secret put <NAME> --env production`. Keep
`GUEST_TOKEN_SECRET` at its existing production value: it is what makes guest
credentials issued before the recompile keep working. Never rotate it as part
of a normal release.

## Deploy

```sh
pnpm deploy:production   # wrangler deploy --env production
```

`wrangler` runs `scripts/build.mjs` first; a folio checksum mismatch stops the
deploy. The build also bakes the release identity (git `HEAD`, or
`LINEJAM_RELEASE`) into the Worker; deploy from a clean checkout so it is not
marked `-dirty`. After activation, read back
`GET https://linejam.mistystep.io/api/health`
(`{"status":"ok","environment":"production","release":"<deployed commit>","sentryConfigured":true}`)
and walk a real player entry (`PRODUCT.md` `[V-4]`). `sentryConfigured` stays
`false` until an operator binds `SENTRY_DSN` with
`wrangler secret put SENTRY_DSN --env production` (a secret change). See
[Monitoring](#monitoring) for what else watches that route.

## Monitoring

The Worker sends no check-in to any monitoring service: `wrangler.jsonc` has
no cron trigger, the Worker has no `scheduled` handler, and `src/telemetry.ts`
forwards error `event` envelopes only. Background work (ending a writing game
nobody touched for 7 days, deleting partial lines, idle-room removal, archive
retries, the daily retention sweep) runs on each Durable Object's own alarm.
Production is watched only from outside, through `GET /api/health`:

| Monitor                                           | Fed by                                                            |
| ------------------------------------------------- | ----------------------------------------------------------------- |
| `.github/workflows/health-monitor.yml`            | polls `/api/health` every 5 minutes; disabled in GitHub Actions   |
| Sentry uptime monitor "Linejam production health" | Sentry itself polls `/api/health`; nothing in the Worker feeds it |

The workflow is `disabled_manually` in GitHub Actions (last run 2026-08-16);
`gh workflow enable health-monitor.yml` turns it back on.

### Retired Sentry cron monitors

Before the recompile, `config/sentry-observability.json` declared three Sentry
**cron** monitors, and code in this repository sent their check-ins. The
recompile deleted that code and that file, but the monitors stayed live in
Sentry. With no sender, each one opens or re-opens a "Cron failure" issue on
every missed schedule. Nothing in the game is broken. These are operator
actions in Sentry (organization `misty-step`, project `linejam`, Crons), not
code changes:

| Retired cron monitor        | Sentry issue | Was fed by                                                            | Schedule (UTC) | Action                                     |
| --------------------------- | ------------ | --------------------------------------------------------------------- | -------------- | ------------------------------------------ |
| `linejam-abandonment-sweep` | LINEJAM-1T   | Convex `runAbandonmentSweep` cron inside the old backend object       | `* * * * *`    | Delete the monitor, then resolve the issue |
| `linejam-production-smoke`  | LINEJAM-V    | `prod-smoke.yml` workflow via `scripts/ops/report-sentry-check-in`    | `17 * * * *`   | Delete the monitor, then resolve the issue |
| `linejam-convex-backup`     | LINEJAM-1R   | `convex-backup.yml` workflow via `scripts/ops/report-sentry-check-in` | `17 9 * * *`   | Delete the monitor, then resolve the issue |

Do not silence them by adding check-ins to the Worker. There is no global
abandonment sweep left to report on; the hourly Playwright smoke and the
Convex export no longer exist. Production data now lives in Durable Object
SQLite, and this repository has no scheduled backup or browser smoke of
production. Adding either is a new decision. A new external monitor needs a
named emitter in this repository and a row in the tables above.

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
Sentry to Misty Step's auto-triage pipeline (`PRODUCT.md` `[L1-8.9]`); that
routing lives in Sentry, not in this repository.
