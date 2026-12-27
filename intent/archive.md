# [L1-4] Private archive and explicit, reversible sharing

1. **[L1-4.1]** Completed poems are private by default and readable only by their
   participants. A room code, pen name, poem identifier or inactive share URL
   alone never authorizes a private read or another person's action.
2. **[L1-4.2]** The archive lists completed poems the current person wrote on, with
   loading, empty and recovery states, favorites first and then newest. Ended or
   abandoned games never appear in the archive, recaps or any share surface.
   A temporary load failure offers retry. Only an unavailable poem or recap
   gets a not-found page.
3. **[L1-4.3]** Saving a favorite, copying text and exporting an image are private
   actions that never change public visibility.
4. **[L1-4.4]** Publishing a share link is a separate, explicit action available
   only after the last reading. The control discloses
   `"Anyone with this link can read this poem"` before publication.
5. **[L1-4.5]** A share link becomes public only after the copy or native share
   completes; cancellation, clipboard failure or a 30-second timeout leaves it
   inactive, and a late completion cannot override a newer one.
6. **[L1-4.6]** Sharing is reversible. The owner can revoke a link and share again
   later. Revocation stops future reads; it cannot recall copies already taken.
7. **[L1-4.7]** Public pages, link previews and social images apply the same access
   decision as the poem itself; a private poem resolves to a not-found page and
   never leaks a line through metadata.
8. **[L1-4.8]** Publishing a full-session recap is its own explicit choice, offered
   only after the last reading, and is independent of per-poem links.
9. **[L1-4.9]** Retention is bounded: private completed work becomes eligible for
   cleanup after 90 days and abandoned work after 7 days; public or favorited
   poems are protected while that protection applies, with a 30-day grace period
   after it is removed.
10. **[L1-4.10]** Product measurement is anonymous. Analytics and error reports never
    contain names, emails, account IDs, guest credentials, room codes, poem text,
    query strings or location enrichment, and an unavailable analytics or error
    sink never blocks play.

## Capability: Keep and share

### US-003 [live] Save privately and publish on purpose

When a poem is done, I want to keep or export it privately, and deliberately
choose whether people outside the game can read a poem or a session recap.

Criteria:

1. WHEN a player saves a poem, THE SYSTEM SHALL keep the text private to
   authorized viewers.
2. WHEN a player publishes, THE SYSTEM SHALL issue a reversible public
   link.
3. IF a spectator has no authorization, THEN THE SYSTEM SHALL not leak
   unpublished poem text.

Detailed acceptance:

- The archive lists completed poems the current person contributed to. It has
  loading, empty and recovery states, each poem's first line, date, writers and
  a personal favorite control. Favorites sort first, then newest poems within
  each group. The list is a bounded window, not a promise of unlimited lifetime
  history. Partial or abandoned sessions must not masquerade as poems.
- A writer can inspect and save a complete, locally rendered print in one
  of three inks. It contains the accepted text and exact bylines, with no
  share token or room information.
- Opening an owned completed poem shows its full text and per-line bylines.
  A line keeps the pen name used when written, even if its author chooses
  another name in a later room. Public and archive bylines do not disclose
  durable account identifiers. Guests' private history belongs to that browser
  identity until an authorized account transfer.
- A heart saves a personal favorite without publishing. Participants can favorite
  private completed poems; another reader can favorite an explicitly public
  completed poem. Toggling again removes the favorite. If publication is revoked,
  an outsider's favorite no longer exposes text, but can still be removed.
  The room recap shows a live room-favorite poem and heart count; ties use poem
  order, and no favorite is crowned when there are no hearts. This is appreciation
  of poems, not a ranking of players.
- Copying poem text and saving its image are local exports, not publication.
  Private image export requires participant access. Saving or exporting alone
  must not change public visibility. A person who downloads or copies an artifact
  can retain that copy outside Linejam.
- A poem is private by default, including older poems with no publication choice.
  Share controls disclose that anyone with the link can read it. A participant
  can share only a completed poem after the last reading. A fresh poem-share attempt issues
  an unpredictable pending link, which exposes no text before successful copy
  or native-share completion. Cancellation, clipboard failure or timeout leaves
  that attempt inactive. Pending attempts expire after 30 seconds; late or stale
  completions cannot cancel or replace a newer successful attempt.
- A successful poem share enables public access. The owner can revoke access
  and later share again. An unknown, expired or inactive supplied share link
  never falls back to some other public link's authorization. Public page text,
  previews and social images apply the same access decision; a private artifact
  uses a not-found fallback rather than leaking a first line through metadata.
  Revocation stops future service reads, not already fetched copies or caches.
- A full-session recap lists its poems, readers, poet count and replay controls.
  Public recap sharing is a separate explicit choice available only after all
  readers have finished. It publishes the complete recap to anyone with its link;
  it does not require enabling each poem's individual share link. Revoking the
  recap does not implicitly revoke an independently published poem, or vice versa.
  Like a poem link, a recap link becomes public only after the copy or native
  share completes.
- Private completed poems become eligible for cleanup after 90 days, abandoned
  work after seven days. Public or favorited poems remain protected while that
  protection applies; removing protection starts a 30-day grace period.
  Eligibility is not a guaranteed deletion instant: deletion runs only where
  an operator has enabled it, and otherwise the sweep only reports.

A shared poem or recap opens with a title, a one-line explanation of the game
and a Play Linejam link to the start screen (`[D1-6.6]`). A signed-out reader
sees the poem and its bylines without an empty action footer, rule or extra
spacing below the verse (`[L1-3.11]`).

A malformed URL escape in a poem or recap ID shows “Page not found” (404)
without looking up the poem or recap, even when the link includes a share token.

No hidden unpublished text in spectator responses, metadata, images or previews.
Knowing a room code, poem identifier or inactive share URL is not permission.
