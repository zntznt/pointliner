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
  "next": "Freeze browser controls on the unmodified standalone build before implementing search actions.",
  "items": [
    {
      "id": "A",
      "owner": "Characterization",
      "accept": "Reproduce stale Down focus and missing star history using real input and controlled timing. Record query, focus, caret, saved state and undo depths.",
      "requires": [],
      "evidence": []
    },
    {
      "id": "B",
      "owner": "Search navigation",
      "accept": "Resolve pending input once before Down, preserve settled and empty search behavior, keep focus for no local result. Cover scope, context, composition, clear, Escape and document changes.",
      "requires": [
        "A"
      ],
      "evidence": []
    },
    {
      "id": "C",
      "owner": "Saved search history",
      "accept": "One document undo per effective star or chip mutation. Restore saved order, chips and star without affecting prose or native query edits. Verify no-ops, redo, pending input, OPML and document isolation.",
      "requires": [
        "A"
      ],
      "evidence": []
    },
    {
      "id": "D",
      "owner": "Interaction",
      "accept": "Verify keyboard and pointer feedback, labels, focus and visible controls on desktop and narrow touch in both themes.",
      "requires": [
        "B",
        "C"
      ],
      "evidence": []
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
      "evidence": []
    }
  ]
}
```
