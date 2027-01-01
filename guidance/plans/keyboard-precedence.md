# Batch 23 — One key, one action

Plan only · #1836 · baseline a359d1465466cdb52d4ff9e89ed5f36113a88e31

A writer can open a tool, work in it, dismiss it and resume at the same character. No background edit, second dismissal, lost draft or unexpected undo. Preserve the offline, single-HTML product. One branch and one PR with reviewable commits.

## Evidence and boundaries

The issue's original count is stale. At this baseline seven explicit document keydown registrations remain across five files, plus the point editor. The table-range listener was retired in #2079. Inventory runtime registrations as well as source matches before changing behavior. Distinguish observers and pre-edit repairs from code that claims keys.

- shortcuts-and-print.js: document commands plus two bullet-popup lifecycle listeners.
- format-toolbar.js: selection toolbar navigation before the point editor.
- docked-panel-focus.js: capture when focus slips behind a window.
- caret-restore.js and point-selection.js: pending word selection repair and pointer modality.
- input-interaction/keydown.js: point editing and local pickers.
- refile-capture-strips/: Capture, Journal and Chronicle have their own inputs and shared return behavior.

Keep local controls local. No new bindings, UI redesign, storage changes, unrelated function splitting, release tooling or settings. No replacing all listeners with one giant handler. Do not treat the scenarios below as confirmed bugs.

## Frozen deliverables for scope review

A. Map and characterize. For each overlapping key record phase, original target, active layer, modifiers, IME state, allowed action, prevented default, propagation and final focus. Start at unchanged main. Record current passes as contracts; reproduce failures before fixes. Label real keyboard, synthetic events and emulated platforms separately.

B. Single decision for competing commands. A small, ordered, DOM-free policy takes facts and returns an owner and disposition: handle, delegate, or leave native. The document dispatcher owns shared fallback actions. Capture guards may intercept only where the target cannot safely handle first. Preserve target identity across synchronous blur, dismissal and rerender. A listener that only observes cannot consume a command. Use existing outlineEscape, stripChordPasses, nativeFieldOwnsHistory and rangeKeyAction, not a second copy. Extract named domain handlers only where needed. Check dependency comparison after each integration.

C. Layer transitions. Cover File, bullet menu opened by mouse and keyboard, hover-only popup, slash and brace pickers, selection toolbar, All commands and nested forms. Assert exactly one dismissal or activation per press. A menu closing on keydown cannot leak that key into the point, underlying selection or zoom. Modifier-only presses do not steal focus. Alt+F10 then Enter or Space executes once without splitting a point. Test composition and already-consumed keys. Keep existing documented app-wide shortcuts.

D. Draft and focus transitions. For Capture, Journal and Chronicle test a dirty draft, a rebuilt clean field after commit, cancellation, and the documented toggle where supported. Copy/cut/paste affect only intended text. Native undo/redo stays in edited text; document undo after commit reverses exactly one operation. Check focus by point ID and caret offset, not old DOM identity. A newer click, removed point or document switch beats deferred restoration. F6 and Shift+F6 traverse open panels in both directions, not through a modal. No open panels leaves browser F6 alone. Escape from a nested editor, then panel, unwinds one level at a time.

E. Independent replay. Exercise the cross-products most likely to conflict: toolbar plus modal, popup plus retained selection, strip plus retained outline, panel plus rebuilt editor, and Search after table drag. Instrument action count, actual copied data, document content, undo/redo depth, focus, caret, selection and zoom. Keep #2079 coverage. Browser tests belong in the existing entry point with static names; update affected source guards and mutation tests without weakening them.

## Execution

1. Refresh main, issue and PR queue, open one planned PR and pin the independently reviewed blank execution record before implementation.
2. In isolated worktrees run A (browser characterization), B (policy design and unit cases), and E (independent offline baseline) in parallel. One owner for tests/browser.mjs. Agree on the decision table before modifying behavior.
3. Run C (menu and toolbar adapters) and D (strip and panel adapters) in parallel on disjoint files. The coordinator alone edits the central document and point dispatchers, integrates test patches, regenerates HTML and symbols, and updates evidence. No speculative rewrites if existing surfaces pass.
4. Stack commits by outcome: reproductions, decision policy, layer integration, draft and focus integration, regression evidence. Keep generated output synchronized with each implementation checkpoint. No PR per surface.
5. Replay focused flows on Chromium and WebKit where available; verify real macOS modifier behavior if available. Report gaps. Run build, symbols, unit/core and relevant mutation checks, boundary comparison, full CI and exact-head behavior and architecture reviews. Verify release preflight. Merge only on authorization, then verify production bytes.

## Exit decision

Close #1836 only if every competing document/editor command has a named owner, tested precedence and no dependency on listener registration order. List retained observers and capture guards with justification. If an unresolved pair remains, document the exact sequence and leave the issue open. No activation or special merge exception.
