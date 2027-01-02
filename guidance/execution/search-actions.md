# Search actions

[Plan](../plans/search-actions.md) · #2090 · #2089.

```json
{
  "id": "search-actions",
  "issue": 2089,
  "pr": 2090,
  "branch": "fix/search-actions",
  "base": "24286b433d64d0fcfd2d8a4695a2cde692d72bf5",
  "objective": "Navigate and bookmark the visible query. Only saved-search changes belong in document history.",
  "exclusions": [
    "No new shortcuts, grammar, ranking, persistence format, folder indexing or global keyboard rewrite."
  ],
  "reviews": [
    "architecture",
    "behavior"
  ],
  "blockers": [],
  "next": "Obtain independent architecture and behavior verdicts on the published head, check CI and release preflight, then seek merge approval.",
  "items": [
    {
      "id": "A",
      "owner": "Characterization",
      "accept": "Reproduce stale Down focus and missing star history using real input and controlled timing. Record query, focus, caret, saved state and undo depths.",
      "requires": [],
      "evidence": [
        "tests/browser.mjs: On 24286b43 rapid Down for Guesthouse focused Train at offset 5 instead of Guesthouse at 10 and then lost focus; star changed bookmarks at depth 0 while chip removal reached 1."
      ]
    },
    {
      "id": "B",
      "owner": "Search navigation",
      "accept": "Resolve pending input once before Down, preserve settled and empty search behavior, keep focus for no local result. Cover scope, context, composition, clear, Escape and document changes.",
      "requires": [
        "A"
      ],
      "evidence": [
        "tests/browser.mjs: Fast and settled Down reach the same editor across the old deadline. Controlled timing covers zoom, inherited tags, virtual rows, no local hit, composition, clear, Escape and adoption."
      ]
    },
    {
      "id": "C",
      "owner": "Saved search history",
      "accept": "One document undo per effective star or chip mutation. Restore saved order, chips and star without affecting prose or native query edits. Verify no-ops, redo, pending input, OPML and document isolation.",
      "requires": [
        "A"
      ],
      "evidence": [
        "tests/browser.mjs: Star and chip actions restore order, labels, focus and feedback through undo and redo. Native field undo, redo invalidation after resumed title typing, prose, interleaved title edits at normal and full history, stale chips, OPML and document replacement checked."
      ]
    },
    {
      "id": "D",
      "owner": "Interaction",
      "accept": "Verify keyboard and pointer feedback, labels, focus and visible controls on desktop and narrow touch in both themes.",
      "requires": [
        "B",
        "C"
      ],
      "evidence": [
        "tests/browser.mjs: Keyboard and pointer paths passed. Chromium captures at 320, 390 and 1366 in both themes recorded Down, save, undo, redo, keyboard focus, removal, clear and no match. Narrow touch emulated, no native IME or device claim."
      ]
    },
    {
      "id": "E",
      "owner": "Integration",
      "accept": "Check standalone assembly, source pins, dependencies, unit and browser tests and all changed mutants on final build. Require independent reviews, CI and preflight.",
      "requires": [
        "A",
        "B",
        "C",
        "D"
      ],
      "evidence": [
        "tests/mutants.json: All six new mutants killed on the assembled page. 2885 unit and architecture checks and 28 targeted browser cases passed. Build and dependency comparison clean; flagged arguments are point ID and query strings, not model writes."
      ]
    }
  ]
}
```
