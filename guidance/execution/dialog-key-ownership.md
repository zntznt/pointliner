# Dialog keyboard ownership

[Plan](../plans/dialog-key-ownership.md) · #2095 · #1836.

```json
{
  "id": "dialog-key-ownership",
  "issue": 1836,
  "pr": 2095,
  "branch": "fix/dialog-key-ownership",
  "base": "cb686f7b56431d066de40fd78ffe1a5ad649eb63",
  "objective": "Let text composition finish before dialog commands can change focus or data. Respect previously claimed keys.",
  "exclusions": [
    "No global keyboard rewrite, new document listeners, changes to date rules, storage, visual redesign or unrelated restructuring. No unproven fixes. Keep #1836 open for the remaining routes. UXP-342 is separate."
  ],
  "reviews": [
    "architecture",
    "ux"
  ],
  "blockers": [],
  "next": "Require independent architecture and UX reviews of this head, green CI and release preflight. Await approval before merge and verify production. Leave #1836 open.",
  "items": [
    {
      "id": "A",
      "owner": "Characterization",
      "accept": "Trace the baseline through Properties, Start, Due, Repeat and the shared calendar. Record target and active element, prevention, model, draft and undo depth. Separate actual key presses, prior cancellation without stopping propagation, synthetic composition and initial keyCode 229.",
      "requires": [],
      "evidence": [
        "guidance/key-routing-map.md: On the baseline, 29 of 35 routes acted after prior cancellation in each engine; five wrote data. Synthetic composition and 229 gave the same count."
      ]
    },
    {
      "id": "B",
      "owner": "Routing contract",
      "accept": "Map local ownership, dialog fallback and return focus. Exercise reopened dialogs and rebuilt rows. Separate a visible calendar from grid focus. Preserve desktop and touch behavior and normal Tab and Shift+Tab.",
      "requires": [],
      "evidence": [
        "guidance/key-routing-map.md: Mapped Properties, Schedule, shared grid and month controls, date-cell return and shell fallback. Checked rebuilt rows, reopened drafts, Tab and Shift+Tab with keyboard input."
      ]
    },
    {
      "id": "C",
      "owner": "Dialog behavior",
      "accept": "Fix only reproduced competing actions at their owners. Reuse existing keyboard semantics. Preserve single and bulk property editing, scheduling drafts, one-date auto-save versus explicit saving of both dates (#418), and date-cell pick and Escape. Do not swallow native input.",
      "requires": [
        "A",
        "B"
      ],
      "evidence": [
        "tests/browser.mjs: Seven guarded handlers preserve ordinary behavior. All 35 ordinary outcomes matched the baseline per engine; all 105 protected probes per engine left state intact."
      ]
    },
    {
      "id": "D",
      "owner": "Regression checks",
      "accept": "Add driven browser regressions and meaningful mutation checks. Cover Enter, Escape, ArrowDown, grid navigation and selection, Space and both month buttons. Verify the next deliberate action happens once, including focus return, typing and undo. Distinguish synthetic events from native IME.",
      "requires": [
        "A",
        "B",
        "C"
      ],
      "evidence": [
        "tests/mutants.json: Seven regressions failed on unchanged HTML and passed after the fix. Each independently disabled guard was caught. Ten focused browser cases passed including date cells, draft recovery and range saves."
      ]
    },
    {
      "id": "E",
      "owner": "Integration",
      "accept": "Check before and after focus states in both themes on desktop and narrow touch layouts. Verify the same standalone HTML in Chromium and WebKit and record evidence gaps. Require assembly, symbols, dependency comparison, unit, browser and changed mutation checks. Independent architecture and UX reviews on the final head, green CI and release preflight precede merge. Verify the deployed bytes against merged main.",
      "requires": [
        "A",
        "B",
        "C",
        "D"
      ],
      "evidence": [
        "guidance/plans/dialog-key-ownership.md: Both themes checked on desktop and narrow touch emulation. Properties retained key focus and Due stayed open. Chromium and WebKit replayed identical HTML; WebKit reported a ResizeObserver diagnostic on both builds. Synthetic composition only. Assembly, symbols, undefined names, dependency comparison and 2687 unit tests passed."
      ]
    }
  ]
}
```
