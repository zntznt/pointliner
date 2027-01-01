# Keyboard precedence

[Plan](../plans/keyboard-precedence.md) · #2080 · #1836.

```json
{
  "id": "keyboard-precedence",
  "issue": 1836,
  "pr": 2080,
  "branch": "fix/keyboard-precedence",
  "base": "a359d1465466cdb52d4ff9e89ed5f36113a88e31",
  "objective": "Make competing keyboard actions predictable across the editor and overlays, preserving drafts and caret return.",
  "exclusions": [
    "No visual redesign, new shortcuts, unrelated routing changes, tooling or settings changes"
  ],
  "reviews": [
    "behavior",
    "architecture"
  ],
  "blockers": [],
  "next": "Review and pin scope before characterization.",
  "items": [
    {
      "id": "A",
      "owner": "Browser characterization",
      "accept": "Document actual command ownership, baseline reproductions and already passing controls.",
      "requires": [],
      "evidence": []
    },
    {
      "id": "B",
      "owner": "Policy maintainer",
      "accept": "Define explicit tested precedence, preserving local editing, composition and observer behavior.",
      "requires": [],
      "evidence": []
    },
    {
      "id": "C",
      "owner": "Overlay maintainer",
      "accept": "Verify popup, picker, toolbar and modal transitions. Resolve competing actions and preserve documented shortcuts.",
      "requires": [
        "A",
        "B"
      ],
      "evidence": []
    },
    {
      "id": "D",
      "owner": "Continuity maintainer",
      "accept": "Exercise strip history, commit or dismissal, panel navigation and caret return. Resolve confirmed conflicts.",
      "requires": [
        "A",
        "B"
      ],
      "evidence": []
    },
    {
      "id": "E",
      "owner": "Independent verification",
      "accept": "Replay integrated interactions offline including table range controls, note platform gaps and verify assembly, symbols and boundaries before release.",
      "requires": [
        "C",
        "D"
      ],
      "evidence": []
    }
  ]
}
```
