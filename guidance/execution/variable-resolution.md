# Variable resolution and dependency replay

See the [implementation plan](../plans/variable-resolution.md) for boundaries
and the example. Progress belongs on #2071; #1833 covers wider architecture.
The initial blank record is the scope anchor, not acceptance evidence.

```json
{
  "id": "variable-resolution",
  "issue": 1833,
  "pr": 2071,
  "branch": "refactor/variable-resolution",
  "base": "f20028981e0e0b78bbaf1e89ca7024cf6ceb2330",
  "objective": "Isolate variable declaration state, resolution and ordered dependency replay without changing values, visibility, frozen picks, performance bounds or offline operation.",
  "exclusions": ["No syntax, UI or storage changes", "No new runtime dependencies or core privileges", "No cache, distribution or grammar redesign"],
  "reviews": ["architecture", "behavior"],
  "blockers": [],
  "next": "Check exact-head architecture and behavior reviews and run release preflight on the published PR after CI.",
  "items": [
    {
      "id": "D", "owner": "baseline tester", "requires": [],
      "accept": "Keep independently frozen expectations for values, key order, missing and failed lookups, reads and cycles. Detect discarded missing-name edges, later-token visibility and stale frozen picks.",
      "evidence": ["tests/test.mjs: 2152 original trace rows matched; mutations for missing dependencies, premature visibility and stale picks each failed a fixed replay."]
    },
    {
      "id": "A", "owner": "declaration maintainer", "requires": ["D"],
      "accept": "Share declaration state across document and positional adapters. Preserve order, shadowing, property and pack precedence, fallback, columns and distribution clearing.",
      "evidence": ["tests/core/variable-declarations.test.mjs: insertion order, replacement, scopes, null-prototype names and independent maps passed."]
    },
    {
      "id": "B", "owner": "resolver maintainer", "requires": ["D"],
      "accept": "Isolate ordered evaluation and transitive replay. Verify fresh vs incremental chains, diamonds, forward references, missing reads, cycles, null-prototype names, properties and frozen picks without rerolls.",
      "evidence": ["tests/core/variable-resolution.test.mjs: replay, fresh evaluation, forward references, cycles, properties and frozen picks passed."]
    },
    {
      "id": "C", "owner": "editor tester", "requires": ["D"],
      "accept": "Exercise positional edits, undo, redo, variable-base projections, frozen picks and offline reload in Chromium.",
      "evidence": ["tests/browser.mjs: five Chromium cases passed on the baseline and candidate including edits, undo/redo, projections and offline reopen."]
    },
    {
      "id": "E", "owner": "integrator", "requires": ["A", "B", "C"],
      "accept": "Prove isolation with negative guards, one document walk per generation and at most 610 evaluations for the existing 200-declaration chain. Check build, index, names, suites, offline operation, and reject missing, altered, stale or foreign plan anchors.",
      "evidence": ["tools/architecture-map.test.mjs: injected root and cache reads rejected, all 50 architecture and core checks passed.", "tests/test.mjs: single traversal and 610-evaluation limit passed in the 2818-test run.", "tools/check-execution.test.mjs: absent, foreign, edited and changed plans rejected."]
    }
  ]
}
```
