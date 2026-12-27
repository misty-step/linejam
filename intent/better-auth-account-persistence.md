# Better Auth Account Persistence (Guest-First Room Joins)

1. **Better Auth Parity Audit & Completion**
   - Verify end-to-end Better Auth flows (passwordless email sign-in link, passkey enrollment/sign-in, session persistence, sign-out) against Cloudflare D1 migrations and production bindings. Fix any incomplete wiring, migration gaps, or leaked/legacy auth chrome.
   - Verify zero retired models anywhere if any AI/model references exist in the repo.

2. **Instant Guest Joins + Persistent Account History & Stats**
   - Keep 3-second guest room joins (by link or code) completely frictionless — zero sign-in wall, zero added latency on room entry or live rounds.
   - Ensure signing in after playing as a guest seamlessly links and persists the player's **account history, archived poems/games, and stats** across phone and desktop, including idempotent re-sync and clean sign-out without data loss.

3. **Universal Theme Rule & Quiet Auth UI**
   - Keep auth controls compact and unobtrusive in the existing header/menu.
   - Default to OS `prefers-color-scheme`, react live to system theme changes, and verify crisp readability in **both Light and Dark themes** on desktop (`1280px+`) and mobile (`390px`).

## Background

Verify and complete Linejam's Better Auth parity (`better-auth` + `@better-auth/passkey` already installed) so players enjoy instant, frictionless guest room joins alongside reliable, persistent account history and stats across devices.

## Verification & Done Criteria

- Automated tests pass on the Boat worker covering guest room joins, Better Auth lifecycle, guest→account linking, and history/stats persistence.
- Inspect real screenshots in **both Light and Dark themes** on desktop (`1280px+`) and mobile (`390px`).
- Require an independent blind reviewer with fresh context before merging/releasing.
