# [L1-7] Craft, zero narrator copy, universal subtle motion and accessibility

1. **[L1-7.1]** The locked visual identity is **Manaburn · Pixel Pass**. [`DESIGN.md`](design/DESIGN.md) owns it — typography, palette, color
   modes, cast emblems, motion and component craft — together with the canonical
   files under `folio/assets/`, whose exact bytes are pinned by the SHA-256
   manifest [`folio/assets/checksums.json`](../folio/assets/checksums.json).
2. **[L1-7.2]** Every string passes the **Delete Test** (removing it loses nothing
   the player needs) and the **Self-Reference Test** (it never narrates the
   interface or explains an obvious mechanic). Forbidden patterns include
   "the only line you get to see", "click below to…", and subtitles that
   paraphrase their heading.
3. **[L1-7.3]** Every action, loading, waiting and error state, and screen
   transition moves deliberately using the single motion token set in
   `DESIGN.md` `[D1-6]` (`90ms` tap, `160ms` micro feedback, `220ms` screens),
   animating only `transform`, `opacity` and color, and never delays input.
4. **[L1-7.4]** Under `prefers-reduced-motion: reduce`, every motion has a complete
   static or crossfade fallback, and no information depends on motion.
5. **[L1-7.5]** Layouts are phone-first and fully usable at `320px` and `390px`
   wide, with the virtual keyboard open and at `200%` text, with `0px`
   horizontal overflow.
6. **[L1-7.6]** Touch targets are at least `44px`; input text is at least `16px`.
7. **[L1-7.7]** Every flow is operable by keyboard and screen reader. Icon-only
   controls have accessible names, dialogs trap and return focus, and Escape
   closes them.
8. **[L1-7.8]** Light, Dark and System color modes are available; System follows the
   OS and the explicit choice persists.
9. **[L1-7.9]** Give deliberate gestures and confirmed results small tactile
   sounds. Keys, paper and softly pitched pixel notes have distinct textures and slight
   natural variation. Sound follows a hand, never plays the poem or fills
   a silence. No typing recital, remote chatter, background or duplicate cues.
   A persistent mute works across tabs. Never depend on audio to play.
10. **[L1-7.10]** A writer can tap Pass it on, press Enter or flick the heart
    right to send the same line. A short drag returns the slip to rest. Only a
    confirmed pass sends the heart across the screen and sounds its note.
11. **[L1-7.11]** A saved print carries the Pixel Pass illustration, all nine lines
    and the names as written. Writers can choose a colorway and inspect the
    actual print before saving. No publication or account details.
