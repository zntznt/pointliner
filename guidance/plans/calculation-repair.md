# Batch 26 — Repair the calculation the writer asked for

#2085 · Baseline a1cc800e96311f8370215dc89a49ed229c8f7d02. One outcome: an unmatched calculation should describe the missing input and lead to a fix without changing the question. E2 + E1 from the independent review.

## Reproduced on shipping HTML
Chromium 131 in a disposable profile, seeded after indexing, real + Total click and Enter in the column field. Expenses with Train 80 and Guesthouse 140: avg(cost), min(cost), max(cost) each propose amount, then add sum(amount)=220 and leave the existing formula empty. sum(cost) correctly proposes cost and resolves to 220. In both doc and document scopes, absent cost gives unqualified 0 for sum/avg and divide-by-zero for min/max. Supplying cost 80 elsewhere gives 80 for all four.

## Decisions and acceptance
1. A repair fills missing inputs, never rewrites the expression or adds a second calculation. For eligible bare-number children and an unambiguous direct-child property, offer a property-specific action, not a promise to total. Show the target key and proposed conversion before committing. Retain the existing property name, formula identity, formatting and child IDs. Same-key reducers can share a conversion. Results: average 110, min 80, max 140, sum 220. Changing 140 to 160 subsequently updates the average to 120.
2. An independent request to total a list without a formula still offers + Total and its existing editable key. Do not guess between different target keys, or infer a repair from unrelated, malformed, scalar, scoped-search or compound expressions. Provide truthful guidance; require explicit target choice if offering conversion. Never overwrite existing properties. Revalidate on submission before history or writes. Cancel, invalid input and a stale selection leave document and history untouched. One undo restores exact prose and formula; redo and OPML round-trip preserve the result.
3. Match diagnostics to actual evaluation scope, including doc/document. Empty means no matching values, not a measured zero or division failure. Name the property and scope, with a relevant next step in visible and accessible feedback. Preserve arithmetic identities and check semantics. Verify missing → 0 present → 80 → missing, partial/unreadable data, genuine 1/0, invalid scopes, numeric min/max, quoted searches and existing self/children/subtree/depth behavior. No extra per-pill document walk; reuse canonical parsing and indexed evaluation evidence where possible. No schema or syntax changes.

## Execution
One PR with independent scope review before implementation. Use isolated worktrees.
- A — browser characterization. Own red fixtures, keyboard and pointer interaction, cancellation, history, OPML and live edit checks.
- B — conversion policy. Own row-authoring.js and pure tests for eligibility, key selection, ambiguity and atomic conversion. Reuse existing bare-number safety rules.
- C — diagnosis. Own aggregate-diagnostics.js and scope tests; trace how the evaluator distinguishes empty, unreadable, zero and errors. Do not change arithmetic to fix display.
- D — Interaction design. Own action/dialog wording, visual and accessibility review, row-actions.js and math-pill.js integration after B/C contracts. Inspect light/dark, narrow touch and desktop, keyboard focus, tooltip and announcement consistency. Do not introduce another interface.
- E — coordinator. Coordinate interfaces, merge by outcome, regenerate HTML/index, run mutations and dependency checks. Require independent exact-head architecture and behavior reviews, visual sign-off, CI, release preflight, separate approval, then production byte comparison. Rollback by reviewed revert.

A–D investigate concurrently; A freezes reproductions before product edits. B/C proceed independently, D integrates once contracts agree. No unrelated search, picker, keyboard, rename, saved-search or coaching fixes. Escalate if meeting acceptance requires changing saved math behavior or broad engine work.
