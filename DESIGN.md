# Linejam — Design

## How to read this document

- This is the Active Design Folio: the present-tense statement of how Linejam
  looks, reads and moves. Every requirement carries a stable ID (`[D1-n]` for an
  area, `[D1-n.m]` for a testable rule inside it). Visual changes start here.
- [`PRODUCT.md`](PRODUCT.md) owns behaviour and rules; this document owns visual
  identity, typography, palette, color modes, cast emblems, motion and component
  craft (`PRODUCT.md` `[L1-7.1]`).
- The canonical files under `folio/assets/` are part of this document. Their
  exact bytes are pinned by
  [`folio/assets/checksums.json`](folio/assets/checksums.json). Where prose here
  and a canonical file disagree, the file wins.

## [D1-1] Paper Parade

- **[D1-1.1]** The invitation is a printed party game. A running envelope
  carries a pencil across butter paper. Cobalt linework, tomato ink, halftone
  dots, uncoated stock and slightly misaligned tickets make it feel hand printed.
  At night use deep blue paper, warm cream lettering and coral ink.
- **[D1-1.2]** The courier welcomes people, the pencil leaves room to write,
  and the folded envelope acknowledges the pass. Save confetti for the reveal.
  Let each poem be the loudest thing on its page.
- **[D1-1.3]** Give a single airmail sheet a hard offset print edge, dashed
  fold lines and diagonal two-ink stripes. Give the primary action a short
  printed edge. Only floating menus and dialogs get soft shadows. Avoid glows,
  glossy effects, nesting cards and emoji decoration.

## [D1-2] Canonical assets and checksum lock

- **[D1-2.1]** Source artwork lives in `folio/assets`. Use the exact SVGs of
  the four moments, `paper-cover`, `paper-write`, `paper-pass` and
  `paper-reveal`. Each image is decorative. The wordmark is a playful,
  tilted two-ink Linejam! in Lilita One.
- **[D1-2.2]** The manifest pins artwork, the mark, eight emblems and tokens.
- **[D1-2.3]** The envelope mark sits beside the home link. Rasterize the same
  mark in cobalt on butter for favicon frames at 16 and 32, the opaque 180px
  Apple icon and the 192px and 512px app icons. Keep the maskable mark inside
  the central 80% of its opaque 512px canvas.
- **[D1-2.4]** Keep all eight named cast emblems and their exact geometry.
  Use ink outlines for the picker and an unmistakable selected stamp.
- **[D1-2.5]** Generate CSS colors, fonts, radii and motion from tokens.json.
- **[D1-2.6]** Update SHA-256 checksums with a change to any canonical file.
  Verify each file before the build and at the served URL.

## [D1-3] Color

- **[D1-3.1]** Both palettes live in tokens.json. In light mode use #fff0c6
  paper, #fff9e8 slips, #1739ac ink and #f34029 print accents. In dark mode
  use #111f50 paper, #192e68 slips, #fff4cb ink and #ff8464 print accents.
- **[D1-3.2]** Ink carries text and primary actions. Use strong red for small
  print and hearts, and reserve the bright second ink for decoration.
- **[D1-3.3]** Meet AA contrast, 4.5:1 for ordinary text and 3:1 for large
  text and controls. Use clearly visible keyboard focus in both palettes.
- **[D1-3.4]** Start with the system mode. Persist explicit Light and Dark
  choices before first paint. System follows live OS changes.
- **[D1-3.5]** Keep the top bar opaque, compact and on a single line.

## [D1-4] Typography and space

- **[D1-4.1]** Serve Lilita One for the wordmark and invitation, Fraunces
  for the lines of the poem and DM Sans for controls, bylines and tabular
  counts. Self-host each WOFF2 with its OFL license and swap on load.
- **[D1-4.2]** Use small radii on slips, controls and tickets. Separate the
  invitation and verse with rules and generous space.
- **[D1-4.3]** Phones get one column. Wrap names and verse at 320px.
  Keep inputs at least 16px and interactive targets at least 44px square.
- **[D1-4.4]** Desktop spreads pair the welcome illustration with entry,
  the scannable invitation with the roster, the courier or pencil with a
  single writing slip, and the reading order with the revealed poem.
- **[D1-4.5]** On a phone, keep Start game above the growing roster and
  the reader above the verse and Done reading after it. Keep the full order below it.
  Use left-aligned verse at least 20px with short bylines beside the line.
  Wrap bylines under long lines. Never shrink the verse to fit.

## [D1-5] Copy

- **[D1-5.1]** Let the invitation explain writing and reading in a sentence.
  Keep the game clear of narration. Use a short optional gesture hint.
- **[D1-5.2]** Keep Pen name, Emblem, New room, Room code, Join, Share invite,
  Start game, Passed to you, Pass it on, Line passed, Read aloud,
  Done reading and Play again. Keep sharing disclosures at the point of action.

## [D1-6] Motion and sound

- **[D1-6.1]** The arrow follows the finger. A sent slip folds away.
  Tilt the nine numbered tickets and fill them as each line lands. Use a
  soft paper rustle and wooden impact. Give presses, choices, writing,
  corrections and releases their own near-field sound. Keep movement
  responsive, quiet and varied. Leave space for a real voice.
- **[D1-6.4]** The listener sees a name and an invitation to look up.
  The reader sees the verse with one clear way to finish below it. Keep
  all collecting and sharing controls out of the performance.
- **[D1-6.2]** Use tap, micro and screen timing from the tokens. Animate
  transform, opacity and color. Never block input or loop motion at rest.
- **[D1-6.3]** Reduced motion keeps the complete static artwork with instant
  state changes or an opacity crossfade up to 120ms.

## [D1-7] Interaction details and acceptance bar

- **[D1-7.1]** Top bar, left to right: the brand mark with `Linejam` as one home
  button; the active room code badge (mono) during lobby and game; then the
  theme toggle, the sound mute toggle (when audio cues are enabled) and one
  compact room options menu (How to play, Your poems, and Leave / End / Close,
  each with a confirmation that has a clear safe exit). Every icon-only control
  has an accessible name.
- **[D1-7.2]** The QR is a dynamic ISO/IEC 18004 code that always encodes the
  live room's actual join URL. It has a 4-module quiet zone and renders as
  `#1739ac` modules on an opaque `#ffffff` plate in both modes.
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
