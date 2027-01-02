# Mobile edit toolbar

[Plan](../plans/mobile-edit-toolbar.md) · #2093 · #2092.

```json
{
  "id": "mobile-edit-toolbar",
  "issue": 2092,
  "pr": 2093,
  "branch": "fix/mobile-edit-toolbar",
  "base": "6733f79df1d9649775ab519f4a219e008bbdc934",
  "objective": "Keep Undo and Done directly reachable and editing groups whole without losing actions or editor height.",
  "exclusions": [
    "No menu, guide, storage, build-system or unrelated key routing changes. No new commands."
  ],
  "reviews": [
    "architecture",
    "ux"
  ],
  "blockers": [],
  "next": "Require independent architecture and visual reviews of the published head, green checks and release preflight. Verify the deployed standalone file after merge.",
  "items": [
    {
      "id": "A",
      "owner": "Geometry",
      "accept": "Characterize the current strip and verify geometry, focus and hit targets at rest, after scrolling in both directions and after resize. Include the first, middle, last and nested points and actual DOM containment.",
      "requires": [],
      "evidence": [
        "tests/browser.mjs: Reproduced clipping at 320px before changes. Verified start, end, resize, nested and sibling geometry with actual button hits and focus."
      ]
    },
    {
      "id": "B",
      "owner": "Design",
      "accept": "Pin Undo and labeled Done outside the scroller in one row. Preserve the ordered Insert / To-do, Outdent / Indent and Up / Down pairs. Show complete groups at rest, signal overflow and keep every group reachable. Preserve target sizes and show everything when it fits. Account for masks, safe areas and larger text without changing shared strips or editor height.",
      "requires": [
        "A"
      ],
      "evidence": [
        "tests/browser.mjs: In Chromium, Undo and Done remain visible at 320px. Three whole pair stops passed at 125% type with simulated insets. Both themes passed the width sweep; all actions fit from 359px in the measured configuration."
      ]
    },
    {
      "id": "C",
      "owner": "Input",
      "accept": "Preserve the caret, pending edits and empty Undo feedback (#1796). Move down once and undo once. Check insertion mid-word, canceled gestures, swipes, disabled controls and Done without quick bar tap-through. Separate editor Tab and Shift+Tab from toolbar focus, delayed activation and return.",
      "requires": [
        "B"
      ],
      "evidence": [
        "tests/browser.mjs: 17 focused Chromium cases passed, including canceled releases, empty Undo, disabled targets, Move and Undo caret retention, Space, Enter, structural Tab and delayed blur."
      ]
    },
    {
      "id": "D",
      "owner": "Device replay",
      "accept": "Exercise 320, 340, 360, 375, 390, 414, 430, 480 and landscape 640×360, adjacent transition widths, both themes, long points and repeated keyboard changes. Check Chromium and WebKit, plus simulator software keyboard when available. Report device gaps separately from emulation.",
      "requires": [
        "B",
        "C"
      ],
      "evidence": [
        "tests/browser.mjs: Chromium and WebKit 27.2 replays of the same standalone file covered both themes, 320–480px and landscape, transitions at 359 and 358px respectively, three positions at 125% with simulated insets and 120 synthetic keyboard samples per engine. Two iOS simulator runs timed out before the app opened. Browser checks do not establish native keyboard behavior; UXP-342 remains open."
      ]
    },
    {
      "id": "E",
      "owner": "Integration",
      "accept": "Guard against partial actions, hidden Undo and accidental activation. Recheck UXP-259, #1516, #1518, #1882, #1884, #1886 and #1927, scroll cues, docks and toasts. Verify standalone output, symbols, dependencies, unit, browser and mutation tests. Require current independent reviews and green checks before release. Verify production against merged main.",
      "requires": [
        "A",
        "B",
        "C",
        "D"
      ],
      "evidence": [
        "tests/test.mjs: 2687 passed, including the picker blur and Undo wiring pins. Standalone rebuild, symbol index, undefined names and dependency comparison passed without new cross-domain references.",
        "tests/browser.mjs: 46 focused checks passed during integration, then 15 toolbar and history cases passed including keyboard Undo and Redo from a focused toolbar button (#2094).",
        "tests/mutants.json: All seven affected mutations killed, covering pinned Undo, partial actions, outside release, Done tap-through and three history paths."
      ]
    }
  ]
}
```
