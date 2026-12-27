# [L1-5] Clean-room recompile and runtime simplicity

1. **[L1-5.1]** Linejam is recompiled cleanly for
   [https://linejam.mistystep.io/](https://linejam.mistystep.io/). The legacy
   multi-runtime stack — Next.js on OpenNext, Convex, the Rust/WASM crates
   (including `crates/entry-ui`) and the Dagger multi-runtime pipeline — is
   retired and replaced by one lean, self-contained runtime with a single
   authoritative owner of real-time room state.
2. **[L1-5.2]** The single target runtime is **Cloudflare Workers with Durable
   Objects (SQLite storage)**:
   - each room is one Durable Object whose embedded SQLite database is the
     authoritative state for that room;
   - live room updates reach every client in real time over WebSockets, using
     Durable Object WebSocket hibernation;
   - the Worker serves the static UI assets directly; there is no separate
     frontend server or framework runtime.
   - one archive object holds completed work. Parlor is a dependency and the old vendored adapter remains retired. Preserve the sealed LinejamBackend and its linejam-backend-v1 migration tag.
3. **[L1-5.3]** The application builds, runs and passes its end-to-end
   verification in a fresh, disposable sandbox with zero cloud credentials, using
   local `wrangler` / Miniflare. Local verification uses generated identities and
   refuses production credentials.
4. **[L1-5.4]** The recompile preserves every rule in `[L1-1]`–`[L1-4]` and
   `[L1-6]`–`[L1-7]`. Existing guest credentials, accepted poems, published links
   and archives are migrated or honored; no player data is invented, reset or
   silently dropped.
5. **[L1-5.5]** The web release feeds described by legacy `US-004`
   (`/changelog`, `/releases` and `/releases.xml`) are retired in the clean-room
   Worker. Release history lives in GitHub Releases.

## Retired: release administration (US-004)

The web release feeds this story described — `/changelog`, `/releases` and
`/releases.xml`, and the footer link to them — are retired
(`[L1-5.5]`). Those routes answer `404`. Release history lives in
[GitHub Releases](https://github.com/misty-step/linejam/releases).
