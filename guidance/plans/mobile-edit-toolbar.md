# Keep Undo and Done within reach

UXP-342 · #2092. Edit the middle of three points in a touch viewport at
320 CSS px. The strip ends 8 px before Done but shows 26/38 px of Move down
and none of Undo. At 390 px all actions fit. Check visible hit regions,
not just bounding boxes. This is clipping, not overlapping controls.

## Acceptance

A. Characterize the current strip and verify geometry, focus and hit targets
at rest, after scrolling in both directions and after resize. Include the
first, middle, last and nested points and actual DOM containment.

B. Pin Undo and labeled Done outside the scroller in one row. Preserve the
ordered Insert / To-do, Outdent / Indent and Up / Down pairs. Show complete
groups at rest, signal overflow and keep every group reachable. Preserve
target sizes and show everything when it fits. Account for masks, safe
areas and larger text without changing shared strips or editor height.

C. Preserve the caret, pending edits and empty Undo feedback (#1796).
Move down once and undo once. Check insertion mid-word, canceled gestures,
swipes, disabled controls and Done without quick bar tap-through. Separate
editor Tab and Shift+Tab from toolbar focus, delayed activation and return.

D. Exercise 320, 340, 360, 375, 390, 414, 430, 480 and landscape 640×360,
adjacent transition widths, both themes, long points and repeated keyboard
changes. Check Chromium and WebKit, plus simulator software keyboard when
available. Report device gaps separately from emulation.

E. Guard against partial actions, hidden Undo and accidental activation.
Recheck UXP-259, #1516, #1518, #1882, #1884, #1886 and #1927, scroll cues,
docks and toasts. Verify standalone output, symbols, dependencies, unit,
browser and mutation tests. Require current independent reviews and green
checks before release. Verify production against merged main.

No menu, guide, storage, build-system or unrelated key routing changes.
No new commands. Revert the integrated change as a unit if necessary.
