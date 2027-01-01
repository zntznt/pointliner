# Standalone rename ownership

[Plan](../plans/standalone-rename.md) · #2084 · #2083.

```json
{
  "id": "standalone-rename",
  "issue": 2083,
  "pr": 2084,
  "branch": "fix/standalone-rename-ownership",
  "base": "21a69ce99226b14d0e09807abbaf0bc11c87b583",
  "objective": "Keep standalone rename effects with the originating document and file.",
  "exclusions": [
    "No schema changes, broad persistence rewrite, new dialogs or unrelated edits."
  ],
  "reviews": [
    "architecture",
    "behavior"
  ],
  "blockers": [],
  "next": "Review and anchor before implementation.",
  "items": [
    {
      "id": "A",
      "owner": "Characterization",
      "accept": "Reproduce stale success and rejection; assert active identity, title, dirty state, history and subsequent Save bytes.",
      "requires": [],
      "evidence": []
    },
    {
      "id": "B",
      "owner": "Ownership",
      "accept": "Guard activation and binding across adoption, revisit, Save As and edits without confusing typing with a switch.",
      "requires": [],
      "evidence": []
    },
    {
      "id": "C",
      "owner": "Ordering",
      "accept": "Verify serialized moves, concurrent saves, cancellation, conflicts and failure recovery with controlled handles.",
      "requires": [],
      "evidence": []
    },
    {
      "id": "D",
      "owner": "Feedback",
      "accept": "Review success and failure guidance, suppress stale feedback and preserve download naming and folder controls.",
      "requires": [],
      "evidence": []
    },
    {
      "id": "E",
      "owner": "Integration",
      "accept": "Verify the assembled file, regression and mutation coverage, dependency comparison, independent reviews and release gates.",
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
