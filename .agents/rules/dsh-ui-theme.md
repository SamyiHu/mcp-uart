# DSH Embedded UI Theme Rules

When styling UI mounted inside DSH (DeepSeek Harness) panels or floating windows:

1. **Do not trust `--dsw-alias-border-l1`, `--dsw-alias-border-l2`, or `--dsw-alias-bg-layer-2` directly for layout boundaries.**
   DSH's light theme sets these tokens to very low contrast (near-white layers and ~4-6% borders), which makes split panes, sidebars, column headers, and disabled controls look washed out or invisible compared to standalone browser rendering.
2. **Derive structural surfaces and borders from primary text + base surface via `color-mix`.**
   Inherit only `--dsw-alias-bg-base` / `--dsw-alias-bg-layer-1` and `--dsw-alias-label-primary` so light/dark host themes switch automatically, and compute sidebar tints, borders, and secondary inks via `color-mix(in srgb, var(--uart-text) X%, var(--uart-surface))`.
3. **Keep semantic accent colors independent from `--dsw-alias-brand-primary`.**
   DSH's monochrome theme sets `--dsw-alias-brand-primary` to dark charcoal/black, which turns primary CTAs and TX indicators muddy grey/black. Use dedicated semantic accents (`#2563eb` / `#3b82f6` for primary/TX, green for RX/online, red for errors).
4. **Avoid anchoring important hints in the bottom-right corner of full-height panels.**
   DSH overlays its own floating action/status widgets (such as `watch.open`) at the bottom-right of the workspace pane.
