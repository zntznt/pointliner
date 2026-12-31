# Document data ownership · #1833

Base a73e58c48e7f05b748e0bd174be912d32e55a482. One integration branch,
one PR, one offline HTML artifact. Relocate existing code, not algorithms.
No UI, serialization, dependencies, calculation, precedence, random draw,
cache invalidation or writer changes. Keep #1833 open for engine work.

## Acceptance and assignments

- D / baseline. Before moving code, freeze live and foreign roots, token
  order, shadowing, cycles, forward references, picks and distributions,
  evaluation and draw counts. Compare scoped queries, numeric and skipped
  children, empty rollups, depth, diagnostics, typed declaration changes,
  rename, removal and undo. Replay against the integrated build.
- A / variables. Put variable-collection.js and variable-resolution.js in
  legacy/document-model. Keep pure cores separate. Preserve registration
  order, one walk per generation, positional maps and incremental resolution.
- B / aggregates. Move aggregate-expressions.js and aggregate-diagnostics.js
  into that domain with checkQuery and expandAggExpr. Keep reusable scope
  primitives, audit presentation and editor commands at their existing
  boundaries. Preserve null-node, query and property behavior.
- C / editor boundary. Split variable-ripple.js: document reference counts,
  snapshots, shadowing and orphan analysis belong with document data;
  announcements, confirmation, revert and explanatory copy stay outside.
  Preserve warning order, singular/plural wording and the single Undo path.
- E / integration. Coordinator owns manifest, shared tests, generated files,
  evidence and publication. Enforce ownership and dependency limits with
  negative fixtures. Document paths and compare top-level initialization.
  Run assembly, index, undefined names, architecture, direct and VM checks.
  Drive Chromium positional edits, partial totals, undo/redo and offline
  reload. Compare against D; investigate rather than bless differences.

Freeze the blank record and obtain independent scope review before the
owner pin. After baseline capture use isolated worktrees for independent
writers, with no worker pushes. Keep changes together in meaningful commits.
Independent architecture and behavior reviewers inspect the final diff and
evidence against current main. Require exact-head CI and release preflight
then explicit merge authorization. Check merged HTML against production,
run offline smoke and report on the PR.
