# Engine ownership

[Plan](../plans/engine-ownership.md) · #2074 · broader architecture #1833.

```json
{
  "id": "engine-ownership",
  "issue": 1833,
  "pr": 2074,
  "branch": "refactor/engine-ownership",
  "base": "3928d22bbf707d09acd76bc034f9c978808090c6",
  "objective": "Consolidate grammar, dice, math and brace dispatch in a contiguous engine domain with one offline artifact.",
  "exclusions": [
    "No algorithm, precedence, RNG, storage, format, dependency or UI changes",
    "No cross-domain ratchet or movement of rendering and editing callers"
  ],
  "reviews": [
    "architecture",
    "behavior"
  ],
  "blockers": [],
  "next": "Review and pin scope, capture independent baseline and characterize registry dependencies before relocation.",
  "items": [
    {
      "id": "D",
      "owner": "baseline tester",
      "requires": [],
      "accept": "Freeze and replay seeded rolls, draw counts, next draw, nested and malformed grammar, limits, math results and errors, preview and promotion.",
      "evidence": []
    },
    {
      "id": "A",
      "owner": "grammar maintainer",
      "requires": [
        "D"
      ],
      "accept": "Group expansion, conditions and runs. Preserve grammar resolution, recursion and output limits.",
      "evidence": []
    },
    {
      "id": "B",
      "owner": "evaluation maintainer",
      "requires": [
        "D"
      ],
      "accept": "Gather dice rolling and math evaluation, retaining isolated cores, seeded behavior, precision and variable substitution.",
      "evidence": []
    },
    {
      "id": "C",
      "owner": "dispatch maintainer",
      "requires": [
        "D"
      ],
      "accept": "Characterize registry dependencies then colocate attempts, helpers, ordered registry and dispatch. Preserve all four walks, precedence and literal handling.",
      "evidence": []
    },
    {
      "id": "E",
      "owner": "architecture maintainer",
      "requires": [
        "A",
        "B",
        "C"
      ],
      "accept": "Enforce ownership, dependencies and initialization order with negative fixtures and update documentation.",
      "evidence": []
    },
    {
      "id": "F",
      "owner": "integrator",
      "requires": [
        "D",
        "E"
      ],
      "accept": "Verify shell, bindings, startup effects, assembly, symbol index, undefined names, direct, VM and architecture checks, browser preview, promotion, reroll, undo/redo and offline reload.",
      "evidence": []
    }
  ]
}
```
