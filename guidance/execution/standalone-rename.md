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
  "next": "Confirm independent architecture and behavior reviews and CI for this head. Run release preflight before authorization.",
  "items": [
    {
      "id": "A",
      "owner": "Characterization",
      "accept": "Reproduce stale success and rejection; assert active identity, title, dirty state, history and subsequent Save bytes.",
      "requires": [],
      "evidence": [
        "tests/browser/standalone-save.mjs: The baseline changed the active title and generation. Controlled success and rejection now preserve history, identity and feedback on B and a reopened A."
      ]
    },
    {
      "id": "B",
      "owner": "Ownership",
      "accept": "Guard activation and binding across adoption, revisit, Save As and edits without confusing typing with a switch.",
      "requires": [],
      "evidence": [
        "src/legacy/document-model/bindings.js: A binding revision retires stale moves even for the same handle; typing leaves ownership intact. Rename preserves the reopen key."
      ]
    },
    {
      "id": "C",
      "owner": "Ordering",
      "accept": "Verify serialized moves, concurrent saves, cancellation, conflicts and failure recovery with controlled handles.",
      "requires": [],
      "evidence": [
        "tests/browser/file-binding.mjs: Real moves and writes in disposable browser storage passed across a document switch and a legacy reload. Picker and permission answers simulated. Controlled tests cover ordering, conflicts, cancellation and retry."
      ]
    },
    {
      "id": "D",
      "owner": "Feedback",
      "accept": "Review success and failure guidance, suppress stale feedback and preserve download naming and folder controls.",
      "requires": [],
      "evidence": [
        "tests/browser/standalone-save.mjs: Active error and success announcements, second edit caret, download naming and stale feedback passed. Existing folder and keyboard checks passed. Untouched blur no longer reverses a move; a subsequent edited name still commits."
      ]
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
      "evidence": [
        "index.html: Current assembly and symbol index. 2880 unit/tool tests passed, 20 targeted browser cases plus two private storage cases passed, nine new mutants killed. Dependency comparison passed without new cross-domain edges, writers or cycles."
      ]
    }
  ]
}
```
