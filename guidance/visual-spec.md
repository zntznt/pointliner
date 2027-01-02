# Visual spec: the settled values

**Status: active.** The exact numbers behind `design-language.md`. That file says what was decided and why; this one says what to type. Where they conflict, `design-language.md` wins until a PR amends both. Each section names the PR of the visual programme that ships it; until then it is the target, not a description.

**The idea.** The page reads as notes, the machinery stays quiet. A resting control never outshouts the text, and indigo mostly marks things you can follow or switch.

## 1. Scales (shipped: foundations)

Chrome text uses `--fs-*`, document text uses `--em-*`, and em sizes never nest: only the outermost inline component sets one, its children use `inherit`.

| Token | Value | Replaces |
|---|---|---|
| `--fs-label` | 10px, caps labels only | 9, 10 |
| `--fs-xs` | 11px | 10.5, 11 |
| `--fs-sm` | 12px | 11.5, 12 |
| `--fs-md` | 13px | 12.5, 13 |
| `--fs-lg` | 14px | 13.5, 14 |
| `--fs-xl` | 16px | 14.5, 15, 16 |
| `--fs-title` | 20px, overlay titles in Fraunces | 13, 14.5 |
| `--em-xs` | .72em | .70 to .76 |
| `--em-sm` | .84em | .78 to .88 |
| `--em-md` | .92em | .90 to .95 |
| `--ctl-sm` / `--ctl-md` | 22px / 28px | 23 / 26, 27 |
| `--dur-fast` / `--dur-move` / `--dur-pop` | .12s / .18s / .28s | state change / travel / result |

The `--ctl-*` pair arrives with the first PR that uses it.

- **Spacing** is a step list, not variables: `0 1 2 4 6 8 10 12 16 24 32`. 3 and 5 go to 4, 7 and 9 to 8, 11 and 13 to 12, 14 to 20 to 16.
- **Opacity** steps: `0 .25 .4 .5 .6 .75 1`. Disabled is .4, dragging .5. Opacity never de-emphasizes text a user must read; use `--muted`.
- **Accent tints:** 10% hover and selection, 16% on, 22% text and cell selection, 35% line. Nothing else.
- **Easing:** `cubic-bezier(.2,.8,.3,1)`.
- **Stays literal:** heading sizes and the 17px wordmark, `--zoom-title-size` (parsed by `fitZoomTitle`), 16px touch inputs (iOS zoom), hairlines, and spacing that lines up with something else: the 5px menu inset, 20px dialog sides, icon and scroller gutters, and the marker column.

`tests/test.mjs` ("visual scales: strays only fall") counts every declaration still off these scales. Move one on, lower the number. Never raise it.

## 2. Color and states

- Paper, ink and `--muted` stay. Dark mode gains a real third surface: `--cbg:#312d28`, `--bdr:#423b33`, `--bdr-ui:#837a6f`.
- Pill hues are theme-paired and never equal a semantic token. Fill 9% and border 24% of `--pill`, over transparent.

| Family | Light | Dark |
|---|---|---|
| dice | `#9a3b2e` | `#dc9180` |
| markov, seq | `#3d6280` | `#8db4d4` |
| grammar | `#4a7a4d` | `#93bf95` |
| math | `#6d5f49` | `#c0b094` |
| var | `#2a7f74` | `#72c4b8` |
| est | `#5a4a8a` | `#b5a6e3` |
| query | `#4a6b8a` | `#98b5d0` |

- Accent retunes so the 16% active tint clears 4.5:1: dark purple `#b39cf0`, dark red `#ec8a88`, dark pink `#ea86c8`, light red `#a83434`. Accent guards measure that tint.
- Neutral controls hover at 6% `--fg`; menu rows and tiles at 10% accent; selected is 16% accent with accent ink. Hover is never louder than selected, and a resting state never borrows hover or focus styling.
- On File color swatches, selection stays inside the disc (2px foreground border and 2px paper inset). Keyboard focus adds a 2px accent outline 2px outside it. Both remain visible together.
- Dialog actions, command Insert and Capture show a press with a 2px inset edge in the label color. The button does not move. Disabled primary actions use muted ink on a transparent background with a neutral border, not a faded accent. Hover and press must leave them unchanged.
- An invalid dialog field uses the error border and a nearby reason. Keep keyboard focus visible and clear the reason when the user corrects the field. A reason that fits no single field extends the sticky footer upward over its 16px gap: 12px error ink on a 16px line, divider above it, buttons unmoved.
- Finished text: `--muted` plus the strike, no fade.
- The row cursor shows after keyboard use, not after a mouse pick.

## 3. Pills

- A pill shows its **result**. The recipe shows only when something is wrong: error, empty or partial.
- Box: `inline-block`, baseline aligned, `padding:1px 7px`, 1px border, `--r-lg`, `max-width:100%`, wraps. Text `600 .9em/1.3` Geist, tabular figures. A pill never changes row height. `.gr-roll` flows inline with cloned box edges.
- In headings and the zoomed title the size is `calc(.9*1.0625rem)`; heading weight and face do not leak in.
- Values are `--fg`. Names are 400 `--muted`. Icons are `--pill`, `.82em`, never faded.
- Variables keep their name. References use the family recipe, never an accent border.
- Contests: winner `--fg`, loser `--muted`.
- Pencil and Explain are overlays: no reserved space, no moved text, no invisible hit area at rest.
- The recipe is in the tooltip and accessible name in Guided, Standard and Lean. Dice name their faces. The math dialog offers Explain, and the dice dialog shows the last roll, so touch reaches both.
- An estimate's curve is drawn, 3.2em wide, in the pill's ink: the 90% range in the brackets is shaded, a line marks the average. The Distribution window draws the same curve larger. At 560px and under the pill shows its numbers alone.
- Exports and Freeze to text write what the pill shows, with block characters for the curve.

## 4. The document

- Vertical space on a point is **padding, never margin**: h1 `2rem`, h2 `1.625rem`, h3 `.75rem`, h4 `.5rem`, h5 and h6 `.625rem`. Rendered blocks add none at their first or last edge. Row heights are measured fractionally.
- A marker's box equals the first line's box, so its dot is within 1px of that line's centre on every point type.
- Entering edit never moves the first line vertically or changes its typeface.
- State, priority and cookie chips share one metric: Geist `.72em/1.5`, 600, `0 6px`, `.04em`. Priority shows `A`, not `[#A]`.
- Property chips: key 400 `--muted`, value 500, no colon, 6px between. They end the point's own line at the column's right edge, and drop under their own text only when both do not fit.
- "+ Add" and its neighbours are borderless `--muted` text. Guided shows them at rest; in Standard a row's wait for the pointer, the caret or the row cursor, except on touch and under 601px; Lean keeps them to keyboard focus.
- An opened point shows no section that has nothing in it: "Linked from" needs a link or a mention, Outline and Cards need two points.

## 5. Toolbar, strips and feedback

- Tint means open, recording or hiding something, never a default setting.
- Toolbar buttons are 30 by 28, borderless, `--muted`; 2px within a group, 12px between. Groups follow the order the buttons already had: write (commands, capture, journal, chronicle, log), look (agenda, graph, timeline), show (done, notes).
- Buttons that do not fit fold into `⋯`, the strip's last button: the user's last ones first, and on touch Capture before them, since the quick bar holds it. The menu names each one and says what is on or hidden; `⋯` is tinted while any of them is. The bar never grows a second row.
- Two left edges only: `--edge:14px`, and `--col-x` for anything aligned to the text column (strips, breadcrumb, banners).
- The breadcrumb sits in the toolbar's gap, between the save status and the search field, and takes no height. Inside a point the save status is its tick alone (a warning keeps its words). A path too long for the gap folds: oldest step first into `…`, then Home, then the current title is cut. Only a phone, which has no gap, gives it a row, always one line, on `--col-x`.
- Status text never moves another control. Chips hug their label. A segmented control has one outer radius and square dividers.
- Search help hides once the field has text. Tooltips clamp to the viewport with 8px to spare. Every bottom surface registers in `bottomStackHeight()`.
- Help is the last toolbar button; nothing floats over the page.

## 6. Dialogs, menus and fields

- **Focus on touch:** a surface you can finish by tapping (File, the guide, All commands, a point picker, the Schedule calendar) opens with focus on itself, not in a text field, so no keyboard covers it. One that needs typing (a note, a formula, Capture) focuses its field. With a mouse the field always has focus.
- **Command browser head on a phone:** two rows, title and close, then search and Insert. A search box always has room for its own hint.
- **Dialog:** 440px (welcome 640, two-pane 760, phone `100vw - 16px`), top `max(24px,10vh)`, sides 20px. Sticky head: 16px over 12px, Fraunces 20px 680 `opsz` 22, bare 15px accent glyph, 28px borderless close. Sticky foot: hairline, 12px 20px 16px, 33px buttons, at most one solid. The commit button is always visible.
- **Menu row:** min 32px, padding 6px 10px, `--r-md`, 5px inset. Label 13px 500, description 12px `--muted`. Selected bolds the label only and has no border.
- **Section label:** 10px 600 `.07em` caps, padding 8px 10px 4px, no rule beneath.
- **Field:** 36px, Geist 13px, padding 8px 12px, `--r-md`, `--bdr-ui`; focus is an accent border plus a 2px ring. Recipe textareas are mono 13px.
- Every overlay has a visible close or dismiss, built by `dialogHead`; `OVERLAY_DRIVERS` in `tests/browser.mjs` opens every one of them and fails when a new one is not listed. Tips wait until the overlay closes; errors do not.
- A popup is always wholly on screen, above the touch bars and the keyboard. One that drops from a caret, a cell or a button goes through `placePopup`: under its anchor, else on the roomier side cut to fit, never over the line it belongs to.
- A label never repeats the heading beside it: the guide's Shortcuts page has a title and no category line.
- One glyph per concept.

## 7. Tables, bases and views

- A header aligns with its column. Numeric columns align right. A number, date or word never breaks inside a cell.
- Shared lines are 1px; only the head rule is 2px. No header fill, no outer box. Static table text starts on the prose edge.
- Computed is marked once, in the column header.
- Every view of a row uses one card: `--hbg`, 1px `--bdr`, `--r-md`, padding 10px 12px, title 16px 600. All month grids share the Agenda cell.
- A horizontal scroller shows part of the next item. Red means late **and** unfinished.

## 8. Graph and exports

- Hit areas are never painted. No graph label touches a node or another label: try eight positions by degree, then hide until hover or focus.
- The shared web page and paper use the app's palette, faces, measure and table recipe. The page has no recipe of its own: `readonlyThemeCss` copies the rules it uses from the app's stylesheet, so `RO_EXPORT_CSS` holds layout only.
