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
  "next": "Pin scope and characterize unchanged main.",
  "items": [
    {
      "id": "A",
      "owner": "Browser characterization",
      "accept": "Use real range and keyboard gestures to characterize main and capture reachable failures separately from synthetic controls.",
      "requires": [],
      "evidence": []
    },
    {
      "id": "B",
      "owner": "Policy maintainer",
      "accept": "Define explicit ownership decisions for overlapping keys, with focused tests for focus, modifiers, composition, and handled keys.",
      "requires": [],
      "evidence": []
    },
    {
      "id": "C",
      "owner": "Integration maintainer",
      "accept": "Remove competing table key registration. Route copy and deletion once, guard stale selections and preserve local handlers.",
      "requires": [
        "A",
        "B"
      ],
      "evidence": []
    },
    {
      "id": "D",
      "owner": "Independent QA",
      "accept": "Replay offline behavior independently with native controls, table, outline, focus and history. Report platform gaps.",
      "requires": [
        "C"
      ],
      "evidence": []
    },
    {
      "id": "E",
      "owner": "Coordinator",
      "accept": "Verify assembly, symbols, existing keyboard contracts, dependency comparison and single-file output. Obtain exact-head CI and reviews before release.",
      "requires": [
        "D"
      ],
      "evidence": []
    }
  ]
}
```
