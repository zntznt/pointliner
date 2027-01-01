# Safe point removal

[Plan](../plans/safe-point-removal.md) · #2082 · #2081.

```json
{
  "id": "safe-point-removal",
  "issue": 2081,
  "pr": 2082,
  "branch": "fix/safe-point-removal",
  "base": "38e0c5443e3776b499e769e1afcb0578f0f82115",
  "objective": "Prevent silent loss of point content and incoming local references when Backspace removes a point.",
  "exclusions": [
    "No schema change, unrelated keyboard or persistence fixes, new dialog or change to deliberate whole-point deletion."
  ],
  "reviews": [
    "architecture",
    "behavior"
  ],
  "blockers": [],
  "next": "Recheck this evidence-only update with independent reviews and CI. Require one unambiguous trusted comparison and release preflight before merge authorization.",
  "items": [
    {
      "id": "A",
      "owner": "Browser characterization",
      "accept": "Reproduce loss of notes, costs, annotated blanks and local references on main with ordinary editing controls.",
      "requires": [],
      "evidence": [
        "tests/browser.mjs: Three regressions reproduced on main; annotated costs, blanks and incoming IDs now survive Backspace."
      ]
    },
    {
      "id": "B",
      "owner": "Removal policy",
      "accept": "Classify non-transferable authored state and incoming local ID links; retain safe joins and disposable placeholders.",
      "requires": [
        "A"
      ],
      "evidence": [
        "src/core/point-removal.mjs: Persisted-field classification excludes transferable text and timestamps; strict incoming ID lookup includes hidden links."
      ]
    },
    {
      "id": "C",
      "owner": "Editing integration",
      "accept": "Protect both implicit Backspace removal routes before mutation. Preserve focus and history and give visible and announced guidance.",
      "requires": [
        "A",
        "B"
      ],
      "evidence": [
        "src/legacy/input-interaction/keydown.js: Both paths refuse before blur; caret and history unchanged at 320, 390 and 1366 CSS pixels in Chromium."
      ]
    },
    {
      "id": "D",
      "owner": "Independent verification",
      "accept": "Verify OPML, totals, caret, history, safe joins, controls, assembly, tests and dependency comparison.",
      "requires": [
        "C"
      ],
      "evidence": [
        "index.html: 14 targeted browser checks passed; six removal cases rerun together including the new exclusion regression. OPML, totals, history, safe joins, Markdown and plain text checked. 2880 unit/tool tests passed, six removal mutants killed including a link held only in a note. Assembly and dependency checks passed.",
        "tests/browser.mjs: Both smoke shards, mutation suites and layout checks passed on fe8c1ad8. Independent reviews confirmed the export exclusion and links outside point text. First-use tips may interrupt feedback; configured destinations are not link tokens.",
        "tools/check-execution.mjs: Preflight correctly rejected duplicate successful comparisons on fe8c1ad8 after simultaneous push and description edit. Revalidate on this new head without editing the PR description."
      ]
    }
  ]
}
```
