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
  "next": "Trace baseline behavior and agree the ownership matrix before implementation.",
  "items": [
    {
      "id": "A",
      "owner": "Characterization",
      "accept": "Trace the baseline through Properties, Start, Due, Repeat and the shared calendar. Record target and active element, prevention, model, draft and undo depth. Separate actual key presses, prior cancellation without stopping propagation, synthetic composition and initial keyCode 229.",
      "requires": [],
      "evidence": []
    },
    {
      "id": "B",
      "owner": "Routing contract",
      "accept": "Map local ownership, dialog fallback and return focus. Exercise reopened dialogs and rebuilt rows. Separate a visible calendar from grid focus. Preserve desktop and touch behavior and normal Tab and Shift+Tab.",
      "requires": [],
      "evidence": []
    },
    {
      "id": "C",
      "owner": "Dialog behavior",
      "accept": "Fix only reproduced competing actions at their owners. Reuse existing keyboard semantics. Preserve single and bulk property editing, scheduling drafts, one-date auto-save versus explicit saving of both dates (#418), and date-cell pick and Escape. Do not swallow native input.",
      "requires": [
        "A",
        "B"
      ],
      "evidence": []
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
      "evidence": []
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
      "evidence": []
    }
  ]
}
```
