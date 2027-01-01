# Keyboard ownership

[Plan](../plans/keyboard-ownership.md) · #2079 · #1836.

```json
{
  "id": "keyboard-ownership",
  "issue": 1836,
  "pr": 2079,
  "branch": "fix/keyboard-ownership",
  "base": "606c2bb87657568052804d71f98766a5e95270ec",
  "objective": "Keep table range, native field and outline commands with their intended owner.",
  "exclusions": [
    "No visual redesign, new shortcuts, unrelated routing changes, tooling or settings changes"
  ],
  "reviews": [
    "behavior",
    "architecture"
  ],
  "blockers": [],
  "next": "Review the exact published head, require green ordinary CI and trusted shadow evidence, then run release preflight. Keep #1836 open for remaining keyboard entry points.",
  "items": [
    {
      "id": "A",
      "owner": "Browser characterization",
      "accept": "Use real range and keyboard gestures to characterize main and capture reachable failures separately from synthetic controls.",
      "requires": [],
      "evidence": [
        "tests/browser.mjs: Real range drags on unchanged main reproduced Search overriding native copy and deleting table cells, double clipboard writes after outline navigation and no range undo. Separate synthetic IME and handled-key cases also failed."
      ]
    },
    {
      "id": "B",
      "owner": "Policy maintainer",
      "accept": "Define explicit ownership decisions for overlapping keys, with focused tests for focus, modifiers, composition, and handled keys.",
      "requires": [],
      "evidence": [
        "tests/core/range-keys.test.mjs: Modifier matrix and inactive, native, composing and handled controls passed."
      ]
    },
    {
      "id": "C",
      "owner": "Integration maintainer",
      "accept": "Remove competing table key registration. Route copy and deletion once, guard stale selections and preserve local handlers.",
      "requires": [
        "A",
        "B"
      ],
      "evidence": [
        "src/legacy/render-bases/selection-gestures.js: All 19 focused browser cases passed. Two additional reproductions failed before the fix: dragging onto a header and resizing another table. Both now pass alongside single TSV, reversible deletion and reused document IDs. Removed the competing key listener."
      ]
    },
    {
      "id": "D",
      "owner": "Independent QA",
      "accept": "Replay offline behavior independently with native controls, table, outline, focus and history. Report platform gaps.",
      "requires": [
        "C"
      ],
      "evidence": [
        "tests/browser.mjs: Independent offline Chromium replay confirmed field history, reversed drag, arrow takeover and document replacement using real OPML with simulated folder access. WebKit unavailable; Meta tested on Linux only."
      ]
    },
    {
      "id": "E",
      "owner": "Coordinator",
      "accept": "Verify assembly, symbols, existing keyboard contracts, dependency comparison and single-file output. Obtain exact-head CI and reviews before release.",
      "requires": [
        "D"
      ],
      "evidence": [
        "guidance/code-index.md: Build, symbol index, 2683 unit and core checks, 54 boundary checks and focused browser tests passed. Local comparison removed one dependency edge and added no findings."
      ]
    }
  ]
}
```
