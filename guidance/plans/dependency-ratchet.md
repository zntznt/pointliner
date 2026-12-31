# Dependency ratchet · #1833

Baseline e6a7f881792efd66e7c599ee5686766789bec0a9. Tooling only. Compare
the assembled application using the same trusted analyzer for both sides.
One PR; do not close the issue or claim enforcement before live activation.

## Frozen contract

- R01: Track references, distinct caller/target edges, distinct exposed
  bindings and directed domain pairs by name. Any increase in references or
  exposed surface per pair, including a new pair, blocks. A new edge even
  under flat counts requires review. Report cycles and local growth separately.
- R02: Compare to the actual base, not a checked-in numerical ceiling.
  A reduction tightens the next comparison without a baseline update.
- R03: Identify new external writers even under substitutions. Attribute
  owner, caller, target path and operation. Cover assignments, updates,
  deletion, proven collection methods and traceable local aliases. Distinguish
  potential indirect effects and unresolved dynamic cases from proven writes.
- R04: Deterministic actionable output: pair, before/after, caller, binding,
  operation, classification, and local investigation instructions.
- R05: Reject missing history, malformed scripts, ambiguous domains and
  unexpected domain changes. Do not silently treat an unknown base as empty.
- R06: Require independent authorization for exact changes. Record rationale,
  alternatives and permanent or temporary intent. Temporary debt needs expiry
  and a follow-up issue, visible and enforced on later comparisons. No blanket
  allowances. Governance changes require independent review too.
- R07: Repeatable results; stable ordering and explicit domain identities.
- R08: PR code and expectations cannot grant approval. Use trusted base
  logic on data only. Verify actual GitHub constraints. Separate bootstrap,
  activation and live proof from the candidate; no settings changes in this PR.
- R09: Main against itself, internal-only edits and established equivalent
  renames pass. Unproven identity changes require review. Replay historical
  model, variable, engine, mobile, recovery, feature and ordinary fix PRs.
  Classify findings, address false positives, measure runtime and document
  developer workflow, limitations and adoption costs.
- R10: No changes to shipped HTML, runtime, editor, storage or dependencies.

## Delivery

Freeze the blank record, get independent scope review and pin it. Independent
test design precedes implementation. In isolated worktrees parallelize mutation
analysis, policy and governance against a shared interface. Coordinator owns
integration, CI, verification and evidence. Test regressions, substitutions,
reductions followed by regrowth, malformed inputs, stale approvals and
expired debt. No silent scope cuts. Require independent architecture,
adversarial and developer experience reviews of the exact head and base,
green CI and release preflight. Merge only with authorization. Verify merged
HTML against production and offline behavior. Activation of a required check
needs separate authorization and a live positive and negative control.
