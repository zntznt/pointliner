# Who gets the next key?

Current routing for [#1836](plans/key-routing.md). Follow one
`keydown` down the original path and back up. **M** = Ctrl or Cmd. **Guarded**
means skip prevented events, composition and initial keyCode 229 (`commandKey`
or equivalent). This is not a universal local guard. Repeat produces another
event; redispatched Escape is a new event but **not** a second gesture.

## Common behavioral contract

- One gesture runs at most one intended command. Count writes and transitions,
  including native clicks, redispatched Escape, repeats, cleanup and observers.
- A canceled key cannot trigger another command, even if it reaches the target.
  Keep propagation shields independent of command guards.
- Composition and initial 229 belong to the input method. Synthetic probes
  test routing, not native IME behavior. Distinguish deliberate focus repair
  behind a window from a command.
- Only the active surface acts. No stale previews, invalid draft changes,
  stolen focus or edits behind a modal. List global exceptions here explicitly.
- Dismissal restores focus and selection. Check the first input immediately
  and after a frame. Keep intentional differences: Escape clears a focused
  File query first but closes Guide.
- Preserve native typing, scrolling, button activation and selection unless
  a documented action owns that key. Check ordinary actions both in isolation
  and as the first key after a protected event.

## Capture, before the target

The first four rows are document listeners in manifest order, not priority order.

| Owner | Role and limit |
| --- | --- |
| `caret-restore.js` | **Repair**: drain `rightWord` once before typing or its timer. Recheck editing, text and selection; don't replace an already correct word or drag. No command or cancellation. |
| `point-selection.js` | **Observer**: remove pointer modality even for a consumed key. No focus move. |
| `docked-panel-focus.js` | **Window claim**: first open File menu → IO → Graph → Timeline. Intercept an unclaimed, non-composing outline or point-menu target, but only non-IME Tab/Escape on body. Prevent and stop. Escape dispatches bubbling, cancelable Escape to builder pane, modal or root; otherwise recover a visible builder field, Guide search, non-header stop or first stop. Both Tab directions recover inward. Initial 229 behind a window recovers focus without Escape. |
| `shortcuts-and-print.js` | **Popup cleanup or claim**: `popupKey` ignores modifier/lock keys in its list. Outside unrequested hover, cancel pending show and hide even before the command guard; never borrow hover. Otherwise guarded. Inside by **active focus**, pass to menu. Outside keyboard menu, pass except requested Escape. Outside requested pointer popup, Escape or pill Enter/Space dismisses only (prevent + stop), other keys lend the requested point to this event and immediately hide the menu. Never claim dismissal over `keyIsForWindow`. |
| `#outline` → `selTbKey` | **Toolbar claim**, guarded: Alt+F10 alone enters visible formatting items without moving the caret. Unmodified arrows/Home/End rove, Enter/Space runs one item, Escape exits; prevent + stop. Other keys/modifiers exit and pass through. |

## Target and local bubbling

These claims precede document shortcuts. Preventing cancels native behavior and
signals consumption to guarded ancestors. Stopping alone leaves native behavior
intact but skips ancestor cleanup. Returning alone does neither.

| Path | Owner, exit and fallback |
| --- | --- |
| Bullet / `#bpop` | Bullet Enter/Space or Menu/Shift+F10 opens keyboard mode. Arrows, Home/End and (Shift+)Tab stay among types, commands and todo chips. Enter/Space sends one mousedown; Escape prevents, stops and restores by id. Deferred action return must not steal a dialog or replacement picker's focus. Yield claimed and IME keys. Focus transfer retires a keyboard menu. Empty list passes. |
| File menu / Guide / builder | Menu traps Tab, roves and activates locally; Escape stops, clears a focused query first, otherwise closes to caret. Guide topics/nav/pane/search stop Escape and close. Menu and Guide search stop IME. Builder search/nav/pane route Tab between regions; preserve inner field traversal, Left in inputs/selects and native button Enter. Pane Escape stops and steps back from form to builder search before closing the builder. |
| IO / Graph / Timeline | Guarded `ioBack` wraps Tab at visible boundaries and cancels the live session on Escape (builder card steps back). Field, date/tree picker, notes, properties and dialog controls get first refusal. Only the mounted pending choice can opt into Enter. Duplicate identity uses native buttons. Graph/Timeline trap Tab and Escape separately from item roving and activation. Keep the original window path even if a local action closes it. |
| Search | Saved/example chips activate locally; saved delete checks live query identity. Chip Escape prevents and focuses box. Box stops IME; Down prevents and mounts a matching row if available. Escape clears, blurs and restores chrome return **without preventing**: retain original `search-box` exclusion in `outlineEscape`, not just a live focus test. |
| Capture / journal / chronicle | Inputs stop IME and ordinary edits. Enter commits per strip; Escape prevents and stops, leaves management first, preserves drafts and avoids a second capture-container close. Return to saved edit/offset, row cursor or toolbar fallback; preserve deferred focus. Capture M+Shift+digit switches slots locally. `stripChordPasses`: Tab, non-Alt M+Shift+I/J and M+Z/Y before typing escape; typed history stays native. |
| Other chrome | Footnote editor Escape stops and returns to reference before panel exit. Palette Escape is guarded against windows and returns to roll button; column panel hides; agenda returns to its door. Selection bar, document tabs, toolbar, panel links, calendar and view controls own local roving/activation, not background row movement. |
| Point / base / table | `content-events.js` schedules caret visibility separately. Guarded `onKeyDown` gives Enter/Space to embedded controls before editing; prevent even if repaint drops focus to body. Menu/Shift+F10 and M+Shift+L target this point. Base edit Escape reverts, M+Enter commits rather than zooms. Cell hosts own context menu, cell slash picker, navigation and edits; base wrapper skips cells. |
| Inline, focus still in point | First open link, slash, brace (including lean), tag or emoji wins Up/Down, Escape hide, Enter/Tab apply. Link Shift+Enter is special, brace F1 helps. Unengaged tag Enter or emoji Enter/Tab hides and falls through. Size grid owns arrows, Enter/Tab and Escape even modified; Home/End pass, `gridDelegates` passes plain/Shift F6 and eligible chords, swallows other input. Otherwise point editing wins; Escape zooms out at offset or blurs, M+Shift+Backspace delegates point deletion. |

### Shared insert forms

[`openInsertDialog` contract](plans/shared-form-keys.md): 33 direct calls,
not 33 distinct windows. The default host is `ioCard`.

| Family | Calls | Doors and controls |
| --- | ---: | --- |
| Inline and cell | 6 | Link and image in each host; two formatting paths for links. All Commands uses separate mini-forms for link and image. |
| Reusable editors | 9 | Dice, Markov, grammar, deck, oracle, estimate, math, sequence and query. Point insertion can nest these in All Commands; cells reuse a subset. Includes multiline definitions, chips, checkboxes and math's roll-up select. |
| Points and views | 9 | Bulk tag, repeating dates, formula, number format, table view, rows as variables, total/repair, add card and add row. Table view combines grouped checks with editable columns. |
| Document and workspace | 9 | Both new-document paths, save template, add to pack, units, calendar, check, aliases and random seed. Units and calendar include multiline fields. |

- **Field first.** Stop non-Tab propagation even for protected keys: returning
  alone can hand Enter to the pane or shortcuts to the outline. Only actionable
  Escape (cancel) and Enter (submit once or explain refusal) prevent default.
  Textarea Enter stays native unless M is held. Leave Space toggles and select
  navigation native. Enter here means a **closed** select receiving the key,
  not the browser's open picker. Prevented or IME keys must not trigger actions.
- **Edits, not keys, drive previews.** Grouped checks update `cols` and the
  roll-up picker updates `expr` before bubbling input refreshes sibling previews
  and synchronizes controls. Single checks also refresh on change. `buildChipRow`
  (also used by the separate Variable dialog) prevents mousedown to preserve
  selection. Guarded Enter/Space should perform that same edit once, prevent
  native activation and preserve the chip's input notification and focus policy.
- **All Commands before backdrop.** Search, list and pane each check
  `commandKey` before acting. Search filters on input. Down enters the first
  result; Shift+Tab enters the selected one. Tab completes the ghost unless
  the selected form is already open, then enters the pane. Enter with no
  matches announces the empty state. In the list, Up from the first row
  returns to search; Home, End and eight-row page steps stay within bounds.
  Right from either region or Tab from the list enters the pane.
  `showNestedDialog` mounts in the pane,
  skipping chips in Tab order. Tab traverses controls; Shift+Tab routes to the
  active command. Neither the pane nor `ioBack` should redirect protected keys.
  Pane Enter can click an enabled OK for a non-button; leave buttons native,
  especially Cancel. Field Escape and Cancel click use the shell's draft-stashing
  close. Escape reaching the pane stops there and uses `builderStepBack`.
  Both routes restore the trigger and return to search, not the outline.
  Success clears the draft and closes the builder. Guarded `ioBack` wraps Tab
  only at card boundaries and handles remaining Escape, too late to guard the pane.

### Properties, Schedule and date cells

[Local contract](plans/dialog-key-ownership.md): `dialogCommandKey` applies the same
rule as `commandKey` before local actions, without depending on the global
shortcut handler. Leave prior cancellation intact and IME input native.
On the baseline, 29 of 35 tested routes acted after capture-phase
cancellation; five changed the model and recorded an undo step. A guard
on bubble cannot undo a focus move or save.

| Original target | First claim on an ordinary key |
| --- | --- |
| Properties (`openPropsDialog`) | Enter goes key → value → next key, never Save. Last value appends one row, rebuilds the list and focuses the new key next frame. Same rules on restored rows. Single Save replaces editable properties, retaining reserved keys unless retyped. Multi-point starts blank before draft restore; Save merges typed keys into each point, empty values remove them. |
| Schedule (`openDueDateDialog`) | Start, Due and Repeat: Enter attempts Save, Escape cancels with draft. Only Start and Due take ArrowDown into the grid. A visible calendar is not grid focus. Desktop opens on the requested field (default Due); touch opens date fields on a day, Repeat in text. |
| `buildDatePicker` | Grid arrows move by day/week, Home/End to week edges, PageUp/PageDown by month. Enter/Space picks; Escape returns to the field or cell without picking. Previous/Next take Enter/Space to change month without moving focus. Their Escape is not grid Escape. |
| Schedule pick | Write the date and fire input. If the other date is blank, attempt Save; otherwise require explicit Save (#418). A range pick returns to text on desktop and the day on touch. |
| Date cell (`showCellEditorPop`) | Outside IO. Menu/Shift+F10 → Pick a date on authored cells, directly to grid on query date cells. Pick refocuses the cell **before** writing and firing input (authored commits on input, query on blur). Grid Escape only refocuses the cell. |

Local claims prevent default. Otherwise `ioBack` handles Escape (including
Properties and Schedule month buttons), not generic Enter. Leave Tab and
Shift+Tab native between stops; the shell wraps at visible boundaries.
Cancel stashes the draft; successful Save clears it. On close, `closeIo`
tries the captured return target or its live twin after render, retrying
next frame only if focus is on body.

## Document bubble: one guarded chain

1. Remaining File Escape, Guide shortcuts (bare ? only outside typing), save/open,
   builder M+K without Shift/Alt and verbosity precede window exclusion. These
   exceptions require delivery: leaked outline focus was intercepted in capture.
   Open window **or original composed path** blocks document commands. M+F selects
   window search if present; suppress unshifted M+D there. No outline Search fallback.
2. Outside windows/dialogs, plain/Shift F6 cycles outline ↔ open zoom backlinks,
   footnotes, backlinks and variables in ring order or reverse. Arm return on
   entry; consume only success (native with none). Focused panel Escape tries
   saved caret then subject/title; failure falls through.
3. Document Escape: Search veto → palette → retained cells outside cell focus →
   nonediting selection → zoom only at row home. Delete/Backspace/M+C with a
   range delegates once to `range.handleKey` with the away-from-home flag.
   Then come panel, capture/inbox, journal, document tab and M+F Search shortcuts.
4. Point commands outside input/textarea use event loan → `menuPointId` (open and focused or
   requested for that id) → edit → cursor → anchor, subject to individual edit
   and selection gates. Keep level shortcuts separate. Typed text owns clipboard;
   `nativeFieldOwnsHistory` protects text inputs and textareas except fresh strip
   buffers. Points/cells use document history. Only unconsumed events reach rows.
5. `outlineOwnsKeys` excludes popup/modal, grids and unrelated surfaces for
   selection deletion, Tab indentation and vertical movement. Keep bulk state/
   priority shortcuts separate. Plain Enter requires an unclaimed, nonediting
   row cursor at body/vlist with no selection; focus at end except bases.

## Ordering contracts

- **Window vs popup.** A covering window wins even if it needs to recover
  focus. Capture checks both window ownership and cancellation: before window
  recovery the layer is still present, after recovery the original event has
  already been claimed. Escape sent to the window is part of the same gesture.
- **Interrupted propagation.** A requested pointer menu lends its id via a
  weak event key, not through a still-open popup. A stopped event cannot pass
  its target to the next key. Clear the loan on a fresh dispatch and in
  document cleanup. An intentional keyboard handoff can open a replacement.
- **Transient dialogs.** One shell owns Escape. The promise-backed confirmation
  and disk-choice flows supply Enter actions, not competing listeners. Check
  the live footer before invoking either. Replacing the card settles the
  previous promise without closing the new one.
- **Focus timing.** Search Escape and cancelling All commands restore the
  armed caret before the next key. Keep deferred placement when committing
  an action that can rebuild its row; never replay a stale return into a
  replacement document. A synthetic held-paint test and a real repeated
  ArrowDown check complement the settled path.
- **Retained handlers.** Capture repair and modality have no command to
  dispatch. Keep target-local IME, picker, toolbar and strip logic ahead of
  document fallback. A single listener count would not prove that order.

## Runtime controls on 6907f8b2

Two fresh Chromium boots instrumented before page script registration each observed
the four captures above and one document bubble. No window/body keydown registration
or property handler. Reopening All commands, Search and the point menu twice, each
cycle followed by document adoption, added no global keydown listeners.
The two Escape paths (normal and reversed capture) dismissed Guide once over Graph.
With a synthetic locally stopped chord, both orders left the previous menu point
armed for Duplicate. A real keyboard menu followed by Search, Down and set-inbox
assigned the menu point, not the match. A claimed Escape could dismiss Guide, and
a composing Escape dismissed the focused menu. Holding paint across Escape showed
a lost first character in both Search and All commands. These are distinct from
the delayed controls, where the original caret returned correctly.

## Candidate verification and issue disposition

The same five registrations were observed on the candidate across two boots
and repeated reopen/adopt cycles. No new document keydown listener is needed. Three temporary choice
listeners were removed, not replaced with a sixth document listener.
The routing cases in `tests/browser.mjs` exercise both capture orders, a
held arrow, a consumed key, local IME ownership, supersession, safe Enter,
native Shift+F6, and typing immediately after dismissal. Existing #1836,
inline and search controls remain part of the contract.

Chromium restored the interrupted edit in both settled and immediate
workflows. Windows WebKit exposed a separate difference: blur can erase the
selection before Find takes focus. Capture the live caret before transferring
focus and don't replace it when the same field is selected again. A Chromium
control that discards the selection during blur reproduced the former jump to
the end. WebKit passed the original eleven routing cases after that fix;
the standalone file produced manifest-origin and ResizeObserver diagnostics
also present on unchanged main. Those diagnostics are not a clean console.
Hardware keyboard on macOS, native composition and screen readers were not
tested. Narrow toolbar overlap is tracked separately as UXP-342.

Do not auto-close #1836. The map separates intentional capture, local handling
and document fallback. Reversing the global capture order checks the tested
competitors; it does not prove every transient local listener is independent.
The injected popup under a nested Meter form with lost focus also passed
in both orders: Escape stepped back to the builder and its cancel action
retired the background popup. This is an injected stress control, not a
claim that a user can click through the overlay. Review the full map and
release evidence on the issue before deciding closure.
