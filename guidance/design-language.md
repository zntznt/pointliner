# Design language — the locked visual standard

**Status: locked direction.** This document records the visual-design decisions shipped in
the two design passes (embedded type + the five-reviewer panel pass) so they survive future
development. Treat every "Decision" below the way `ux-discipline.md` treats its principles:
**a change that contradicts one is a regression, not a restyle**, unless the decision itself
is explicitly revisited and this file is updated in the same PR. Where this file and
`ux-discipline.md` conflict, the UX standard wins (it governs behavior; this governs paint).

The brief these decisions serve: *a contemporary magazine on the readable edge* — editorial
type contrast, warm paper/ink surfaces, characterful-but-quiet components — inside a working
editor (no reading mode; bullets, indent rail, click-to-edit all survive).

---

## 1. Typefaces

**Decision: three voices, fixed roles.**
- **Fraunces** (embedded variable serif, `--display-font`) — display only: `h1–h4`,
  `.zoom-title`, blockquotes (`.md-bq`, italic), and the one title of a dialog or panel
  (`--fs-title`). Never body text.
- **Geist** (embedded variable grotesque, `--font`) — everything else.
- **`--mono`** (native stack: `ui-monospace,'SF Mono',…`) — code, formulas, pill internals,
  kbd. **Never write a bare `monospace` or an ad-hoc mono stack**
  — the single token kills the Courier/SF Mono split and the browser's
  default-monospace-size quirk.

**Constraint (owner-set, absolute): any typeface is native or embedded.** Embedded =
latin-subsetted WOFF2, base64 in `@font-face`, single file, no network. Prefer embedded.

**Invariant — payload labeling:** the `font-style` descriptor on each `@font-face` MUST
match the binary it wraps. The original Fraunces roman/italic payloads were swapped and
every heading silently rendered italic; this class of bug is invisible in code review.
**When adding or replacing an embedded font, verify by screenshot that roman renders
upright** (decoding the fvar/fsSelection bits is the thorough check).

**Decision — no Geist italic is embedded; inline `em` stays a synthesized oblique.**
Acceptable for incidental emphasis. The *quotation* voice gets the real italic by routing
blockquotes to Fraunces italic instead. If emphasis-heavy prose ever becomes the norm,
embed a true text italic rather than widening Fraunces' role.

**Decision — the brand is a masthead.** The wordmark is Fraunces (17px / 640 /
`'opsz' 28`) — a sanctioned display use under the role rule above. The isotype is the
accent disc with a **point and a line** knocked out (the product's name and anatomy drawn
literally); `updateFavicon` repaints the *same path*, and **the in-app isotype and the tab
favicon must never diverge** — change both in the same commit or neither. No stock icon-font
glyph may serve as the brand mark. **Scope:** this binds the *in-app* isotype ↔ tab favicon
(both accent-tinted, tracking the theme accent, which the user can change at runtime). The
**installed-app tile icon** (`icon.svg`/`icon-192`/`icon-512`) is deliberately OUTSIDE this rule.
It is a **static file baked ahead of time** — it physically CANNOT track the runtime accent — so
"matching it to the accent favicon" is category-moot, not a real consistency win. The tile is
therefore the standalone **black ink-on-paper** editorial mark (a ring + point + line in `#1f1d1a`
on the warm-paper field): a fixed, accent-neutral identity that reads on any home screen. Do NOT
re-sync it to the accent disc `#4338ca` to "match" the favicon — that regression shipped as UXP-122
and was reverted; the tile stays black regardless of the accent.

**Decision — icon policy: one language per altitude.** Control affordances use the
embedded Font Awesome subset through `setIcon`/`paintIcon`; typographic marks (¶, the
`?` help glyph, ordinals, `H1`/`B` text-as-icon tiles) stay type. `paintIcon` checks the
generated `FA_GLYPHS` set and falls back to the unicode glyph when a class isn't in the
subset — **a referenced icon class with no embedded glyph must degrade, never paint a
blank box** (P4). Adding an icon = the subset-rebuild workflow in
`adding-an-artifact.md`, which regenerates `FA_GLYPHS` alongside the font.

**Corollary — one icon per concept, and no look-alikes in one list.** A concept wears the
*same* glyph everywhere it is referenced (the `@`/`/` door, the rendered pill, the
`collectPillActions` keyboard row, any dialog header): dice is always `fa-dice-d20`, a deck
always `fa-clone`, journal always `fa-book`, and so on — the door, the pill, and the
keyboard action must not disagree (e.g. a deck's pill-action once showed `fa-shuffle` while
its pill showed `fa-clone`). Conversely, one glyph must not carry two unrelated meanings
(`fa-left-right` was width **and** estimate **and** refile; refile moved to
`fa-arrow-right-arrow-left`, and 2026-07-25 (UXP-170) **estimate moved to `fa-wave-square`** — a
varying value — so `fa-left-right` now genuinely is the horizontal-span concept only, which is
what the earlier "leaving it for width" claim asserted before it was true. The *chart* glyphs were
rejected for estimate under the look-alike half of this same rule: the est pill already draws a
live sparkline beside its icon, so a chart mark would read as the same thing twice. Its ASCII
fallback was split `≈`/`∿` across sites and is unified on `≈`, since this rule governs the fallback
layer too;
likewise 2026-07-09, #412/#413: **template is `fa-stamp`** — stamp-a-copy — leaving
`fa-clone` deck-only; **progress is `fa-bars-progress`**, leaving `fa-circle-half-stroke`
theme-only; and the **Check verb is `fa-clipboard-check`** — a pass/fail assertion —
leaving the square-check family to the To-do/DONE task pair; 2026-12-22: packs `fa-box`, Markov
`fa-route`, clock `fa-clock`, All commands `fa-square-plus`, units `fa-scale-balanced`, timeline
`fa-timeline`, children as cards `fa-table-cells-large`, import `fa-file-import`, aliases
`fa-signature`, broken links `fa-link-slash`, count `fa-hashtag`),
and visually near-identical glyphs (the `fa-circle-*` family, `fa-clone`/`fa-copy`, the
check family) must not cluster in the *same* menu where a user picks between them. When
these conflict, favor the concept's identity glyph and give the newcomer its own — a
subset rebuild if the right glyph isn't in `FA_GLYPHS` yet.

## 2. Type system

**Decision: opsz tracks rendered size — never inverted.** Fraunces' optical axis runs
soft-text-grade (low) to high-contrast display (high). Larger element ⇒ higher `opsz`:

| Element | size | weight | opsz | tracking |
|---|---|---|---|---|
| `.zoom-title` | 30px | 640 | 60 | −.025em |
| `h1.md-h` | 2em | 640 | 84 | −.025em |
| `h2.md-h` | 1.5em | 660 | 40 | −.012em |
| `h3.md-h` | 1.2em | 680 | 22 | 0 |
| `h4.md-h` | 1.05em | 700 | 14 | 0 |
| `.md-bq` | 1.04em | — | 12 | 0 (italic) |

- **Display sizes go *lighter*, not heavier** (640 at 2em, not 700) — contrast does the
  work, mass doesn't. Negative tracking tapers to zero by h3; small caps labels get
  *positive* tracking (`.06–.07em`).
- **h5/h6 are caps eyebrows** (Geist, `.8em`, 600, uppercase, `.07em`), not ever-smaller
  serif headings — the scale stops shrinking below body size, and the eyebrow voice matches
  the app's existing section labels.
- **The zoomed title outranks an inline h1.** A bare `.zoom-title` is 30px (opsz 60) but a
  descendant markdown `# heading` is `2em` ≈ 34px (opsz 84), so a `# child` would out-size and
  out-grade the masthead of the page it lives on (and `fitZoomTitle` can shrink a long title
  further). The rule is enforced by **stepping descendant headings down inside a zoomed page**
  (`body.zoomed` sets `--h-size` 1.5 / opsz 60 for h1, 1.25 / opsz 34 for h2; UXP-108), not by raising
  the title. The title must never render *smaller* or *lower-grade* than its children's headings.
- **Display ceiling: ~2em for h1.** Do not push past it.
- **Entering edit moves nothing.** The open editor wears the point's own typeface, size and leading.
  Each heading level states its type once, as `--h-*` on the point, and the rendered heading, the
  editor and the marker all read it. Code is the exception: its fences are text only the editor shows.
- **A marker is as tall as the first line it points at** (`--line`), so its dot sits on that line's
  centre on every point type. **Air above a point is padding, never margin**: the row virtualiser
  measures the box, and a margin made scrolling lurch and cut the indent lines.

**Decision: body 17px / `--lh:1.55` / 720px measure.** ≈72–79 CPL. Lower the measure *or*
raise the body — never both (the panel pinned this trade-off). Code blocks override to
`line-height:1.5`.

**Decision: tabular figures wherever digits align** — table cells, ordinals, dice/math
totals, collapse counts (`font-variant-numeric:tabular-nums`). Geist's default figures are
proportional; alignment must be opted into.

## 3. Color system

**Decision: warm paper, warm ink — dark mode is a palette, not an inversion.**
- Light: `--bg:#f7f4ed` (paper), `--hbg:#fcfaf5` (a brighter sheet of the same stock —
  chrome recedes, page glows), warm borders/fills.
- Dark: `--bg:#1b1815` (ink), `--hbg:#252220`. **Elevation in dark mode = lighter than the
  canvas.** Floating surfaces rise; the original `#111`-below-`#1c1c1e` inversion is the
  regression to watch for. Shadows are warm-tinted in light (`rgba(45,35,25,…)`), stronger
  and black in dark (`--sh-1`/`--sh-2` swap per theme).
- Neutral-gray palettes (`#fafaf8/#1c1c1e/#333`-era) are retired. New surface colors stay
  in the warm family.

**Decision: one scrim.** Modal backdrops use the one `--scrim` token (warm-dark in light, a
deeper black in dark, dual-homed like every theme token); no other full-screen darkening
value may be introduced.

**Decision: semantic tokens, one color per meaning.** `--ok` / `--warn` / `--bad` /
`--info`, theme-paired (deep inks in light, lifted tints in dark). **One red**: every
danger/error surface (priority A, danger buttons, fate-minus, selection-bar danger, cycle
warnings route to `--warn`) uses `--bad` — never a fresh hex. Status badges and priority
chips are `color-mix(in srgb, var(--TOKEN) 16%, transparent)` background + the token as
text ink; this recipe passed AA at badge size in both themes — keep the percentages.

**Decision: contrast floors are merge criteria, not aspirations.**
- `--muted` ≥ 4.5:1 on `--bg` in both themes (it styles *content* — placeholders,
  formulas, eyebrows). Light `#625d54` (#1817: clears 4.5:1 on every pill tint), dark `#a39a8d`. Never push it back toward `#999`
  for tone; de-emphasize with *role* (size, caps, spacing), not failing ink. **Placeholders
  are content and clear the floor** — de-emphasize an empty field by role (weight, and the
  fact that filled text is full `--fg`), never by an opacity fade on `--muted` (UXP-74, UXP-107).
- **Incidental connective glyphs inside a pill are decoration, not content, and are exempt
  from the floor.** A pill's *information* (the dice total, the markov state, the resolved
  value) is full-contrast; the one-character connectors between them — `+`, `=`, `→`, a
  terminal `…` — may sit below 4.5:1 (a light opacity on `--muted` is fine) because they carry
  no information a reader must resolve, only rhythm. This is the same "content glyphs" spirit as
  the sanctioned `—` marks: the floor governs text you read, not the punctuation between it
  (UXP-118). Do not extend this to anything a user must actually read.
- Text on the accent uses **`--acc-fg`, never a hardcoded `#fff`** — `applyAccentCSS`
  computes the higher-contrast ink (white vs `#16130f`) per accent, because dark-mode
  accents are pastels (white-on-`#a5b4fc` was 1.99:1). Any new `background:var(--acc)`
  rule pairs with `color:var(--acc-fg)`.
- The accent is also **text**: the dice total, the math result and the variable value are
  `color:var(--acc)`. So every `ACCENT_PRESETS` hex, light and dark, clears 4.5:1 on every
  surface it is read on (page, panels, each pill tint, the accent hover, a selected row).
  A new or retuned preset that fails turns the #1794 guard in `tests/test.mjs` red.
- `--bdr` is decorative (hairlines may whisper); **`--bdr-ui` (≈3:1) exists for functional
  boundaries** — use it when a border is the only thing delineating a control.
  - **The clearest case is a line that IS the information, not a border around it.** Graph edges
    shipped on `--bdr` and measured **1.27:1 / 1.24:1** against the panel's `--hbg`, while the nodes
    they joined sat at 7.58 / 7.93 — six times the contrast — so the most connected point in a
    document was the one whose connections you could not see (#1150 / UXP-271). If a stroke carries
    meaning (an edge, a connector, a sparkline, an axis), it is functional and takes `--bdr-ui`.
  - Translucent variants (`color-mix(… N%, transparent)`, `opacity`) are measured **composited over
    the surface they actually sit on** — the graph panel is `--hbg`, not `--bg`, and measuring
    against the page background flatters every number.
- New color pairs ship with their computed WCAG ratio in the PR. For graph edges this is now a
  **test**, not a habit: `#1150` in `tests/test.mjs` reads the stroke rules and token values out of
  the CSS and asserts ≥3:1 across all four palette homes (CSS `:root`, the CSS dark block, and both
  `applyTheme` strings). Note what that catches which the name-parity guard cannot: a token whose
  **value** diverges between homes while both still declare it.

**Decision: the default accent is indigo (`#4338ca` / `#a5b4fc`).** The editorial Oxblood
preset exists in the picker, but **a red-family accent must not become the default**: it
collides semantically with the danger/priority-A/fate-minus red lane. Any future default
must keep all four semantic lanes (`ok/warn/bad/info`) visually distinct from the accent.

**Invariant — the palette lives in two homes; change both or neither.** Every
theme-varying token exists in (a) the CSS `:root` + dark media query and (b) the
**`applyTheme` forced-theme strings**; accent-derived tokens (`--acc`, `--acc-fg`,
`--ring`, `--bullet-h`, `--qbdr`) live in **`applyAccentCSS`**. A CSS-only edit silently
regresses the moment the user touches the in-app theme toggle or accent picker. The PWA title bar is a third home: the two
media-scoped `theme-color` metas carry the `--hbg` pair (System mode picks by media and
self-updates on an OS flip; `applyTheme` collapses both to the forced theme's value, read
from the matching meta), and the manifest's static `theme_color` is the light `--hbg` for pre-boot
surfaces: it pairs with the light splash `background_color`, and a grey midpoint of the pair
matched neither theme, so the installed app flashed a grey title bar (#1885). **`manifest.webmanifest` is inside this invariant, not
beside it**: its `background_color` paints the PWA splash before any CSS loads, so it must be
the light `--bg` exactly (`#f7f4ed`) — a splash a half-shade off the page it hands over to is
a visible seam, and a value that matches no palette home is one nobody notices has drifted.
It shipped as `#f5f1e8`, a tone that existed nowhere else in the app, until 2026-08-02. Likewise
`color-scheme` is set in CSS *and* mirrored to `documentElement.style.colorScheme` by
`applyTheme` — native controls (checkboxes, scrollbars) must always follow the active
theme, and `accent-color:var(--acc)` keeps them on brand.

## 4. Components

**Decision: token systems over eyeballed values.**
- **Radii:** `--r-xs:3px` (inline marks) · `--r-sm:6px` (controls/chips) · `--r-md:8px`
  (menu rows, inputs, code blocks) · `--r-lg:12px` (floating surfaces) · `999px` (pills,
  reserved for the artifact-pill silhouette). New radii come from this set.
- **Shadows:** `--sh-1` (popovers) / `--sh-2` (dialogs, file menu) — tight, bordered
  elevation. The 30–50px-blur floating card is retired; don't reintroduce it.
- **Scales:** type sizes, spacing, opacity, accent tints and motion come from the steps in
  `guidance/visual-spec.md` §1. A test counts the declarations still off them, and that count only
  falls. No informational text below 11px effective (caps+tracking earns 10px for labels only).
- **Motion shows where a thing came from.** Opening a point grows its line into the title in one
  `--dur-move`, and the points under it fade in once the title is clear of them. No line on screen
  (a link, a search hit) means no motion. A motion that starts away from its resting place is
  skipped under reduced motion, not shortened: a shortened one still paints its first frame.
- **Weights:** UI text weights come from the set 400/500/600/700; nothing renders text
  heavier than 700 (icon-font weight classes exempt). Display weights follow the §2 scale.

**Decision: pill grammar.** The stadium pill is the *artifact* signature (dice, markov,
table, grammar, math, var, seq); status badges/chips stay small rectangles (`--r-xs`+1) —
two shapes, two meanings. State, priority and progress chips share one metric (`.72em/1.5`, 600,
`.04em`, `padding:0 6px`); a priority shows its letter, not its `[#A]` source.
- Each pill family carries its own hue via `--pill`, mixed at **9% into the background and 24%
  into the border**, over whatever surface it sits on. Hues are **theme-paired** (a fixed hue sank
  to 2.4:1 in dark) and none may equal a semantic token: math used to *be* `--warn`. The values are
  in `guidance/visual-spec.md` §2; markov and seq share one, and the query hue covers the query
  pill and the query-base strip. A new artifact family picks a distinct pair in the same PR.
- **One box per pill** — no bordered/filled boxes nested inside (the dice breakdown is
  flat muted text). Typography differentiates internals.
- **An open point is shown by its caret and row tint alone.** It draws no ring: a box around the
  sentence being written is noise. Everything else that takes focus keeps the solid outline.
- **The `--ring` glow means focus, not hover.** Pill hover = accent border + 10% tint;
  `:focus-visible` = solid accent outline (the glow may remain as decoration around it).
  Don't re-blur the focus indicator into a 20%-alpha ghost.
  A control that keeps a tint or box-shadow look sets `outline:2px solid transparent`, never
  `outline:none`: forced colors (High Contrast) drops shadows and tints and paints only the outline
  (#1819, census-tested). The row cursor is the focus indicator in row mode, so it is the same solid
  2px accent outline; a selected row adds a 3px accent bar to its tint, and paints `Highlight`
  under forced colors (#1820).
- **A line reads as one sentence.** Where a row lays out a marker beside its words (a to-do's box), the
  words are one element: loose text in a flex row turns every bold word, pill and search hit into a
  column of its own.
- **A pill shows its result.** The capsule already says something is computed, so the recipe
  (`.math-expr`, `.dice-formula`, `.est-expr`) leaves a healthy pill and reads in its tooltip, its
  accessible name and its editor, in every verbosity tier. It stays on the pill only when the pill is
  broken, empty or partial, because then it is the thing to fix. A variable keeps its name: that is
  how you refer to it. Exports write what the pill shows. Values are `--fg`; the family hue is on the
  icon, fill and border. Geometry is in `guidance/visual-spec.md` §3 and measured in
  `tests/browser.mjs`: text baseline, equal padding, no change to row height.
- **Pill tools are overlays.** The pencil and Explain never reserve space or move text, and cannot be
  hit until they show. On touch a pill that re-rolls shows its pencil after the roll; the rest edit on tap.
- **Sanctioned exception: the prose-mode pill (`.nt-para`, #925f).** Inside a **paragraph** the
  capsule and icon drop too, and the family hue becomes the text colour, so a generated sentence
  reads as prose. A variable *reference* also drops its name (#944); a declaration keeps it. Block
  pills (query) are exempt, and a broken pill keeps its capsule. Do not extend this beyond
  paragraphs. The rules name every family, because a missed one is how the estimate once kept its
  chrome; a new inline family joins the list in its own PR.

**Decision: tables.** The **static** rendered table (`.md-table-static`) is editorial —
horizontal rules only, 2px head rule, Geist caps header, no vertical lines, no header fill, and its
first column starts on the prose edge.
The **interactive base keeps its full editing grid** — cell borders aid editing; the skins
are scoped and must stay separate. The base *echoes* the editorial signature without
merging the skins: 2px header bottom rule, header weight 600 (never 700), the table hugs
its content (`width:auto;min-width:min(380px,100%)`) instead of stretching across the
measure, and rows get a 3%-fg hover. Don't uppercase the base header — the name pill is
editable content and `text-transform` would lie about it. **Every column has one edge:** the header, the cells
and the total align together (`effectiveAlign`), a column of numbers aligns right, and a number never
breaks. Lines are shared, so none is doubled. A computed column says Σ once, in its header. **A view
of a row is one card** (`--hbg`, 10px 12px, 16px 600 title) in board, gallery and corkboard, and month
grids share the Agenda cell. The view switcher is part of the page, so its active view is a quiet
fill, not the accent. A past date is red only on an open deadline (`cellDateLate`); elsewhere it reads
"13d ago". **The header's menu zone carries
a visible door** (#416, owner-adjudicated 2026-07-09): a hover-revealed `▾` (`.mt-col-open`,
always visible on touch, `pointer-events:none` so the header's existing click zone stays
the one handler) marks click-for-menu vs click-the-name-to-rename; the whitespace door
UXP-21 established keeps working alongside it.

**Decision: the link graph.** Only dots and edges are painted, never a tap area. A label takes the first
of eight slots that touches no dot and no other label (`placeGraphLabels`), busiest dots first. One with no
free slot is shortened with an ellipsis (28, 20, 14, then 8 characters), never to a cut that another title
also starts with; its neighbours may shorten to make room. Only a label that still has no slot waits for
hover or focus. Hover or focus shows the whole title, and the accessible label always carries it. Groups
that share no link each get a share of the canvas by size. The web is laid out again when its canvas
changes size.

**Decision: chrome control grammar.**
- **Active toggles wear the tint recipe** (16% accent mix + accent ink; chips add the 35% border),
  same as badges — **solid accent fill is reserved** for the focus outline, primary
  commit actions (a dialog's primary button, the capture strip's Capture), and the
  brand mark. A filter toggle must never be the loudest object
  on screen.
- **Keycap chips are one rule** (`kbd`, `.cmd-key`, `#search-key`): `--mono` 11px, `--hbg`
  fill, 1px `--bdr` border with a 2px bottom ledge, radius 4px, `--fg` ink. Keys never
  change color on hover (a key's meaning doesn't change when pointed at). One notation
  per platform via `fmtKey()` — `⌘S` on Mac, `Ctrl+S` elsewhere — everywhere a shortcut
  is printed.
- **One menu hover language:** every pointable menu/picker row — `.cmd-item`, the
  `[[`/`{`/`#`/emoji pickers (`.lp-item`/`.bm-item`), the column panel + card menu
  (`.mt-col-item`), and keyboard focus in `#bpop` — hovers/highlights with the SAME 10%
  accent tint, ink unchanged (converged 2026-07-09, #396; the pickers' 13%+accent-ink
  variant and the column panel's gray are retired). Keyboard-focus background = hover
  background + the focus ring, so pointer and keyboard read one language. Menu icons are
  bare glyphs (transparent box, `--muted` ink, `--fg` on row hover) — the filled icon
  tile is retired except the file-menu header's identity chip; a row's SOLID-accent icon
  tile (`.cmd-icon.accent`) keeps `--acc-fg` ink on hover/highlight (#395, the §3 rule). The slash-menu footer (description + mono syntax example + cross-teaching tip)
  is the canonical teaching pattern; new menus adopt it rather than inventing another.
  `.cmd-item` rows also share **one padding** in every menu; a menu adopts the shared row
  metrics rather than restyling them.
- **A selected menu row** takes the 16% tint and accent ink and bolds its label only. It has no border:
  a border inside a rounded, inset row reads as a second control.
- **Every dialog is `dialogHead` plus a foot.** Bare accent glyph, title, `?`, close; the head and foot
  stay put while the body scrolls, so the main button is never below the window. A new dialog or menu
  gets a driver in `OVERLAY_DRIVERS` (`tests/browser.mjs`) or that test fails.
- **Dismiss/close buttons share one recipe and one glyph** (`fa-xmark` through `setIcon`,
  `✕` fallback per the icon policy) everywhere: muted ink, `--fg` on hover, an `--r-sm` box.
  A panel may not mint its own close styling. A **destructive** remove
  (deleting config or content, e.g. an inbox chip's ✕) may hover with the `--bad` tint;
  a non-destructive dismiss hovers neutral.
- **Eyebrow labels are one recipe:** 10px / 600 / `.07em` caps in `--muted`, **never
  opacity-faded** (§3's role-not-failing-ink rule applies to labels too).
- **The toolbar is one quiet row.** Buttons are 30 by 28, borderless and `--muted` at rest, 2px apart,
  with 12px between kinds: what you write into, what you look through, what the page shows. The tint
  means open, recording or hiding something, **never a default**: Done and Notes wear it only while
  they hide. Help is the last button; nothing floats over the page. Status text has a fixed width, so
  autosave never pushes another control. What does not fit folds into `⋯`, never out of sight.
- **Chrome has two left edges:** `--edge` for the window and `--col-x` for anything in line with the
  page (strips, a phone's breadcrumb row). `--col-x` must match `#outline`'s own box.
- **Agenda controls: one chip look, three kinds.** View switchers, filters and ordering share one
  chip grammar on one row, 12px apart; each group keeps its accessible name (#419 used caps labels,
  which made one short row three). A section with nothing in it does not render.
- **Bottom surfaces register in `bottomStackHeight()`**, the selection bar included, so a toast never
  covers what it describes. A toast also rises clear of the line being typed on, and re-seats while it
  shows if the caret, the edit bar or the on-screen keyboard moves. Anchored tooltips stay 8px inside the window.
- **Agenda dated-point chips: one tint recipe, two recorded densities.** Every surface
  that renders a dated point (List `.ag-chip`, Week `.agw-item`, Month `.agc-item`) uses
  the ONE urgency recipe — 10% token bg, 35% border (overdue/today) / 30% (soon) — and
  one done treatment (`--muted` ink + strike, never a fade). Two densities are deliberate: the roomy List
  row (12px title, `--r-sm`) and the packed grid cell (11-12px, `--r-xs`); a new pane
  picks one of these two, never a third (#398).
- **Docked strip controls share the agenda's chip grammar.** Every toolbar-docked strip
  (agenda, capture) builds its controls as `.ag-toggle`-style chips: 11px / 600, `--muted`
  ink, `--bdr-ui` hairline, `--r-sm`, 2px 8px padding, the §4 tint recipe when active. A
  strip's single primary commit action wears the solid accent at the same chip scale; every control in a strip row shares one 22px height, the text field included
  (it grows only with content). A new docked strip adopts this grammar
  rather than minting its own (decided 2026-07-01, capture aligned to agenda).
  **The stack has a viewport ceiling (#389):** the docked stack may never exceed the
  viewport — `#toolbar` clamps to `100dvh` and the agenda strip (the one tall pane) is the
  designated shrink-and-scroll region; every other strip keeps its natural height. The
  strips are honest one at a time, but they compose: agenda-Month + capture + journal
  measured 123% of a landscape phone before the clamp, burying both the outline AND the
  strips' own lower controls. A new docked surface is designed against this ceiling
  (if it can be tall, it must be able to scroll internally).
  **Capture layout (re-evaluated and defended 2026-07-01):** the strip docks and never
  navigates (a modal would hide the outline a brain-dump references); the text field
  leads the row on every width, content before chrome, with destination and commit
  following; the strip carries no dismiss button, it closes the way it opened (the
  toolbar toggle, the chord, or Esc), same as the agenda; the transient manager row
  stays in the strip because it is the slot-chord teaching surface; capture feedback
  (running count, empty-draft hint) rides the standard toast per the one-feedback-pattern
  rule, so the strip carries no private feedback line and its height never moves mid-dump.

**Decision: the indent thread.** Nesting depth gets a physical trace: a hairline at every
indent step, painted per row via a repeating gradient clipped to `--depth-w` (set in
`renderRow` next to `paddingLeft`, because the virtual list flattens the DOM — there is no
`.children` ancestor to hang it on). Anything else that wants per-depth paint must use the
same `--depth-w` mechanism.

**Decision: paper gets the whole document in light ink.** The outline mounts only the rows near
the window, so `beforeprint` mounts every row and applies the light palette, and `afterprint`
restores both. Bullets, indent lines and pill tints are backgrounds: `print-color-adjust:exact` on
`#outline` keeps them, while the page itself stays unprinted. The row cursor and selection never print.

**Micro-layer (all required, all cheap to lose in a refactor):** `::selection` accent
tint · thin themed scrollbars · warm highlighter (`.md-hl`, not screen-yellow) · hashtags
as small accent-tinted **label chips** (the §4 badge recipe: `color-mix(--acc 12%)` tint +
accent ink + `--r-xs` radius, at inline text size) — a bounded chip, NOT the stadium
artifact pill, and NOT plain text.

## 5. Deliberately rejected (binding anti-decisions)

Re-proposing one of these is a P5-style decision, not a tweak — it needs this file updated:

- **Glassmorphism / `backdrop-filter` chrome** — dated; legibility + paint cost over a
  contenteditable surface.
- **Grain/noise overlays** — banding in dark mode, fights text antialiasing. Paper comes
  from color temperature and hairlines, not texture layers.
- **Neobrutalism** (3px borders, hard offset shadows) — poster style, fatiguing in a tool.
  The tactile-border idea survives only at 1px and warm tones.
- **Gradient blobs / mesh / iridescent accents** — at war with "magazine".
- **Display type past ~2em, variable-font hover animations** — edit-mode reflow breaks the
  caret feel (see §2 ceiling).
- **Oxblood (any red) as the default accent** — semantic collision (§3).
- **Whole-blockquote muted ink** — quotes are content; de-emphasis ≠ sub-AA gray (§3).

## 6. Verification discipline

Any change touching palette, type, or component skin re-verifies before merge:
1. **Headless screenshots in both modes** (media-query light *and* dark) at desktop +
   narrow widths — and **a forced-theme shot** (e.g. OS-light + in-app dark) to prove the
   JS strings kept pace (§3 dual-home invariant).
2. **Contrast math** for any new color pair (text ≥4.5:1, large text / non-text UI ≥3:1),
   stated in the PR.
3. **An edit-mode shot** (unfolded `{…}` grammar text) — display-mode-only verification
   misses half the surface.
4. Screenshots and tooling are throwaway per the repo rule — verify, attach to the PR if
   needed, never commit.
