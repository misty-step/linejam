# Linejam — Night Shift Legibility, Shared-Poem Growth & Mobile Keyboard Craft

## Why

Dark Phaedrus rated Linejam `7.5/10` — praising its living pixel Day/Dusk world, one-screen room start, honest turn state, tactile motion, and keepsake print maker — and identified four high-leverage fixes: Pixelify Sans mangles digits in room codes and round counters, shared poem pages (`/poems/...`) are dead ends with no Play CTA, the soft keyboard viewport likely hides `"Pass it on"`, and over-word-count lines wait until submit click to warn.

## Pure User Outcomes

1. **Crisp monospace digits & room codes:**
   - Render ALL room codes (e.g. `28FY`), round progress strips (`1-2-3-4-5-4-3-2-1`), and numeric counts in the clean monospace face so `2`, `5`, `8`, and `Z` are never ambiguous when read aloud or retyped.
2. **Shared poems invite visitors to play:**
   - Every shared poem view (`/poems/...`) displays a crisp title, a 1-line explanation of Linejam, and a prominent **`Play Linejam`** button (matching the trailer CTA) so viral poem shares become live acquisition loops.
3. **Writing button visible above phone keyboards:**
   - On compact viewports (`390×500` keyboard simulation), collapse or shrink the decorative scene art while the writing input is focused so `"Pass it on"` remains completely visible and usable without manual hunting.
4. **Immediate over-count validation & small state clarity:**
   - As soon as a writer exceeds 1 word (`2/1`), show `"Use 1 word"` immediately and visibly restyle/disable submit rather than waiting for a failed click.
   - Make the theme toggle feedback unmistakable on first tap (clearly indicate current `System` / `Light` / `Dark` state).
   - Remove the empty navy strip under the waiting-card artwork, and clearly state whether thread reveals are local (`"Only on your screen"`) or synced.
5. **Visual & version hygiene:**
   - Preserve living pixel Day (Light) and Dusk (Dark) OS `prefers-color-scheme` parity, zero horizontal overflow, `≥44px` tap targets, canonical `IDENTITY.md`, and honest `v0` SemVer (`v0.31.x`).

## Done Means Seen

Verified independently in a fresh browser across `1440×900`, `390×844`, and `390×500` in both OS Light and Dark themes: room codes and round numbers render in crisp monospace, shared poems include a clear `Play Linejam` button, `"Pass it on"` stays fully visible at `390×500` with textarea focused, typing 2 words shows `"Use 1 word"` immediately, and zero console/page errors occur.
