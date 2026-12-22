# Clean Icon-Only Theme Switcher

## Why

Linejam's top bar feels cleanest when its utility controls share a consistent, uncluttered icon language. Stacking visible theme-name text underneath the theme icon breaks the visual rhythm of the header.

## User Outcomes

1. **Crisp icon-only theme toggle:**
   - Display the theme switcher in the header as a clean icon-only button showing the current mode icon (`System`, `Light`, or `Dark`), aligned harmoniously with the neighboring sound and menu icon controls.
   - Keep the button compact and balanced without visible text stacked underneath the icon.

2. **Clear accessibility and immediate feedback:**
   - Provide a clear accessible label (`aria-label`) and native tooltip (`title`) stating the current theme mode, preserve a comfortable `≥44px` tap target and visible keyboard focus state, and give immediate unmistakable visual feedback when cycling between `System`, `Light`, and `Dark`.

3. **Preserve craft & universal standards:**
   - Keep Linejam's living pixel Day (Light) and Dusk (Dark) world reacting live to OS `prefers-color-scheme`, crisp monospace room codes and counters, a signature footer spelling out `"Terms of Service"`, and honest `v0` SemVer (`v0.31.x`).

## Verification

- Independent fresh-context blind review inspects the header and theme cycling on desktop (`1440×900`) and mobile (`390×844`) in both Light and Dark themes, confirming a clean icon-only toggle with working tooltip/accessible label and zero regressions before shipping live to `https://linejam.mistystep.io`.
