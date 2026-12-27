# [L1-3] Writing, calm waiting and reading-circle reveal

<!-- prettier-ignore -->
1. **[L1-3.1]** The composer shows round progress (`n of 9`), the exact target word
   count, a live word count, and the preceding line when one exists (`[L1-1.3]`).
   Going over the target shows `Use N words` at once and disables the pass.
2. **[L1-3.2]** Submitting gives immediate pending feedback, then an acknowledgement
   only after the server accepts the line. Rejections and uncertain submits show
   recovery without losing the draft.
3. **[L1-3.3]** Waiting is a calm pause. It shows who has submitted without leaking
   any text, without ranking or ordering players by speed, and without hurrying
   anyone. Nothing is auto-submitted.
4. **[L1-3.4]** The writing pause is timer-free: there is no countdown, no hurry
   timer or fuse of any kind, no auto-submit and nothing that hurries a player.
   The round advances only by `[L1-1.7]`.
5. **[L1-3.5]** Each assigned reader opens their poem and reads it aloud.
   Everyone else sees who to listen to. No other person receives the poem,
   a preview or a replay in a room response, socket frame, archive, favorite,
   export or shared link during the reading circle.
6. **[L1-3.6]** Show the reader all nine lines together with write-time bylines.
   Let the reader set the pace. Only their explicit Done reading action puts
   away this poem and offers the next. The final reader also finishes explicitly.
7. **[L1-3.7]** A returning reader resumes their turn. If they are absent,
   an eligible writer can take over. There is one reader at a time, including
   after a takeover. Repeating an open or finish never advances a later turn.
8. **[L1-3.8]** Once the last reader finishes, writers get their private
   recap, archive, replay, hearts, print and optional sharing. Spectators
   never receive verse through the room. Play again and Back to lobby leave
   earlier poems intact.
9. **[L1-3.9]** Appreciation is poem-level only: a personal heart on a whole poem.
   There are no per-line reactions, per-line rankings or player leaderboards. The
   recap may highlight the most-hearted poem, with ties broken by poem order and
   nothing highlighted when there are no hearts. It appreciates poems; it never
   ranks players.
10. **[L1-3.10]** Submit state (`submitLine`) is scoped to one assignment,
    `(gameId, lineIndex)`. A line still settling from one round never blocks the
    next: under rapid concurrent submissions across a round transition, an Enter
    keypress on the next round's line is never dropped.
11. **[L1-3.11]** An action footer with no available action is not rendered. A
    signed-out reader of a shared poem sees the poem and its bylines only — no
    empty footer, rule or leftover spacing.
14. **[L1-3.14]** The first word starts a poem. Show the previous line and
    the new line as one continuous thought thereafter. Each new word fills
    a place in the line. Keep the writer in control of the pass. On receipt
    clearly distinguish a delivered line from an edit in progress.
15. **[L1-3.15]** The reader can enlarge their page during a performance
    without advancing the turn. Give the listener a quiet place to look up.

## Capability: Poem

### US-002 [live] Write nine lines and reveal the whole poems

When we play, I want the word-count shape and limited view to make a surprising
shared poem, with a clear reading circle at the end.

Criteria:

1. WHEN a round is assigned, THE SYSTEM SHALL show a writer only the
   preceding line and the word count for that round.
2. WHEN nine rounds complete, THE SYSTEM SHALL give one reader at a time
   their nine lines to read aloud.
3. IF a player reconnects mid-game, THEN THE SYSTEM SHALL restore their
   seat without duplicating a contribution.

Detailed acceptance:

- A game freezes its participating writers, creates one poem per participant,
  and assigns each writer one line on one poem per round. Assignments vary
  between rounds to pass poems between people, rather than letting a player
  select another person's contribution. The shape is always nine rounds and
  1–2–3–4–5–4–3–2–1 words, with no selectable alternate modes or generated writers.
- Round one has no preceding line. Later rounds expose only the immediately
  preceding line of the assigned poem, never its full unfinished history. The
  composer displays round progress, the target word count, the current count and
  clear submit/waiting feedback. Other writers' progress indicates who has
  submitted without revealing their text.
- Words are nonempty whitespace-separated groups: punctuation attached to a
  word is not another word. Leading/trailing whitespace is ignored, and pasted
  tabs or newlines collapse into spaces. A line longer than 500 characters or
  with the wrong word count is rejected. Another writer's assignment, a future
  round or an abandoned game cannot accept a new contribution.
- Accepted lines are immutable. Repeated submission of the same assignment
  returns the already stored line instead of replacing it or appending a second
  contribution. Submit state is scoped to one assignment (game, line index): a
  line still settling from one round never blocks the next round's submit, so
  an Enter on the next line during a round transition is sent at once, not
  dropped (`[L1-3.10]`). Waiting lasts until all assigned lines in that round exist;
  only then does the next round begin. A stale client must settle against the
  stored text, not label a different unsaved draft as accepted.
- Unsubmitted drafts survive refresh in the same browser session when storage
  is available. A temporary storage failure can retain a draft in memory for
  the same verified person, but is not durable recovery across browser closure.
  Drafts must not transfer to a newly signed-in or different guest identity.
- A late arrival may join an open room during writing, but watches the current
  game rather than gaining a retroactive assignment or blocking progress. They
  join normally in the next game. Spectators cannot submit, manage artifacts,
  reveal a private assigned poem or see unrevealed poem previews.
- Show the word-by-word fit while composing. A short drag returns. Give
  one soft click when a flick first crosses the send threshold. Release
  beyond it to send once. Either a tap or Enter still passes the line.
  Only a confirmed pass earns the flying heart, glints and pitched reply.
- The active reader can enlarge and restore the type on their own screen.
- During the reading circle only the active reader can see their nine lines
  and bylines. Listeners see the reader's name. Hold back every other poem,
  previous and next, from the room and archive until all readings finish.
  A present writer may take over an absent reader's turn. Repeated requests
  are harmless and the current reader alone can finish the turn.
- After all readers finish, the private writer recap offers replay, play again,
  back to lobby and exit. Current members can start another game from completion
  or return to the same invitation's lobby; the next game does not overwrite
  the prior poems. A host can explicitly end a stalled active game, returning
  the room to its lobby without presenting partial work as completed poems.
  Room closure is host-only and is refused while a game is active; closed
  invitations reject new arrivals. Fully abandoned sessions do not enter the
  complete-poem archive or public sharing surfaces.
- Help explains write, pass and read together, including the word-count pattern.
  Forms and game controls have accessible names and keyboard operation. Help
  traps focus, closes with Escape and returns focus to its opener; reading
  transitions announce the next reader. Phone layouts keep the composer,
  primary actions and scrollable content reachable with a virtual keyboard or
  enlarged text. Color mode can follow the system or an explicit light/dark
  choice. Reduced motion removes movement; nothing depends on it.
- Use quiet, varied tactile cues for gestures, selection, editing and results.
  Ignore disabled controls, background activity and held-key repeats. It waits for a trusted
  interaction rather than playing on page load. When audio wakes slowly, play
  the latest deliberate cue once. Muting or hiding the page cancels pending
  feedback. The mute setting persists and synchronizes across same-origin tabs.
  Reduced motion does not itself mute sound. Sound and visual celebration never
  substitute for visible success or error feedback.

No generated player lines, extra modes, competitive player rankings or fabricated
replacement lines for an absent writer. A completed browser journey and a
reconnected seat are separate observations, not implied by a lobby screenshot.

#### Abandoned games

- A game the host ends, or a writing game nobody touches for seven days, is
  abandoned: it never enters the archive, a recap or any share surface.
- Its partial lines are deleted seven days after it ended. A room nobody has
  touched for ninety days is removed, releasing its code.
- Cleanup runs from the room's own alarm, needs no external scheduler, and
  never blocks play.
