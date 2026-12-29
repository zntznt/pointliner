# Product hardening

Baseline: d813c19, 29 December 2026. Keep one offline HTML product. Preserve the warm paper surface, serif headings and quiet editor. Improve related controls together rather than styling each screen separately.

The [roadmap](roadmap.md) defines issue priority. This checklist defines the order and acceptance criteria for the review work. Mark a box only after the evidence is in a merged PR. Keep related commits on the same PR.

## 1 · Editing integrity

- [ ] After replacing a table with prose, undo restores the widget, formulas and variable projection; redo restores prose. Exercise repeated round trips.
- [ ] Preserve intentional command search handback. Escape and backdrop must return text exactly once, with stamps reversible in the same undo step. An empty dismissal must not change history.
- [ ] Test caret return around pills, command forms and document switches. A later click or switch must win over deferred focus.

## 2 · Interaction reliability

- [ ] Tab and reverse Tab reach File rename, accent controls and Close. Capture and all focused toolbar controls remain visible in Lean.
- [ ] Show card actions without hover. Rejected submissions explain the error beside the field as well as announcing it.
- [ ] In disk conflicts make preserving both versions obvious. Verify each action, including cancellation, with disposable documents.

## 3 · Shared controls (parallel with 1)

- [ ] Distinguish keyboard focus from selection, including when both apply. Keep the control shape and use theme tokens. Compare light, dark and custom accents.
- [ ] Define a shared scale for labels, fields, row padding, icons and button emphasis in the [visual spec](visual-spec.md). Reuse existing rules before adding new tokens.
- [ ] Establish examples for resting, hover, pressed, selected, disabled, invalid and focused states. Check touch without hover.

## 4 · Component families (after 2 and 3)

- [ ] Compare standalone dialogs and All commands side by side. Match form labels, previews and validation. Separate destructive actions from Cancel and primary actions.
- [ ] Apply the same rules across menus, pickers, pills, panels, calendars and table views. Keep icons consistent by meaning. Confirm real navigation before reporting synthetic fixture mismatches.

## 5 · First use and mobile

- [ ] Both blank choices leave a quiet page. Keep examples accessible and match storage claims to actual availability.
- [ ] Keep calendar notifications clear of footer controls. Check File status wrapping and command list/detail navigation with long labels, zoom and a software keyboard.

## 6 · State ownership

- [ ] After the editing contracts are tested, centralize builder and caret transitions. Cover slash, brace and direct entry, nested cancellation and undo.
- [ ] Delay tab restoration across a folder switch and disconnect. Reject stale results, keep rendering write-free and test banner messages against their actions.
- [ ] Check dependency boundaries and assembly order. Preserve the single-file distribution and existing test entry points.

## Review gate

Use focused reproductions before changes, then the build check, repository tests and independent diff review. For UI changes attach before/after evidence outside the tree with the same fixture, viewport and theme. Start with 1366×900 desktop and 390×844 touch emulation, swap themes and check narrow widths. Use the overlay drivers in tests/browser.mjs and the layout sweep for coverage, then inspect the actual controls. Record untested states and real-device gaps. A passing geometry check is not visual approval.
