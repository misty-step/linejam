# [L1-2] Guest-first entry, rooms, invitations and presence

1. **[L1-2.1]** A person enters with a pen name and a chosen cast emblem (their
   avatar, one of the eight in `DESIGN.md` `[D1-2]`); no account is required. Pen
   names are trimmed and must be nonblank. A random supported emblem is
   preselected and can be changed before submitting. Duplicate emblems are
   allowed.
2. **[L1-2.2]** The roster shows each player's pen name and emblem, marks the
   host distinctly, and never relies on the emblem alone to tell people apart.
3. **[L1-2.3]** Guest identity is a signed server-issued credential. It survives
   refresh and reconnect while the browser session remains valid. Session setup
   or renewal failure shows recovery instead of silently creating a different
   writer.
4. **[L1-2.4]** Unsubmitted drafts survive refresh in the same browser session and
   are scoped to the verified identity that wrote them; they never transfer to a
   different guest or a newly signed-in account.
5. **[L1-2.5]** Accounts are optional. When accounts are connected, signing in
   links the guest's history, room seats and host authority to the account
   without duplicating anything. When accounts are not connected, account pages
   say so instead of pretending sign-in works, and guests can still play.
6. **[L1-2.6]** A room code is 4 characters drawn from the alphabet
   `23456789ABCDEFGHJKLMNPQRSTUVWXYZ` (no `0`, `1`, `O` or `I`). Typed codes are
   uppercased and stripped of separators.
7. **[L1-2.7]** The invitation offers tap-to-copy on the code, a shareable join
   link, and a scannable high-contrast QR
   code with a proper quiet zone. The join link prefills the code, never the
   pen name. An invited player can join by pressing Enter after their name.
   Only home offers room creation. On phones, a growing roster never pushes
   Start game down. Mobile browsers use native sharing when available.
   Desktop browsers, including touch devices, copy the link. Copy or share
   failure offers retry and never claims success.
8. **[L1-2.8]** Each screen has exactly one invitation area. An invitation admits
   people to the room; it never publishes a poem.
9. **[L1-2.9]** Room capacity is 8. Unknown, closed or full rooms return a visible
   error instead of a phantom seat; a ninth person is refused. Rejoining with the
   same verified identity reuses the seat.
10. **[L1-2.10]** Only the host can start a game, and only with at least 2 present
    players. With one player the start control says another is needed;
    non-hosts see that they are waiting for the host.
11. **[L1-2.11]** Concurrent start attempts never create overlapping games.
12. **[L1-2.12]** A late arrival joins an active game cleanly as a spectator: no
    retroactive assignment, no effect on round progress. They write normally in
    the next game. Spectators never receive hidden poem text and never see reveal,
    submit or artifact controls.
13. **[L1-2.13]** Presence distinguishes writing, submitted, reconnecting and away.
    A temporary disconnect never creates a second seat.
14. **[L1-2.14]** When the host leaves, the room passes host authority to a present
    player. A returning former host does not take authority back by refreshing.
15. **[L1-2.15]** The host can end a stalled game, which returns everyone to the
    lobby without publishing or archiving partial poems. The host can close an
    idle room; closing is refused while a game is active, and a closed room
    rejects new arrivals. Each destructive action asks for confirmation with a
    clear safe exit.
16. **[L1-2.5a]** Visitors can watch the Linejam trailer from home or follow a
    direct link to the illustrated scene at `/#trailer`. Fetch video
    only on request. Respect mute, offer captions and let people return to
    their entry with their name and emblem intact.
17. **[L1-2.5b]** A signed-in account page shows the player's own tally: games
    finished, poems kept and poems hearted. It is personal, never a ranking.
    An active player stays signed in; the session renews as they use Linejam.

## Capability: Guest party

### US-001 [live] Start and join a room without an account

When friends gather, I want an invitation they can open on their phones without
signing up, so everyone can join the same writing session.

Criteria:

1. WHEN a host creates a room, THE SYSTEM SHALL issue a join code and a
   guest session that survives refresh. Existing four-character invitations
   still work. A code collision cannot overwrite an existing room.
   An absent host hands authority to the oldest present seat. Long-lived
   rooms with seat gaps still freeze two to eight writers in a rematch.
   On devices offering a screen wake lock, keep the visible game awake
   for writing and reading and release it on exit or completion.
2. WHEN a guest presents a valid guest token for an open room, THE SYSTEM
   SHALL join them without an account.
3. IF the account service is unavailable, THEN THE SYSTEM SHALL still admit guests.

Detailed acceptance:

- Home offers starting a room and joining one. Entry requires a nonblank pen
  name and offers the eight cast emblems. A fresh entry starts with a random
  emblem selected; players can change it before submitting. Names are trimmed,
  and the room roster shows each player's chosen name and emblem, marking the
  host separately. A new room begins in its lobby.
- An invitation has a four-character code, a copy-code action, a shareable join
  link and a scannable QR code. Following the link prefills the join code, not
  the person's pen name. Only ASCII letters and digits contribute to a code.
  Strip other characters before uppercasing so `ß23` cannot become `SS23`.
  Malformed URL escapes invalidate the code. Copy/share failure offers retry
  without claiming success.
  An invitation admits people; it does not publish any poems.
- Join requires a code and pen name. Unknown, closed or full rooms give a visible
  error rather than a phantom seat; capacity is eight. Rejoining with the same
  verified identity reuses the seat instead of duplicating it. A different
  browser session is a different guest, even if it uses the same pen name.
- The lobby shows the roster and player count out of eight. The host can start
  the first game with at least two eligible, present players. With one player
  the start control explains that another is needed; non-hosts wait for the
  host. Concurrent start attempts must not create overlapping games.
- Account creation is optional. Guests retain their identity through refresh
  while their browser session remains valid. Session setup or renewal failure
  shows recovery rather than silently creating an unrelated writer. During an
  identity transition, writing waits for verification of the returning person.
- Where accounts are connected, sign-in and sign-up are available. Successful
  sign-in transfers owned guest history and room participation to the account,
  including prior contributions and host authority, without duplicating them.
  A fresh guest with no history can also finish sign-in. Failed transfer offers
  retry or return home, not false completion. Profile distinguishes guest from
  signed-in status, supports sign-out, and explains cross-device access.
  In an account-free local game, account pages explain that accounts are not
  connected rather than pretending sign-in works.
- Connection and presence status distinguish waiting, reconnecting and away
  players. A temporary disconnect does not create another seat. Host succession
  preserves a usable room when the host is absent; returning does not reclaim
  authority from the newly selected host merely by refreshing. A non-host can
  leave the lobby; leaving the page is not the same as closing the room.
- Scripted players have command-line and MCP interfaces for room creation,
  joining and state; game start, assignment and line submission; completed-poem
  reads; and favorite toggling/listing. They obey the same identity, membership,
  word-count and privacy rules, not privileged automation rules. Command-line
  creation/join can mint a guest identity; MCP offers a separate mint-guest action
  and requires that identity on other calls. Subsequent actions reuse the same
  identity. The command line prints successful results as JSON on stdout with
  exit zero; rejected joins
  produce a structured failure on stderr, empty stdout and a nonzero exit.
  Implicitly minted credentials are reported separately on stderr and must not
  be treated as shareable game output. MCP supports initialization, tool discovery
  and calls; application rejection is a tool error, not a successful game action,
  while malformed requests use protocol errors. Discovery alone creates no room
  and proves no rendered player experience.

No required accounts, ads or social-network identity. A room code or a pen name
alone never authorizes private reads or another person's actions.

## Party-scale recovery

As friends on phones, we can keep our seats and drafts while a browser reloads,
disconnects, or sleeps. Waking restores current state before accepting more work.
Ten concurrent eight-person rooms obey the same admission, assignment, immutable
line, host-succession and privacy rules as a single room. A late eighth arrival
watches the current seven-writer game and participates in the next game. An
absent host can return as a writer without taking authority back from the
successor. A ninth person is refused, not given an invisible seat. Browser
freeze/offline emulation is recovery evidence, not physical-phone qualification.
