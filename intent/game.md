# A game for friends in the same room

1. Linejam ([linejam.mistystep.io](https://linejam.mistystep.io/)) is a phone-first pass-the-poem party game for two to eight friends together in the same room: each person writes one line while seeing only the line before it, then each reader performs a poem aloud while everyone else listens. It needs no install and no account, and it has no ads, no AI-generated lines and no competitive player rankings.
2. Parlor draws each invitation code, settles host succession and freezes the writers for each new game. Linejam keeps its own private poem delivery, reading order, guest sessions and archive. On a supported phone the screen can stay awake while writing and reading. Leaving the game releases it. Playing never depends on that capability.
3. Phaedrus's family and friends can make something funny and surprising together, with no account setup getting in the way of a party. Nine rounds use 1, 2, 3, 4, 5, 4, 3, 2, 1 words. A room can host repeated games. A pen name and emblem identify someone to the room, not to an account system.
4. Keep every contribution human. No hidden thread, feeds, social-network expansion, generated writers, pressure or player rankings.

## Reading the Active Folio

Each numbered promise has a permanent file stem and number. Keep the original
L1, D1, V and US identifiers when editing. The numbered rules own behavior,
including where older acceptance text describes a legacy runtime. Detailed
observable criteria follow the rules in the same domain. Owner decisions are
ratified. See [architecture](../docs/architecture.md) for implementation boundaries. Work starts with current requests. Powder tracks priorities, questions
and decisions in flight and Kanban tracks active work.

- [Identity](identity.md) governs framing. [Pixel Pass](design/DESIGN.md) and
  [the checksum manifest](../folio/assets/checksums.json) own the look.
- [Guest party · US-001](rooms.md) covers invitations, starting, returning and
  handoff. See [optional sign-in](optional-player-accounts.md) and
  [account continuity](better-auth-account-persistence.md).
- [Rounds](rounds.md) and [reading · US-002](reading.md) cover writing and
  performance. [Craft](craft.md), [theme controls](clean-icon-only-theme-switcher.md)
  and [phone ergonomics](night-shift-hardening-and-craft.md) apply throughout.
- [Keep and share · US-003](archive.md) covers the private archive and publication.
  [Player policies](legal-privacy-and-terms.md) explain the contract to visitors.
- [Runtime and retired US-004](runtime.md), [scripted players](scripted-players.md),
  [HTTP discovery](http.md), [observability](observability.md) and
  [verification](verification.md) describe delivery and proof.

`live` means implemented in the current product and verified locally by
`pnpm verify` ([testing](../docs/testing.md)); it is not a claim about any
production deployment. The three stable story IDs describe end-to-end
journeys. The [feature map](../features/README.md) locates implementations.

## Vocabulary

- **Room:** a gathering with one invitation code; it can host repeated games.
- **Game:** one complete nine-round session in a room.
- **Poem:** nine accepted lines joined by the game's assignments.
- **Writer:** a player frozen into the current game when it starts.
- **Spectator:** a room member who arrived after the game started.
- **Pen name and emblem:** how a person appears to the room (the emblem is the
  player's avatar); never a credential.
- **Reading circle:** one person reading aloud at a time. Only that reader sees the verse.

## Not Linejam

- No required accounts, ads, social-network identity or growth mechanics.
- No AI-generated or fabricated lines, extra game modes or ornamental prompts.
- No competitive player rankings, leaderboards, per-line rankings, scores,
  streaks, countdowns or hurry pressure.
- No web release feeds: legacy `US-004` (`/changelog`, `/releases`,
  `/releases.xml`) is retired in the clean-room Worker; release history lives in
  GitHub Releases.
- No second runtime: no Next.js, OpenNext, Convex, Rust/WASM or Dagger
  multi-runtime layer alongside the Worker.
- No hidden poem text in spectator views, metadata, images or previews.
