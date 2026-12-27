# [L1-1] Core nine-round pass-the-poem loop

1. **[L1-1.1]** Every game has exactly nine rounds with word counts
   `1, 2, 3, 4, 5, 4, 3, 2, 1`. There are no alternate shapes, modes or
   generated writers.
2. **[L1-1.2]** A game freezes its writers at start and creates exactly one poem
   per writer. Each round assigns each writer one line on one poem, and the
   room deals the poems. Everyone writes on every poem and follows every
   other writer before the reading circle. Across the eight passes, the number
   of replies to any two other writers differs by at most one. Nobody follows
   their own line. A game keeps its assignments through refresh or an update.
3. **[L1-1.3]** Round 1 shows no preceding line. Rounds 2–9 show only the
   immediately preceding line of the assigned poem — never earlier lines,
   never the unfinished poem.
4. **[L1-1.4]** A word is a nonempty whitespace-separated group. Punctuation
   attached to a word stays part of that word. Leading and trailing whitespace is
   ignored, and pasted tabs or newlines collapse to single spaces.
5. **[L1-1.5]** A line longer than 500 characters, or with a word count other than
   the round's target, is rejected with a visible reason. A submission for
   another writer's assignment, a future round or an ended game is rejected.
6. **[L1-1.6]** An accepted line is immutable. Retrying the same assignment
   returns the stored line instead of replacing it or adding a second line,
   including on the final round. A stale client settles against the stored text.
7. **[L1-1.7]** The next round begins only when every assigned line of the
   current round is accepted. No line is ever fabricated for an absent writer.
8. **[L1-1.8]** A game completes only when all nine lines of every poem are
   accepted; completion opens the reading circle (`[L1-3]`).
