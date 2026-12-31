# Engine ownership · #1833

Base 3928d22bbf707d09acd76bc034f9c978808090c6. One branch and PR. One
contiguous legacy/engines domain in the classic script, still built into one
offline HTML file. No algorithm, precedence, randomness, user interface,
storage, dependency or file format changes. No cross-domain ratchet yet.

- D / independent baseline. Before relocation freeze seeded dice results,
  draw counts and subsequent draws, nested and malformed grammar, limits,
  precision, substitutions and errors, brace precedence and preview versus
  promotion. Replay on the integrated build. Compare the shell, declarations,
  startup effects and real browser behavior.
- A / grammar. Gather grammar-expansion, grammar-conditions and grammar-runs,
  including resolveBrace and runGrammar. Leave editing, display and indexes
  with callers. Preserve recursion limits and generation behavior.
- B / dice and math. Move dice-rolls and math-evaluation. Keep core modules
  independent, session RNG semantics intact and formatting with callers.
- C / dispatch. Characterize registry dependencies first. Gather brace-attempts,
  brace-kind-helpers, brace-kinds and brace-dispatch. Keep helpers before the
  single ordered registry. Preserve all four walks, undefined decline and null
  literal behavior. Feedback and point mutation remain outside dispatch.
- E / enforcement. Verify domain ownership, dependency limits and startup
  ordering, with negative fixtures. Measure actual registry size and dependencies
  against main, not historical documentation. Update architecture and index.
- F / coordinator. Own manifest, generated files, integration and evidence.
  Run build, symbol index, undefined names, direct, VM and architecture suites.
  Exercise preview, promotion, reroll, undo/redo and offline reload. Resolve
  discrepancies against the baseline; do not regenerate expectations to pass.

Freeze a blank record and obtain independent scope review before the owner pin.
Use isolated worktrees for independent contributors, no worker pushes. Review
the integrated candidate independently for architecture and behavior. Require
exact-head CI and release preflight, explicit merge authorization, then verify
merged HTML against production and document offline smoke on the PR.
