# Ratchet calibration at e6a7f881

Run `node tools/ratchet-history.mjs --details` with full Git history. Each
row compares one merge to its first parent using the **same** present-day
analyzer, without loading historical tooling or granting retroactive approval.
Counts below are findings, not the number of added references. Pair columns
count directions with growth. One decision can cover the exact set for a PR.

| PR | Net cross refs | Pairs up | Surfaces up | New edges | New writers | Interpretation |
|---|---:|---:|---:|---:|---:|---|
| #2051 recovery | +130 | 11 | 5 | 81 | 11 | Review: ten assignments in applyRecoveredView plus revisionBackupFailed in adoptDocWithRestorePoint. Net writer growth alone was only one. |
| #2053 Explain totals | +14 | 9 | 5 | 18 | 0 | Review: audit, pill and folder calls introduce two new directions. |
| #2054 mobile input | +15 | 8 | 5 | 11 | 0 | Review: keyboard, capture and edit-bar integration plus total UI. |
| #2060 search fix | 0 | 0 | 0 | 0 | 0 | Pass: one additional internal reference. |
| #2071 variable resolution | 0 | 0 | 0 | 0 | 0 | Pass: four additional internal references. |
| #2072 document model | −11 | 16 | 16 | 238 | 0 | Review: moving lookup ownership reattributes existing callers. |
| #2073 document data | −17 | 26 | 25 | 197 | 3 | Review: expandAggExpr now accesses the session RNG and clears and sets the simulation memo across a boundary. |
| #2074 engines | — | — | — | — | — | Stop: added Engines. Requires a separately reviewed domain migration before comparison. |

Two pass, five require review and one requires a policy migration. A review
request does **not** imply a bad change. Reattribution in #2072 and #2073 is
intentional, not hundreds of new function calls. The named pair boundaries
really changed; accepting net reductions alone would conceal that change.
Large relocations are expensive to review. Group by source and owner, inspect
the underlying diff and use the JSON output to avoid hand-copying entries.
Unique equivalent function renames retain their identities; unmatched
changes stay visible. Only new uncertain sites appear in the short report
rather than flooding every PR with existing argument passing.

The initial graph has 18 domains, 306 possible ordered pairs, 248 active,
7,334 cross references, 4,971 distinct edges, 2,483 pair-specific exposed
bindings, 247 distinct external writer signatures, 901 uncertain sites and
11 multi-binding cycles. Writer signatures include property and collection
operations, unlike the earlier count of 127 direct assignment references.
These figures describe a snapshot, not ceilings. Local Node 22 timings:
roughly 2.5 seconds for an identical tree (single parse) and 23 seconds for
all eight historical comparisons with shared revisions reused. CI checkout
and dependency installation are extra.
