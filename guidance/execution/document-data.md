# Document data ownership

[Plan](../plans/document-data.md) · #2073 · broader architecture #1833.

```json
{
  "id": "document-data",
  "issue": 1833,
  "pr": 2073,
  "branch": "refactor/document-data",
  "base": "a73e58c48e7f05b748e0bd174be912d32e55a482",
  "objective": "Group variable and aggregate computations with document data and separate editor effects while shipping one offline file.",
  "exclusions": [
    "No UI, dependencies, writer or file format changes",
    "No changes to calculation, precedence, random draws or invalidation"
  ],
  "reviews": [
    "architecture",
    "behavior"
  ],
  "blockers": [],
  "next": "Review scope independently, pin the plan and finish baseline capture before relocation.",
  "items": [
    {
      "id": "D",
      "owner": "baseline tester",
      "requires": [],
      "accept": "Freeze and replay variable maps, token order, draws, evaluations, aggregate queries and diagnostics, warning and undo behavior.",
      "evidence": []
    },
    {
      "id": "A",
      "owner": "variable maintainer",
      "requires": [
        "D"
      ],
      "accept": "Move variable collection and resolution into the document domain. Preserve cache registration, positional maps, one walk per generation and incremental results.",
      "evidence": []
    },
    {
      "id": "B",
      "owner": "aggregate maintainer",
      "requires": [
        "D"
      ],
      "accept": "Move aggregate expansion, query and diagnostics into the document domain. Preserve null, empty, skipped, depth and scoped results.",
      "evidence": []
    },
    {
      "id": "C",
      "owner": "editor maintainer",
      "requires": [
        "D"
      ],
      "accept": "Separate reference, snapshot, shadow and orphan analysis from warning presentation, confirmation and revert. Preserve wording, order and Undo.",
      "evidence": []
    },
    {
      "id": "E",
      "owner": "integrator",
      "requires": [
        "A",
        "B",
        "C"
      ],
      "accept": "Enforce ownership and dependency limits with negative fixtures. Verify initialization, assembly, index, names, architecture, direct, VM, Chromium edits, partial totals, undo/redo, offline reload and documentation.",
      "evidence": []
    }
  ]
}
```
