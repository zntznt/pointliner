# Variable resolution and dependency replay · proposed scope (refs #1833)

Source baseline: f20028981e0e0b78bbaf1e89ca7024cf6ceb2330. Planning only.
One product branch, refactor/variable-resolution. No product PR or active
assignments yet. Reconcile main, open PRs, quota and active work before starting.

## Outcome

Make variable binding, resolution and incremental replay testable without an
editor or document. Editing a declaration must affect the right references,
in order, without re-rolling picks or re-evaluating every previous formula.
Keep a single offline HTML artifact. No new syntax, UI, storage, invalidation
scheme, cross-document semantics, grammar, or distribution engine.

Example: a point declares price = 2, uses it, changes it to 5, then uses it
again. The two uses should still read 2 and 5. Undo, redo and offline reload
must keep the correct values. Whole-document lookup and point-local lookup
intentionally differ; do not make every reader use the last declaration.

## Before editing

The existing release checker needs a numbered record on main. It cannot
verify a new record against itself. Do not guess a PR number, modify the
closed math record, silently skip preflight or mark the work complete.
Choose the registration path before implementation. Preferred for one PR:
freeze an independently verified planning commit on the same branch, pin
its immutable SHA and PR identity outside the candidate in the issue, and
support that reference explicitly in both CI and release preflight. Require
an independent approval of that anchor, verify ancestry and fail closed on
missing or changed evidence. Keep main authoritative for existing records.
Test scope removal, changed acceptance, foreign PR and stale anchor rejection.
This requires an explicit workflow decision; it is not supported today.
Alternative without changing policy: register scope on main separately via
the existing process. No automatic release or bypass of existing checks.

## Work breakdown

- D / independent evidence. Freeze actual outputs on the pinned base before
  writers start. Existing reference walks in tests/test.mjs call resolveVarDefs
  too: retain those traversal tests but add fixed expected outputs independent
  of the candidate. Compare own keys in insertion order, missing vs undefined,
  values, cycles, shadowing, dependency reads, distribution metadata and
  evaluation counts. Record first divergent seed and input. No goldens from
  refactored code. Cover ordinary documents, explicit foreign roots, packs,
  column projections, token positions, redeclaration and cycles.
- A / declaration state. Own variable-collection.js, a standalone declaration
  state core and direct tests. Share the accumulator used by collectVars and
  varDeclState. First sight fixes order; last declaration replaces the value
  and clears obsolete pick, distribution and property records. Keep tree
  walking, stable fallback for self-redeclarations (#1870), event tracking,
  plugin access, root identity and cache publication in adapters.
- B / resolver. Own variable-resolution.js, a standalone resolver core and
  direct tests. Keep resolveVarDefs as the compatible entry point. Pass in
  expression evaluation and a scope factory: Proxy is not permitted inside
  current cores. Keep property-first lookups and lazy reads. Preserve distinct
  presence checks and ordered reads, transitive invalidation, unresolved
  forward references, null-prototype maps, cycle membership, frozen numeric
  vs text picks and the shared reverse index. Do not prune old reverse edges
  as part of this move. Never weaken the global allowlist.
- C / real editor paths. Own focused browser fixtures only. Exercise edits,
  positional references, undo, redo, table projection and offline reopen.
  Verify actual rendered values, saved text and unchanged frozen picks. Use
  existing fixtures when adequate. No redesign.
- E / coordinator. After D capture, parallelize A, B and C in separate
  worktrees. Integrate A then B, replay D and C, own shared loader names,
  generated HTML, symbol index, mutations, architecture guards and execution
  record. Only the coordinator publishes. No implementation PR per lane.

## Release criteria

1. Test duplicate names, forward and missing reads, chains, diamonds, self
   and mutual cycles, property precedence (#1657), pack overrides (#585),
   distributions (#952), repeated names within one point (#767) and column
   names. Independent baseline, fresh recomputation and incremental results
   must agree where the semantics are the same.
2. Show failures when a missing-name dependency is dropped, an earlier token
   sees a later value, or a replacement inherits an old pick. Check no replay
   advances randomness. Keep one document walk per cache generation and the
   existing 200-declaration chain bound of 610 evaluations. Do not substitute
   wall-clock timing for these invariants.
3. Reject document or cache reads in cores with a negative fixture. Verify
   build reproducibility, symbol index, undefined names, architecture,
   direct and VM suites, focused Chromium and offline reload. No unexplained
   generated changes. File unrelated baseline bugs separately.
4. Two independent reviewers assess architecture and behavior against
   the exact candidate and base. Resolve findings, run the documented
   preflight after final CI, obtain merge authorization, then verify the
   published HTML against merged main. Keep #1833 open for later work.
