# Linejam — Design

## How to read this document

- This is the Active Design Folio: the present-tense statement of how Linejam
  looks, reads and moves. Every requirement carries a stable ID (`[D1-n]` for an
  area, `[D1-n.m]` for a testable rule inside it). Visual changes start here.
- [The game contract](../game.md) owns behaviour and rules; this document owns visual
  identity, typography, palette, color modes, cast emblems, motion and component
  craft (`[L1-7.1]`).
- The canonical files under `folio/assets/` are part of this document. Their
  exact bytes are pinned by
  [`folio/assets/checksums.json`](../../folio/assets/checksums.json). Where prose here
  and a canonical file disagree, the file wins.

## Changing the visual treatment

Pixel Pass supersedes Contemporary Warm Salon / Tactile Stationery and the
earlier lavender, DynaPuff and Nunito Sans studies. Change this contract,
Manaburn tokens, artwork and checksums together through a Folio change.
Keep the [interaction guarantees](../craft.md), action names, stored emblem
IDs, routes, room rules, accessible alternatives and every acceptance check
through a swap. Never make a design study a new game mode.

Open the originals before judging the result.

- The selected [Pixel Pass phone](https://linejam.mistystep.io/) is captured
  in `overmind look thing-06hav9m053sdo5ei`. Compare the gold raised key
  against the lavender deck below the cyan valley at phone size.
- In [Marmalade](https://marmalade.mistystep.io/), find Honkish by
  `overmind look ref-honkish-multiplayer-onboarding-presence-and-signature`
  ([original](https://benji.org/honkish), study 01). Watch how the border
  fills around the arriving friend. Judge whether someone glancing at the
  roster can spot the newcomer with sound off. Keep the three-second guest
  path free of signature gates, extra steps and competitive cues.

## [D1-1] Manaburn · Pixel Pass

- **[D1-1.1]** Use the selected Pixel Pass study. Two pixel creatures hold
  a scroll across a waterfall under a floating heart. High cliffs, tiny
  flowers, dithered sky and a chunky gold wordmark make the invitation.
  A lavender keyboard deck holds the controls.
- **[D1-1.2]** Let a writer's chosen creature travel into the game. Put
  the one incoming line under the landscape and the reply in a paired
  console. Leave the reading itself quiet with room for the words.
- **[D1-1.3]** End the welcome page below the first viewport with an
  illustrated valley, a different pair of creatures, the Misty Step credit
  and studio link, help, archive and a way back up. Keep play uncluttered.
- **[D1-1.4]** Give the 36-second trailer a pixel play key beside How to
  play. Below the entry deck, set the first three lines of the sweater poem
  against the film's midnight sky with the ringing laundromat. Open the film
  in a dark, quiet player with its own portrait and landscape compositions.
  Let the film's final gold key take the viewer back to the room controls.
  Keep the invitation flow and the game free of promotion.

## [D1-2] Canonical assets and checksum lock

- **[D1-2.1]** Keep the pixel wordmark, valley, cast and heart in
  `folio/assets`. Use the same artwork on screen and in saved prints.
- **[D1-2.2]** The manifest pins the artwork and tokens.
- **[D1-2.3]** Use the pixel heart for the pass handle and icon family.
  Derive favicon frames at 16 and 32, the opaque 180px Apple icon and the
  192px and 512px app icons. Keep the maskable mark inside the central 80%.
- **[D1-2.4]** Preserve the eight stored emblem IDs in order. They now
  display as Gilly, Turnip, Kindle, Wisp, Fang, Orbit, Boba and Morel.
  Give each its own raised key. A pressed gold key shows the selection.
- **[D1-2.5]** Generate CSS colors, fonts, radii and motion from tokens.json.
- **[D1-2.6]** Update SHA-256 checksums with a change to any canonical file.
  Verify each file before the build and at the served URL.

## [D1-3] Color

- **[D1-3.1]** Use the prototype's violet shell, pale lavender keys,
  deep indigo ink and cyan sky. Switch to a purple dusk valley, ink-blue
  console and warm white lettering in dark mode.
- **[D1-3.2]** Reserve buttery yellow for actions and selection. Pair it
  with dark lettering. Use pink for hearts and crisp outlines for depth.
- **[D1-3.3]** Meet AA contrast, 4.5:1 for ordinary text and 3:1 for large
  text and controls. Use clearly visible keyboard focus in both palettes.
- **[D1-3.4]** Start with the system mode. Persist explicit Light and Dark
  choices before first paint. System follows live OS changes.
- **[D1-3.5]** Keep the top bar opaque, compact and on a single line.

## [D1-4] Typography and space

- **[D1-4.1]** Pair Pixelify Sans headings and actions with Manaburn's
  Instrument Serif for poems, IBM Plex Sans for names and instructions
  and IBM Plex Mono for codes. Self-host WOFF2 files with OFL licenses.
  Every room code, word-count strip and numeric count uses the mono face;
  Pixelify Sans digits are easy to misread aloud. A digits-only face at the
  front of the sans and display stacks covers counts inside sentences.
- **[D1-4.2]** Use tactile key travel, stepped shadows and inset panels.
- **[D1-4.3]** Phones get one column. Wrap names and verse at 320px.
  Keep inputs at least 16px and interactive targets at least 44px square.
- **[D1-4.4]** Desktop places a wide landscape above the entry deck. Pair
  the scannable invitation with the roster, a valley scene with a single writing slip, and the reading order with the revealed poem.
- **[D1-4.5]** On a phone, keep Start game above the growing roster and
  the reader above the verse and Done reading after it. Keep the full order below it.
  Use left-aligned verse at least 20px with short bylines beside the line.
  Wrap bylines under long lines. Never shrink the verse to fit.

- **[D1-4.6]** During reading, use 32–40px desktop verse at normal scale.
  Offer larger type with a single toggle. Keep all lines in reading order.
- **[D1-4.7]** Print a pair of pixel creatures passing a scroll. The
  writer can try Dawn, Dusk and Midnight inks. Keep every verse and byline
  in the print even if that requires a longer sheet.

- **[D1-4.8]** On a phone, while the composer has focus and the viewport is
  short or touch-driven, hide the landscape so the line and Pass it on stay
  above the keyboard.

## [D1-5] Copy

- **[D1-5.1]** Identify the poetry game and its player count on the cover.
  Keep the game clear of narration. Use a short gesture hint for passing.
- **[D1-5.2]** Keep Pen name, Emblem, New room, Room code, Join, Share invite,
  Start game, Passed to you, Pass it on, Line passed, Read aloud,
  Done reading and Play again. Keep sharing disclosures at the point of action.

## [D1-6] Motion and sound

- **[D1-6.5]** The theme key is icon only, like its sound and menu neighbours.
  Its accessible name and tooltip state the current mode (System, Light or
  Dark). Each press stamps the new icon in on a brief gold key.
- **[D1-6.6]** A visitor on a shared poem or recap sees a title, one line on
  how Linejam works and Play Linejam before the verse.
- **[D1-6.1]** The pixel heart tracks a rightward flick and springs back on release
  below the threshold. Celebrate only a confirmed pass. The rhythm of
  nine rounds grows to five words and falls to one. Use a
  soft paper rustle and wooden impact. Give presses, choices, writing,
  corrections and releases their own near-field sound. Keep movement
  responsive, quiet and varied. Leave space for a real voice.
- **[D1-6.4]** The listener sees a name and an invitation to look up.
  The reader sees the verse with one clear way to finish below it. Keep
  all collecting and sharing controls out of the performance.
- **[D1-6.2]** Use tap, micro and screen timing from the tokens. Animate
  transform, opacity and color. Never block input. Keep idle animation in the landscape.
- **[D1-6.3]** Reduced motion keeps the complete static artwork with instant
  state changes or an opacity crossfade up to 120ms.

## [D1-7] Interaction details and acceptance bar

- **[D1-7.1]** Top bar, left to right: a single home button with the pixel
  heart at entry and the `Linejam` wordmark elsewhere, the active room code badge (mono) during lobby and game; then the
  theme toggle, the sound mute toggle (when audio cues are enabled) and one
  compact room options menu (How to play, Your poems, and Leave / End / Close,
  each with a confirmation that has a clear safe exit). Every icon-only control
  has an accessible name.
- **[D1-7.2]** The QR is a dynamic ISO/IEC 18004 code that always encodes the
  live room's actual join URL. It has a 4-module quiet zone and renders as
  dark ink modules on an opaque `#ffffff` plate in both modes.
- **[D1-7.3]** Each screen has exactly one invitation area. Code tap-to-copy and
  `Share invite` (native share with copy fallback) report success or failure at
  the action itself.
- **[D1-7.4]** Acceptance requires a headed Chrome run at `1440×900` and
  `390×844`, in Light, Dark and `prefers-reduced-motion: reduce`, that records:
  - `0` console, page and CSP errors;
  - `0` external font or asset requests;
  - `0px` horizontal overflow;
  - every touch target `>= 44×44px` and every input `>= 16px`;
  - a byte-exact SHA-256 match of every served canonical asset against
    `folio/assets/checksums.json`.
