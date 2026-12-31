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
  "next": "Verify independent reviews and GitHub checks on the exact candidate, then run release preflight.",
  "items": [
    {
      "id": "D",
      "owner": "baseline tester",
      "requires": [],
      "accept": "Freeze and replay variable maps, token order, draws, evaluations, aggregate queries and diagnostics, warning and undo behavior.",
      "evidence": [
        "tests/test.mjs: Original and candidate matched 2152 seeded variable rows and 34 registration, query, diagnostic and editor traces, including draws and evaluation counts."
      ]
    },
    {
      "id": "A",
      "owner": "variable maintainer",
      "requires": [
        "D"
      ],
      "accept": "Move variable collection and resolution into the document domain. Preserve cache registration, positional maps, one walk per generation and incremental results.",
      "evidence": [
        "src/legacy/document-model/variable-collection.js: All 28 cache names remained in order. One walk per generation, positional lookup and the 200-declaration chain passed."
      ]
    },
    {
      "id": "B",
      "owner": "aggregate maintainer",
      "requires": [
        "D"
      ],
      "accept": "Move aggregate expansion, query and diagnostics into the document domain. Preserve null, empty, skipped, depth and scoped results.",
      "evidence": [
        "src/legacy/document-model/aggregate-expressions.js: Query and diagnostic replay matched on present, empty and null nodes, including skipped text and numeric depth."
      ]
    },
    {
      "id": "C",
      "owner": "editor maintainer",
      "requires": [
        "D"
      ],
      "accept": "Separate reference, snapshot, shadow and orphan analysis from warning presentation, confirmation and revert. Preserve wording, order and Undo.",
      "evidence": [
        "tests/test.mjs: Typed declaration ripple passed ordering, both reference counts, rename and removal, one confirmation and both Keep and Undo."
      ]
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
      "evidence": [
        "tools/architecture-map.test.mjs: 58 architecture, boundary and workflow checks passed, including rejected owner, editor dependency and root write. The shell, 2630 named bindings and 256 ordered top-level statements matched.",
        "tests/test.mjs: 2680 VM tests and 142 direct, build and suite checks passed. Assembly, symbol index and undefined names passed.",
        "tests/browser.mjs: Five Chromium cases passed on original and candidate covering partial totals, edits, frozen picks, undo, redo, restore and standalone offline reload.",
        "guidance/source-architecture.md: Documented live data, cache registration order, aggregate diagnostics and editor boundaries."
      ]
    }
  ]
}
```
