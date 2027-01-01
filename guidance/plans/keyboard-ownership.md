# Batch 22 — Keyboard ownership: protect the work behind the cursor

Planning baseline: 606c2bb87657568052804d71f98766a5e95270ec. Refs #1836. One outcome, one PR, stacked commits. Planning only; refresh main before starting.

## Why now

The roadmap's only open non-experimental priority issue is #1836. Earlier work covered Search Tab and history, composing text, and several Escape sequences. Keep those tests. The unresolved design problem is that the document dispatcher and the lazily attached table-range listener independently decide which selection owns a key.

In src/legacy/render-bases/selection-gestures.js, mtInitGlobal clears a range on outside mousedown. Its key handler excludes windows and active cells, but does not itself rule out Search, composition, a previously handled event or a stale document. The global shortcut handler checks focus separately. This is a risk, not proof of data loss. Confirm reachability before claiming a fix.

## Acceptance contract

1. Drag a real range in a table with known values. Move to Search by keyboard, select part of the query, copy, backspace, delete, undo and redo. The field owns those actions. Assert text, actual clipboard payload, unchanged table and outline, document history and focus. Repeat with a retained outline selection, editing a cell, an open dialog and a normal point editor. Use both Ctrl and Cmd where supported.
2. With the range itself active, copy produces exactly one tab/newline-delimited payload. Delete or Backspace clears only the selected cells in one reversible document edit. Verify one undo, redo, adjacent values, and no simultaneous outline action. Cover reversed drag, modified keys and repeated initialization.
3. A key consumed by a local editor or IME must not mutate the background. Losing the table, switching document, or moving to a different table must not apply a stale range. Check keyboard return after Search and distinguish visible retained selection from permission to edit.
4. Preserve existing one-layer Escape, Tab/Shift+Tab indentation, field history, palette, docked panel, strip and modal behavior. Regression coverage, not a wholesale rewrite. A pointer click must not be required to recover keyboard control.

## Sequence and ownership

0. Refresh the issue, active work and baseline. Check fleet availability before dispatch. Open one planned PR; freeze the empty execution record, acceptance IDs and independent scope review before implementation.
A. Browser characterization: own tests/browser.mjs. Run the scenarios on unchanged main first using real gestures and keyboard input. Record reachability, before-state, after-state and first divergence. Label programmatic state tests separately. If a suspected failure is unreachable, keep a passing characterization; do not manufacture a bug.
B. Policy: in an isolated worktree map capture, target and bubbling paths and expected precedence. Agree an ordered decision table with A. Implement pure ownership decisions and focused unit tests using existing policies where possible. No DOM access or editor mutations in policy.
C. Integration: after A/B agree on behavior, own the affected legacy adapters. Route overlapping range/outline commands through one explicit decision at the document boundary. Remove the redundant competing registration for those commands. Keep local control behavior local; do not move focus repair or pointer-modality observers into a universal listener. Preserve lazy table initialization. Avoid introducing new cross-domain dependencies; compare early.
D. Independent QA: reproduce from the baseline and replay the integrated artifact without writing implementation files. Exercise offline HTML, Chromium and WebKit; report platform gaps rather than calling emulation a physical device. Compare against A, including negative controls.
Coordinator: reconcile decisions, assemble once per integrated change, own generated artifacts and record. Separate worktrees for writers. A and B start together; D prepares independent fixtures while C integrates. Stack characterization, policy, behavior and evidence by outcome, not artificial commit counts.

## Release and stop rules

Run focused controls, build and symbol checks, existing keyboard and browser regressions, ordinary CI and trusted comparison. Require independent behavior and architecture reviews on the final SHA. Demonstrate a single offline HTML, no unrelated UI changes and no protected-tooling edits. No new shortcut, visual restyle, unrelated large-function splitting, bridge or CI project. If a precedence change would affect another surface, resolve the exact case before expanding scope. Report remaining listeners on #1836; do not close it solely because this slice shipped.

Batch 21: observe the new trusted shadow markers on this ordinary PR. Do not add intentional regressions, approval experiments or settings changes to the product branch. Keep disposable controls separate. Missing proof or independent approval blocks release where required; no inherited exception.
