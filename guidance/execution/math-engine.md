# Math engine · #2069 (refs #1833)

Keep one PR. Precision alone is not a release candidate, even with green CI.
Before editing, reconcile the branch and PR head, current main, checks, clean
worktrees and active owners. Resolve uncertain assignments before dispatch.
Use the version on main as the scope baseline. Keep progress on this PR branch.

```json
{
  "id": "math-engine",
  "issue": 1833,
  "pr": 2069,
  "branch": "refactor/precision-core",
  "base": "bc3997220a4097c6ff2242956ca4ffe3e7d79361",
  "objective": "Make numeric rules, display policy and reductions testable without the editor while preserving results, rendered output, exact saved values and one offline index.html.",
  "exclusions": [
    "No syntax, calendar, UI, storage or intentional behavior changes.",
    "No variable dependency replay, document cache or aggregation search redesign.",
    "No new dependencies, build extensions or weaker core guards."
  ],
  "reviews": ["architecture", "behavior"],
  "blockers": [],
  "next": "Verify independent architecture and behavior reviews, then check the published head against current main and CI before release.",
  "items": [
    {
      "id": "P",
      "owner": "precision maintainer",
      "requires": [],
      "accept": "Isolate relative cancellation and snapped sums; verify direct tests and identical assembled HTML against the base for this move alone.",
      "evidence": ["tests/core/precision.test.mjs: 543173dd isolated cancellation with unchanged HTML"]
    },
    {
      "id": "A",
      "owner": "numeric rules maintainer",
      "requires": ["P"],
      "accept": "Directly test all six comparisons at 12 digits separately from 15-digit rounding and cancellation. Preserve large integers, infinities, NaN, signed zero, negative halves, 0.15/0.1, 2.675 at two decimals and zero-step roundto. Keep parsing and conditional evaluation in the parser.",
      "evidence": ["tests/core/precision.test.mjs: passed all six comparison operators and both rounding scales, including infinities and signed zero."]
    },
    {
      "id": "B",
      "owner": "display maintainer",
      "requires": ["A"],
      "accept": "Separate formatting and expression classification from storage. Distinguish 0/1 choosers from verdicts and bare from composed conversions. Test invalid formats, decimal precedence, trailing zeros, grouping, affixes, durations, scientific values and text; preserve accessible output and exact serialized cells through reload.",
      "evidence": ["tests/core/format.test.mjs: display and persisted precision, invalid formats and conversion overrides passed.", "tests/browser.mjs: chooser and verdict output and accessible labels passed in Chromium."]
    },
    {
      "id": "C",
      "owner": "aggregation maintainer",
      "requires": ["P"],
      "accept": "Share one ordered reducer over resolved data. Test missing vs empty or text-only columns, finite filtering, empty extrema, count, cancellation and distinct 0/null fallbacks across child, variable-base, query, folder and Explain paths. Keep table sums separate.",
      "evidence": ["tests/core/aggregation-reduction.test.mjs: ordered sums, empty identities, finite filtering and missing versus text-only columns passed.", "tests/test.mjs: column, child, query, folder and Explain coverage passed."]
    },
    {
      "id": "D",
      "owner": "independent regression tester",
      "requires": [],
      "accept": "Capture expectations from original main, then replay unchanged fixtures against the integrated candidate. Compare formula to pill, variable to formatted value and column to aggregate and table save/reload. Demonstrate detection of a shifted comparison boundary, misclassified chooser and missing column returning zero.",
      "evidence": ["tests/test.mjs: replay matched bc399722; changing comparison digits, chooser classification or missing-column behavior failed the replay.", "tests/browser.mjs: offline reload retained 0.333333333333333 in the cell and 0.33333333 on display."]
    },
    {
      "id": "E",
      "owner": "integrator",
      "requires": ["P", "A", "B", "C", "D"],
      "accept": "Prove checkDependencies rejects a forbidden root or document read. Verify assembled build and initialization order, document ownership in guidance/source-architecture.md and regenerate guidance/code-index.md.",
      "evidence": ["tools/architecture-map.test.mjs: root and document injections rejected; assembled order and all 47 architecture and core checks passed.", "guidance/source-architecture.md: numeric ownership documented; symbol index, build and undefined-name checks passed."]
    }
  ]
}
```

## Capture first, replay last

D owns fixtures and assembled tests, not core edits. Use tests/load-cores.mjs
and real browser paths, including the rendered chooser and table reopen.
Record inputs, types, errors, field presence and exact cell strings. Tag null,
NaN, infinities and signed zero distinctly. Never regenerate expectations
from the candidate. Report the first divergent input. Capture gates A–C;
D's evidence requires the later integrated replay.

## Integration and release

Use isolated worktrees at one pinned head. Integrate A, B, C, then D's tests.
Only the integrator changes shared loaders, registrations, mutants, guards,
generated files and the PR. Coordinate A and B: move the single precision
import from math-formatting.js to before FN1 with A, before applying B.
Inject duration, rounding, snappedSum and compiled matchers at adapters;
keep DOM, caches, traversal and lazy resolution outside cores. Reject
duplicate helpers, direct core imports of other cores and display rounding
in persistence.

Check build and symbol-index freshness, undefined names, whitespace, core
boundaries, architecture map, direct tests, suite modules, VM and focused
Chromium paths including offline reopen. Require reproducible builds and
explain script-only HTML differences after adapter edits. Compare with the
original scope; stop for a decision on any cut or changed output contract.

Require independent architecture and behavior reviews, no unresolved findings
and all required checks passing on the authorized head, including browser-smoke
and mutation-browser. Recheck affected evidence if base or head moves. After
merge compare production HTML with merged main and smoke-test offline.
Keep #1833 open.
