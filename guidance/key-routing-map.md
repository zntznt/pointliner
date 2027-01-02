# Who gets the next key?

Source baseline for [#1836](plans/key-routing.md), before routing changes. Follow one
`keydown` down the original path and back up. **M** = Ctrl or Cmd. **Guarded**
means skip prevented events, composition and initial keyCode 229 (`commandKey`
or equivalent). This is not a universal local guard. Repeat produces another
event; redispatched Escape is a new event but **not** a second gesture.

## Capture, before the target

The first four rows are document listeners in manifest order, not priority order.

| Owner | Role and limit |
| --- | --- |
| `caret-restore.js` | **Repair**: drain `rightWord` once before typing or its timer. Recheck editing, text and selection; don't replace an already correct word or drag. No command or cancellation. |
| `point-selection.js` | **Observer**: remove pointer modality even for a consumed key. No focus move. |
| `docked-panel-focus.js` | **Window claim**: first open File menu → IO → Graph → Timeline. Intercept any non-composing outline target, but only non-IME Tab/Escape on body. Prevent and stop. Escape dispatches bubbling, cancelable Escape to builder pane, modal or root; otherwise recover a visible builder field, Guide search, non-header stop or first stop. Both Tab directions recover inward. Outline 229 recovers without Escape; no prevented check. |
| `shortcuts-and-print.js` | **Popup cleanup or claim**: `popupKey` ignores modifier/lock keys in its list. Outside unrequested hover, cancel pending show and hide even before the command guard; never borrow hover. Otherwise guarded. Inside by **active focus**, pass to menu. Outside keyboard menu, pass except requested Escape. Outside requested pointer popup, Escape or pill Enter/Space dismisses only (prevent + stop), other keys mark this event for cleanup after use. Never claim dismissal over `keyIsForWindow`. |
| `#outline` → `selTbKey` | **Toolbar claim**, guarded: Alt+F10 alone enters visible formatting items without moving the caret. Unmodified arrows/Home/End rove, Enter/Space runs one item, Escape exits; prevent + stop. Other keys/modifiers exit and pass through. |

## Target and local bubbling

These claims precede document shortcuts. Preventing cancels native behavior and
signals consumption to guarded ancestors. Stopping alone leaves native behavior
intact but skips ancestor cleanup. Returning alone does neither.

| Path | Owner, exit and fallback |
| --- | --- |
| Bullet / `#bpop` | Bullet Enter/Space or Menu/Shift+F10 opens keyboard mode. Arrows, Home/End and (Shift+)Tab stay among types, commands and todo chips. Enter/Space sends one mousedown; Escape prevents, stops and restores by id. Deferred action return must not steal a dialog or replacement picker's focus. Empty list passes. |
| File menu / Guide / builder | Menu traps Tab, roves and activates locally; Escape stops, clears a focused query first, otherwise closes to caret. Guide topics/nav/pane/search stop Escape and close. Menu and Guide search stop IME. Builder search/nav/pane route Tab between regions; preserve inner field traversal, Left in inputs/selects and native button Enter. Pane Escape stops and steps back from form to builder search before closing the builder. |
| IO / Graph / Timeline | Guarded `ioBack` wraps Tab at visible boundaries and cancels the live session on Escape (builder card steps back). Field, date/tree picker, notes, properties and dialog controls get first refusal. Graph/Timeline trap Tab and Escape separately from item roving and activation. Keep the original window path even if a local action closes it. |
| Search | Saved/example chips activate locally; saved delete checks live query identity. Chip Escape prevents and focuses box. Box stops IME; Down prevents and mounts a matching row if available. Escape clears, blurs and restores chrome return **without preventing**: retain original `search-box` exclusion in `outlineEscape`, not just a live focus test. |
| Capture / journal / chronicle | Inputs stop IME and ordinary edits. Enter commits per strip; Escape prevents and stops, leaves management first, preserves drafts and avoids a second capture-container close. Return to saved edit/offset, row cursor or toolbar fallback; preserve deferred focus. Capture M+Shift+digit switches slots locally. `stripChordPasses`: Tab, non-Alt M+Shift+I/J and M+Z/Y before typing escape; typed history stays native. |
| Other chrome | Footnote editor Escape stops and returns to reference before panel exit. Palette Escape is guarded against windows and returns to roll button; column panel hides; agenda returns to its door. Selection bar, document tabs, toolbar, panel links, calendar and view controls own local roving/activation, not background row movement. |
| Point / base / table | `content-events.js` schedules caret visibility separately. Guarded `onKeyDown` gives Enter/Space to embedded controls before editing; prevent even if repaint drops focus to body. Menu/Shift+F10 and M+Shift+L target this point. Base edit Escape reverts, M+Enter commits rather than zooms. Cell hosts own context menu, cell slash picker, navigation and edits; base wrapper skips cells. |
| Inline, focus still in point | First open link, slash, brace (including lean), tag or emoji wins Up/Down, Escape hide, Enter/Tab apply. Link Shift+Enter is special, brace F1 helps. Unengaged tag Enter or emoji Enter/Tab hides and falls through. Size grid owns arrows, Enter/Tab and Escape even modified; Home/End pass, `gridDelegates` passes plain/Shift F6 and eligible chords, swallows other input. Otherwise point editing wins; Escape zooms out at offset or blurs, M+Shift+Backspace delegates point deletion. |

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
4. Point commands outside input/textarea use `menuPointId` (open and focused or
   requested for that id) → edit → cursor → anchor, subject to individual edit
   and selection gates. Keep level shortcuts separate. Typed text owns clipboard;
   `nativeFieldOwnsHistory` protects text inputs and textareas except fresh strip
   buffers. Points/cells use document history. Only unconsumed events reach rows.
5. `outlineOwnsKeys` excludes popup/modal, grids and unrelated surfaces for
   selection deletion, Tab indentation and vertical movement. Keep bulk state/
   priority shortcuts separate. Plain Enter requires an unclaimed, nonediting
   row cursor at body/vlist with no selection; focus at end except bases.

## Registration-order risks to verify

- **Document capture:** stopPropagation does not silence peers. Window recovery
  can change active focus or synchronously close a layer before popup capture
  runs. Reversing them can change what popup capture sees. Check both orders,
  including already-prevented events; count original plus nested Escape as one
  dismissal. Word repair can change selection, not command ownership.
- **Missing bubble:** document `finally` prevents unmatched size-grid chords
  and hides `popupAfterKey` requests unless keyboard mode took over. It runs
  even on prevented delivery, **not** after a local stop. Challenge toolbar
  capture and strip stops followed by a command on another point. A WeakSet
  marks an event, not the lifetime of the borrowed id.
- **Same-node locals:** bullet activation vs context, hint activation vs roving,
  Graph/Timeline trapping vs roving split by key. IO shell and per-open
  confirmation, duplicate and external-change listeners overlap on Escape.
  Session cancellation, listener removal and single completion matter; the
  temporary handlers don't share the shell's IME guard. Check reopen and
  supersession, including safe Enter defaults.
- **Lifetime:** five direct document registrations are script-level. Rows,
  cells, strips, dialog contents and temporary scroll-hold Tab listeners follow
  render/open/blur lifetimes. Compare boot, reinitialization, document swap
  and reopen for live duplicates, stale selection/return ids and delayed focus
  stealing the next character. These are source predictions, not runtime results.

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
