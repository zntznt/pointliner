# Variable resolution and dependency replay · scope (refs #1833)

Source baseline: f20028981e0e0b78bbaf1e89ca7024cf6ceb2330. One product
branch, refactor/variable-resolution. See the [execution record](../execution/variable-resolution.md)
and #2071 for progress.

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

## Registration

The owner pin on #2071 identifies the reviewed planning commit. Follow the
[registration rules](../execution.md) for later batches. A scope review is not
a release approval. Never edit the closed math record to register a new batch.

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
