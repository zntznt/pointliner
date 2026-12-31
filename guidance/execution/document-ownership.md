# Document model ownership

[Plan](../plans/document-ownership.md) · #2072 · broader architecture #1833.

```json
{
  "id": "document-ownership",
  "issue": 1833,
  "pr": 2072,
  "branch": "refactor/document-ownership",
  "base": "de9c0d65d767013b8c32595a0b7908dbcef6e71f",
  "objective": "Keep tree operations, document state and cache ownership discoverable and isolated while shipping one offline file.",
  "exclusions": ["No UI or storage changes", "No new dependencies, cache algorithm or rendering changes"],
  "reviews": ["architecture", "behavior"],
  "blockers": [],
  "next": "Verify independent architecture and behavior reviews and run exact-head release preflight after CI.",
  "items": [
    {
      "id": "D", "owner": "baseline tester", "requires": [],
      "accept": "Freeze original tree lookup, ancestor order, eviction, rebuild, cache and edit generation results and replay on the candidate.",
      "evidence": ["tests/test.mjs: Original replay matched tree lookup, parent order, eviction, reused IDs, map identity and cache generations."]
    },
    {
      "id": "A", "owner": "model maintainer", "requires": ["D"],
      "accept": "Co-locate the seven tree operations and both maps in the document domain. Separate view and binding state, preserve early shareable capture and factory initialization.",
      "evidence": ["src/legacy/document-model/document-index.js: Both maps and seven operations are together. Shell, 2630 named bindings and 256 ordered top-level statements matched the original."]
    },
    {
      "id": "B", "owner": "cache maintainer", "requires": ["D"],
      "accept": "Consolidate registry, edit owner, generation and reset. Verify edits versus resets, tenant registrations, explicit clears, and no writer or invalidation drift.",
      "evidence": ["src/legacy/document-model/cache-lifecycle.js: Edit versus reset generations, tenant registrations and explicit clears passed without writer changes."]
    },
    {
      "id": "C", "owner": "editor tester", "requires": ["D"],
      "accept": "Drive deletion, undo/redo, document replacement, restore and standalone offline reload in Chromium on original and candidate.",
      "evidence": ["tests/browser.mjs: All 13 Chromium checks passed on original and candidate, including deletion, undo/redo, replacement, restore and standalone offline reload."]
    },
    {
      "id": "E", "owner": "integrator", "requires": ["A", "B", "C"],
      "accept": "Guard ownership and dependency limits with negative fixtures. Verify initialization and assembly, symbol index, undefined names, architecture, direct and VM checks. Document ownership.",
      "evidence": ["tools/architecture-map.test.mjs: All 57 architecture, boundary and execution checks passed including negative fixtures. Assembly, symbol index and undefined names passed.", "tests/test.mjs: Initial combined run passed 2817 with three scanner failures. After the script boundary fix all 2679 VM tests passed on macOS."]
    }
  ]
}
```
