# Document model ownership · #1833

Start from de9c0d65d767013b8c32595a0b7908dbcef6e71f. Keep one offline HTML
artifact and one integration branch. This is relocation and enforcement,
not a new model, cache algorithm, rendering policy or file format.

1. Capture observable tree, cache and restoration behavior before moving code.
   Check root vs missing parents, path order, ancestor exclusion, reused IDs,
   stale IDs and measured heights after eviction, and map identity after rebuild.
2. Split the mixed document-model fragment into ordered parts under
   src/legacy/document-model/. Co-locate nodeMap and parentMap with the seven
   tree operations now in units-appearance-dates. Keep the shareable shell early,
   factories hoisted, and view state, file binding and selection separately
   identifiable. No new runtime import or order-sensitive top-level read.
3. Give the cache registry, shared generation, document edit owner and reset
   function one lifecycle home. An edit advances both generations without
   clearing swap-only entries. A reset flushes those entries without marking an
   edit. Leave cache tenants, day rollover and writer scheduling with callers.
4. Guard assembly, dependency limits and ownership, including negative
   fixtures. Preserve existing model and cache tests. Verify targeted browser
   deletion, undo/redo, replacement, restoration and offline operation, plus
   build, symbol index, undefined names, VM, direct and architecture checks.
5. Independent architecture and behavior review must inspect the final diff.
   Run preflight after exact-head CI. Obtain explicit authorization to merge.
   Verify live HTML and offline reload after merge. #1833 remains open.

The coordinator owns integration, manifest, generated files, shared tests
and evidence. Independent writers handle source partition and lifecycle
placement on separate worktrees. Keep the old application as the behavioral
oracle; no changes to serialized documents, UI or unrelated domains.
