# [L1-6] CLI and MCP parity

1. **[L1-6.1]** Scripted players have a command-line interface and an MCP server
   covering guest bootstrap (MCP's `mint-guest` action), room creation and
   joining, room state, game start, assignment reads, line submission,
   completed-poem reads and favorites.
2. **[L1-6.2]** Both interfaces obey exactly the same identity, membership,
   word-count and privacy rules as the browser. There are no privileged
   automation shortcuts.
3. **[L1-6.3]** The CLI prints successful results as JSON on stdout and exits zero;
   rejections print a structured failure on stderr with empty stdout and a
   nonzero exit. Minted guest credentials go to stderr and are never part of
   shareable output.
4. **[L1-6.4]** MCP supports initialization, tool discovery and calls. A rejected
   game action is a tool error; a malformed request is a protocol error.
   Discovery alone creates nothing.
