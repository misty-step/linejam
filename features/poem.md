# Poem (US-002)

Nine rounds, the limited view, calm waiting, the reading circle.

- Rules: `shared/rules.ts` (`ROUND_WORDS`, `checkLine`, `poemForSeat`, `readerSeat`)
- Room: `src/room.ts` — `submit`, `assignmentFor`, `reveal`, `finishReading`, `circleView`, `endGame`, `toLobby`
- UI: `web/src/views.ts` (`writing`, `reading`, `recap`), drafts and submit in `web/src/main.ts`
- Passing with touch or a pointer lives in `web/src/flick.ts`. `web/src/sound.ts` plays local interaction cues from `web/src/feedback.ts`.
- Tests: `tests/faces/sound.test.ts`, `tests/worker/game.test.ts`, `tests/worker/room.test.ts`, `tests/faces/design.test.ts`
- Walkthrough: nine rounds → reading circle → recap → Play again; `rapid-submit` scenario
