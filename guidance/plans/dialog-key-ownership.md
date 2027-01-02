# Batch 31 — Finish typing before a dialog acts

Part of #1836. A key used to choose a character must not also save a schedule,
advance a property row or move focus into the calendar. A key already claimed
by another control must not trigger a second command. Preserve ordinary input
and native behavior. Investigate these paths before changing them.

## Acceptance

A. Trace the baseline through Properties, Start, Due, Repeat and the shared
calendar. Record target and active element, prevention, model, draft and undo
depth. Separate actual key presses, prior cancellation without stopping
propagation, synthetic composition and initial keyCode 229.

B. Map local ownership, dialog fallback and return focus. Exercise reopened
dialogs and rebuilt rows. Separate a visible calendar from grid focus.
Preserve desktop and touch behavior and normal Tab and Shift+Tab.

C. Fix only reproduced competing actions at their owners. Reuse existing
keyboard semantics. Preserve single and bulk property editing, scheduling
drafts, one-date auto-save versus explicit saving of both dates (#418),
and date-cell pick and Escape. Do not swallow native input.

D. Add driven browser regressions and meaningful mutation checks. Cover
Enter, Escape, ArrowDown, grid navigation and selection, Space and both
month buttons. Verify the next deliberate action happens once, including
focus return, typing and undo. Distinguish synthetic events from native IME.

E. Check before and after focus states in both themes on desktop and narrow
touch layouts. Verify the same standalone HTML in Chromium and WebKit and
record evidence gaps. Require assembly, symbols, dependency comparison,
unit, browser and changed mutation checks. Independent architecture and UX
reviews on the final head, green CI and release preflight precede merge.
Verify the deployed bytes against merged main.

## Limits

No global keyboard rewrite, new document listeners, changes to date rules,
storage, visual redesign or unrelated restructuring. No unproven fixes.
Keep #1836 open for the remaining routes. UXP-342 is separate.
