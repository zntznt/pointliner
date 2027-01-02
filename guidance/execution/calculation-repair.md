# Calculation repair

[Plan](../plans/calculation-repair.md) · #2086 · #2085.

```json
{
  "id": "calculation-repair",
  "issue": 2085,
  "pr": 2086,
  "branch": "fix/calculation-repair",
  "base": "a1cc800e96311f8370215dc89a49ed229c8f7d02",
  "objective": "Fill missing inputs without replacing the calculation and explain empty document aggregates.",
  "exclusions": [
    "No new syntax, schema or arithmetic changes, broad engine rewrite or unrelated fixes."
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
      "accept": "Reproduce incorrect repairs and empty document results; cover history, OPML, live edits and negative controls.",
      "requires": [],
      "evidence": []
    },
    {
      "id": "B",
      "owner": "Conversion policy",
      "accept": "Repair unambiguous direct-child keys without adding a formula. Preserve standalone totals and reject ambiguous, unsafe or stale repairs.",
      "requires": [],
      "evidence": []
    },
    {
      "id": "C",
      "owner": "Scope diagnosis",
      "accept": "Distinguish missing values from zero, unreadable values and genuine errors in doc/document without extra document scans or changed check semantics.",
      "requires": [],
      "evidence": []
    },
    {
      "id": "D",
      "owner": "Interaction design",
      "accept": "Make action, preview, pill and guidance agree. Verify keyboard, pointer, cancellation, accessible and light/dark narrow and desktop states.",
      "requires": [],
      "evidence": []
    },
    {
      "id": "E",
      "owner": "Integration",
      "accept": "Verify assembly, regression and mutation checks, dependency comparison, independent reviews and release gates.",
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
