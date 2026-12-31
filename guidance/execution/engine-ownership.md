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
  "next": "Verify independent architecture and behavior reviews, then run release preflight after exact-head CI.",
  "items": [
    {
      "id": "D",
      "owner": "baseline tester",
      "requires": [],
      "accept": "Freeze and replay seeded rolls, draw counts, next draw, nested and malformed grammar, limits, math results and errors, preview and promotion.",
      "evidence": [
        "tests/test.mjs: All 72 original replay records matched after each move, including seeded draws and next values, previews, promotion, grammar, precision and errors."
      ]
    },
    {
      "id": "A",
      "owner": "grammar maintainer",
      "requires": [
        "D"
      ],
      "accept": "Group expansion, conditions and runs. Preserve grammar resolution, recursion and output limits.",
      "evidence": [
        "src/legacy/engines/grammar-runs.js: Nested and malformed results matched, depth 200 completed and 201 truncated, and the oversized repeat retained its truncated output digest."
      ]
    },
    {
      "id": "B",
      "owner": "evaluation maintainer",
      "requires": [
        "D"
      ],
      "accept": "Gather dice rolling and math evaluation, retaining isolated cores, seeded behavior, precision and variable substitution.",
      "evidence": [
        "src/legacy/engines/dice-rolls.js: Seeded results and draw counts matched; repeated classification did not consume the promotion draw. Math precision and substitution cases passed."
      ]
    },
    {
      "id": "C",
      "owner": "dispatch maintainer",
      "requires": [
        "D"
      ],
      "accept": "Characterize registry dependencies then colocate attempts, helpers, ordered registry and dispatch. Preserve all four walks, precedence and literal handling.",
      "evidence": [
        "src/legacy/engines/brace-kinds.js: All 39 kinds retained order and the same 115 application and four built-in dependencies. The four-walk census and literal fallback checks passed."
      ]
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
      "evidence": [
        "tools/architecture-map.test.mjs: 59 architecture, boundary and workflow checks passed, rejecting owner loss, reordered helpers, editor coupling and a new eager read.",
        "guidance/source-architecture.md: Updated engine entry points, dependency counts and initialization guidance."
      ]
    },
    {
      "id": "F",
      "owner": "integrator",
      "requires": [
        "D",
        "E"
      ],
      "accept": "Verify shell, bindings, startup effects, assembly, symbol index, undefined names, direct, VM and architecture checks, browser preview, promotion, reroll, undo/redo and offline reload.",
      "evidence": [
        "src/manifest.json: Shell, 2630 named bindings and 256 ordered statements matched. Build, symbol index, undefined names, whitespace and 2822 combined direct, build and VM tests passed.",
        "tests/browser.mjs: All nine Chromium checks passed on original and candidate including preview, promotion, reroll, grammar, undo/redo and offline reload."
      ]
    }
  ]
}
```
