# Maytide brand assets

Edit the [icon SVGs](icons/), [logos](logos/) and [theme tokens](tokens/tokens.json).
Do not edit the generated app icons, `tokens/tokens.css` or
`packages/core/src/theme/tokens.ts` by hand.

## Build and check

On macOS, run these commands from the repo root after `pnpm install`:

```sh
pnpm brand:build
pnpm brand:check
```

The [build script](../scripts/brand/build.mjs) uses `iconutil`, generates the
files below and writes the kit and ZIP to `output/branding/`. The check compares
fresh exports with the tracked files and checks contrast in both themes. It
does not change the working tree. Commit generated files with their sources.
App builds use the committed files.

| App      | Source in `icons/` | Output in the app's `assets/` |
| -------- | ------------------ | ----------------------------- |
| Mac      | `maytide.svg`      | `icon.icns`                   |
| Mac Beta | `maytide-beta.svg` | `icon-beta.icns`              |
| iOS      | `maytide.svg`      | `icon.png`                    |
| iOS Dev  | `maytide-dark.svg` | `icon-dev.png`                |

To preview the kit, run `python3 -m http.server 8765 --bind 127.0.0.1 --directory output/branding`
and open `http://127.0.0.1:8765/maytide-brand-kit/preview/`.

## Icons and logos

- The **24** stands for a full day, not today's date. Center it in Inter Bold and clip it to the ivory paper so the mint fold covers the lower right of the 4. Keep the blush backing continuous.
- Apply geometry changes to Beta's blue fold and the dark Dev icon too. Keep the strip between cutouts in the monochrome mark.
- Mac icons keep transparency. The iOS exporter uses named SVG shapes to fill an opaque square. Check the crop after edits. Let iOS mask the corners. An icon change needs a native build.
- Where an app shows its own logo, use the icon, never a calendar symbol: `maytide.svg` on the Mac, `icon.png` on iOS, rounded and with the soft shadow the opaque export drops (`SetupWelcome.tsx`).
- Choose a horizontal or stacked lockup by **background** (`light` or `dark`). Scale uniformly. Do not add strokes or rearrange the parts.
- The horizontal icon is 1.15 times the visible wordmark height. The gap is 0.33 times that height. Measure that height, and every center, from the top of the letters to the line they stand on: the “y” hangs below it and counts for neither. Align visible centers, ignoring shadows and padding. Use Inter SemiBold with its own kerning and −0.013 em tracking.
- Leave a quarter of the icon height clear around a lockup, or half the capital height around a wordmark. Start at 200 px wide for horizontal, 100 px for stacked, 90 px for a wordmark and 32 px for the icon. Check smaller sizes at actual scale.

## Interface

Use the semantic light and dark tokens, not the logo colors. Desktop and web
use [Tailwind utilities](tokens/tailwind.css). iOS uses `useTheme`. Reserve
plum for the identity. Use `primary` for actions.

On the Mac every action is a button with a shape: one `primary` fill per
surface, a `danger` or `warning` fill only for the answer that confirms a
removal or a loss, and every other action on the `control` face with a fine
edge. Only an underlined link inside a sentence, an icon button and a row of
a menu or list go without one. A field is `fill`, a tone off its ground, and
never has an edge. On iOS use semibold for standalone actions.

- Draw an item that belongs to a calendar in that calendar's tint (`eventTint` in core): its fill, or a bar or dot in its edge color on a neutral face. The `event-*` tokens are for items with no calendar, so a card that is always lilac looks off-brand beside the grid.
- Aim for at least 4.5:1 contrast for normal text and 3:1 for essential borders and for rings drawn in `focus`. Pair color with labels or another visible state cue.
- The Mac app draws keyboard focus as macOS does: 3 px around the control in the system's focus color, which follows the accent chosen in System Settings. Checkboxes take that accent too. One rule in the renderer's `App.css` covers every control, so do not give a control a ring of its own. The system's color is the system's own strength, so the 3:1 aim does not cover it. `focus` is the fallback, the website's ring and the ring around a chosen or highlighted item.
- Use [Inter](fonts/) with tabular numbers for dates and times. Keep its [license](fonts/LICENSE.txt) when redistributing it. See the tokens for type, spacing and radii.
- Keep frequent actions immediate. For occasional feedback, start with 120 ms for presses and 180 ms for popovers. Respect reduced motion.
