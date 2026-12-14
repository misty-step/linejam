---
name: linejam-cli
description: Use Linejam's CLI or MCP server for scripted play or API acceptance. Use a browser for UI claims.
---

# Linejam CLI / MCP

The CLI and MCP clients share the browser's Worker API via `cli/client.ts`.

```bash
export LINEJAM_URL=http://127.0.0.1:8787   # start it with `pnpm dev`
pnpm cli --help
pnpm cli room create Ada
pnpm mcp                                   # stdio MCP server
```

Check `LINEJAM_URL` before writing. Use local `pnpm dev` freely. Remote writes
need explicit authority for the operation and target, including production.

Use `LINEJAM_GUEST_TOKEN` for credentials. Keep private verse, assignments
and tokens out of shared logs and messages. `room create`, `room join` and
`guest mint` report minted tokens on stderr only.

When `game.circle.canReveal` allows it, `game reveal` or `linejam_reveal_poem`
opens a poem privately. Once the reader finishes speaking, send
`game finish-reading` or `linejam_finish_reading` with the same poem ID,
including on the final turn. See `docs/agent-faces.md` for all commands.
