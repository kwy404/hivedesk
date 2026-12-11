# The hivedesk site: design note

The app keeps its own design (DESIGN.md next to this file). The website has its own art direction.

**Since 1.5.0 the site follows the app's serious look** (the owner asked for a more serious, premium
and professional product everywhere): neutral white or graphite surfaces, one indigo accent (`#4a56d4`
light, `#7c8cff` dark), the system font stack (no web fonts are loaded, so nothing is fetched from a font
host), small radii, flat buttons, no bees or pollen on the cover and no idle loops. The arcology drawing
stays as a quiet line art in greys with the accent. The tokens live at the top of `docs/assets/arcology.css`
and the overrides in its last section; the notes below describe the original 1.0 direction.

## Direction

A solarpunk hive arcology, painted like the cover of a 1970s science fiction paperback. Every
machine is a hexagonal glasshouse tower on a floating garden island under a banded sun disc. The
agents are small solar bee gliders that ride task cables from island to island. Each section is a
greenhouse pane: a frame with brass mullions, hex rivets in the corners and a numbered plate.
Skies are stippled gradients in horizontal bands, like a printed paperback cover.

## Type

* Display: **Unbounded** (wide, rounded geometry, the paperback title face). Headings only.
* Text: **Golos Text** (Latin and Cyrillic). CJK pages fall back to the system face.
* Mono: **Red Hat Mono** for commands, words, numbers in the demos.
* Google Fonts with `display=swap` and preconnect. One huge H1, distinct H2, `text-wrap: balance`.

## Palette

| Role | Light (daytime arcology) | Dark (arcology at night) |
| --- | --- | --- |
| Paper | pollen cream `#f6eedb` | night soil `#0b110f` |
| Pane | `#fffaf0` | `#121a17` |
| Ink | hive ink `#1c1a15` | `#efe8d8` |
| Honey (action, focus) | `#e8961a`, text `#9a5a00` | lit windows `#ffb43d` |
| Chlorophyll | `#2f7d4a` | `#7fd39a` |
| Glasshouse teal | `#1d8582` | cable light `#5fd3c8` |
| Dusk plum | `#6a2f55` | `#d58ab8` |

Light is first class: a daytime cover, cream sky bands, warm sun. Dark is the same scene at night:
the sun becomes a moon disc, the windows are lit honey, the cables glow teal.

## Grid and layout

* 12 columns, 1184 px max, 24 px gutters. Sections alternate between open sky bands and framed panes.
* Section heads carry a hex plate with the pane number (01, 02, ...) and a short eyebrow.
* Feature lists are greenhouse rows (a pane per item with an icon in a hex tile), not a bento grid.
* "How it works" is a cable route: four stations on one cable, a glider rides it on scroll.

## Hero

The headline sits on the sky of the cover. Behind and beside it, the hand drawn arcology: two
floating islands (your PC, a friend's PC with a GPU) with glasshouse towers, joined by a task
cable with gliders, the banded sun disc and stippled clouds. No code window, no aurora.

## Motion

* Gliders ride the cables (offset-path), windows light up in turn, the sun bands drift slowly.
* Pane reveal: a frame draws in, then the glass fades up.
* All motion stops off screen and under `prefers-reduced-motion`.

## Three signature interactions

1. The theme switch turns day into night across the whole cover: sun to moon, windows lit.
2. The cable route in "How it works" carries a glider to the station in view.
3. Demos (invite, borrow a GPU, the pool meter) use custom switches, checkboxes, a segmented
   radio group and a slider, all keyboard operable, styled as brass greenhouse controls.

## Rules

No native looking controls, custom scrollbars, no dashes or emoji in copy, forced dark opt out
(`only light` / `only dark` plus `!important`), every string in all ten languages.
