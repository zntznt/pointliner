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
  "next": "Require exact-head architecture and behavior reviews, CI and preflight before authorization.",
  "items": [
    {
      "id": "A",
      "owner": "Characterization",
      "accept": "Reproduce incorrect repairs and empty document results; cover history, OPML, live edits and negative controls.",
      "requires": [],
      "evidence": [
        "tests/browser.mjs: Nine new cases failed on baseline. Repairs produce 110, 80, 140 and 220. Live edit to 120, cancellation, single undo, redo, formatting, row identity and OPML verified."
      ]
    },
    {
      "id": "B",
      "owner": "Conversion policy",
      "accept": "Repair unambiguous direct-child keys without adding a formula. Preserve standalone totals and reject ambiguous, unsafe or stale repairs.",
      "requires": [],
      "evidence": [
        "src/legacy/chrome-boot-builder-autosave/row-authoring.js: Reject mismatched, ambiguous, reserved, stale or unsafe inputs before undo. Shared-key and ordinary total controls pass."
      ]
    },
    {
      "id": "C",
      "owner": "Scope diagnosis",
      "accept": "Distinguish missing values from zero, unreadable values and genuine errors in doc/document without extra document scans or changed check semantics.",
      "requires": [],
      "evidence": [
        "src/legacy/document-model/aggregate-expressions.js: One reduction supplies present and numeric counts for direct document calls. Both aliases, absent, zero, partial, unreadable, live changes, arithmetic errors and check controls verified."
      ]
    },
    {
      "id": "D",
      "owner": "Interaction design",
      "accept": "Make action, preview, pill and guidance agree. Verify keyboard, pointer, cancellation, accessible and light/dark narrow and desktop states.",
      "requires": [],
      "evidence": [
        "src/legacy/math-variables-authoring/math-pill.js: Preview, keyboard submission, pointer, edit explanation and cancellation exercised. Twelve Chromium captures reviewed at 320 light, 390 dark and 1280 both themes. No horizontal overflow or obstruction."
      ]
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
      "evidence": [
        "index.html: Assembly, symbols, undefined names and dependency comparison passed. 2882 unit/tool tests, 17 targeted browser checks and eight new mutation guards plus the updated existing guard passed."
      ]
    }
  ]
}
```
