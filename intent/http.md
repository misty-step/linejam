# Public discovery and the headless API

1. A player can discover the rules and play a full game over versioned JSON, including room lifecycle, preferences, archive, accounts and sharing. Keep the original API aliases compatible.
2. People and agents can find the game and its policies without revealing private verse in page previews.

## Public discovery & headless API contract

`/openapi.json` (also `/api/v1/openapi.json` and `/api/openapi.json`) serves a
complete OpenAPI 3.1.0 contract generated directly from `shared/rules.ts` and
release metadata. Every human gameplay, room lifecycle, archive, share,
account, and player preference action is exposed on versioned `/api/v1/*` JSON
endpoints (with `X-Linejam-API-Version: 1`) while `/api/*` remains a 100%
backwards-compatible alias:

- `GET /api/v1/rules` exposes authoritative round word counts, cast emblems,
  room capacity, code alphabet, and theme options.
- `GET /api/v1/preferences` and `PUT`/`PATCH /api/v1/preferences` persist
  `penName`, `emblem`, `theme`, `muted`, and `largeType` for both guests and
  signed-in accounts (syncing `penName`/`emblem` with D1 account profiles).
- `GET /api/v1/recaps` lists the caller's completed games alongside
  `GET /api/v1/recaps/:gameId`.
- `scripts/headless-game.mjs` is a zero-dependency Node driver that plays a
  complete multi-player game purely over `/api/v1/*` HTTP JSON.

`/llms.txt` describes the game, links to the public home and policy pages, and
documents `/openapi.json`, authentication, and the full `/api/v1/*` HTTP loop.
These pages identify their canonical URLs. Invitations and shared pages keep
their own destinations and include no private content in previews.
