# Verification and acceptance bar

1. **[V-1]** A headed browser walkthrough at `1440×900` and `390×844`, in Light,
   Dark and `prefers-reduced-motion: reduce`, completes a real multi-player cycle:
   create room → join from a second player → write all nine rounds → reading
   circle reveal → private save → public share → revoke.
2. **[V-2]** That walkthrough records `0` console errors, `0` CSP violations,
   `0` failed network requests and `0px` horizontal overflow, and confirms that
   no hidden text reaches a spectator.
3. **[V-3]** The full verification runs in a fresh, disposable sandbox with no
   cloud credentials (`[L1-5.3]`).
4. **[V-4]** After deploy, a live gate on
   [https://linejam.mistystep.io/](https://linejam.mistystep.io/) confirms the
   serving revision and a real player entry journey. `GET /api/health` reports
   the deployed `release` and `sentryConfigured: true` (`[L1-8.8]`).

5. Check cold and warm TTFB, parallel requests and cache headers in Chrome. Opening Join, entering a room and passing a line keep the document alive without unexpected scroll jumps. A late guest check keeps the open form and typed code intact.

## Acceptance

A change is accepted only when it is verified on the real running application,
not by tests or a green CI run alone.

## Local verification

As a maintainer, I want one verification command on our own machines, so that
checking a candidate does not require a hosted CI vendor or production access.

- `pnpm verify --fast` checks the build (including the canonical-asset
  checksum gate), types, formatting and every test. `pnpm verify` also runs the
  rendered two-player journey in a headed browser against the real local
  Worker, including authorization rejection and share revocation.
- Verification uses generated local identities, loopback targets and throwaway
  storage, and refuses cloud credentials. It never imports, resets or migrates
  an existing deployment.
- The walkthrough also proves, in the browser, that an Enter during a round
  transition is not dropped, and that browser errors reach a loopback Sentry
  sink scrubbed and tagged.
- A failed step stops verification and returns nonzero. Output identifies the
  mode, each command and the source revision.
- Local verification is not deployment, and not the live gate on
  `linejam.mistystep.io`.

Deploying, importing pre-recompile data and enabling retention deletion are
separate, explicitly authorized operations
([operations](../docs/operations.md)). Existing guest credentials, accepted poems,
published links and archives are migrated or honored; no player data is
invented, reset or silently dropped.
