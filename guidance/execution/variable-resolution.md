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
  "next": "Freeze baseline on f2002898 and confirm scope independently before implementing.",
  "items": [
    {
      "id": "D", "owner": "baseline tester", "requires": [],
      "accept": "Keep independently frozen expectations for values, key order, missing and failed lookups, reads and cycles. Detect discarded missing-name edges, later-token visibility and stale frozen picks.",
      "evidence": []
    },
    {
      "id": "A", "owner": "declaration maintainer", "requires": ["D"],
      "accept": "Share declaration state across document and positional adapters. Preserve order, shadowing, property and pack precedence, fallback, columns and distribution clearing.",
      "evidence": []
    },
    {
      "id": "B", "owner": "resolver maintainer", "requires": ["D"],
      "accept": "Isolate ordered evaluation and transitive replay. Verify fresh vs incremental chains, diamonds, forward references, missing reads, cycles, null-prototype names, properties and frozen picks without rerolls.",
      "evidence": []
    },
    {
      "id": "C", "owner": "editor tester", "requires": ["D"],
      "accept": "Exercise positional edits, undo, redo, variable-base projections, frozen picks and offline reload in Chromium.",
      "evidence": []
    },
    {
      "id": "E", "owner": "integrator", "requires": ["A", "B", "C"],
      "accept": "Prove isolation with negative guards, one document walk per generation and at most 610 evaluations for the existing 200-declaration chain. Check build, index, names, suites, offline operation, and reject missing, altered, stale or foreign plan anchors.",
      "evidence": []
    }
  ]
}
```
