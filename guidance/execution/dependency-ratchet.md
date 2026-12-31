# Dependency ratchet

[Plan](../plans/dependency-ratchet.md) · #2075 · #1833.

```json
{
  "id": "dependency-ratchet",
  "issue": 1833,
  "pr": 2075,
  "branch": "ci/dependency-ratchet",
  "base": "e6a7f881792efd66e7c599ee5686766789bec0a9",
  "objective": "Prevent unreviewed cross-domain growth and new external writers using the trusted base.",
  "exclusions": [
    "No changes to runtime or artifact",
    "No repository protection settings changes or blanket exceptions"
  ],
  "reviews": [
    "architecture",
    "adversarial",
    "developer-experience"
  ],
  "blockers": [],
  "next": "Obtain three independent reviews and exact-head CI before preflight. Verify live controls and reviewer availability separately before requesting ruleset activation.",
  "items": [
    {
      "id": "R01",
      "owner": "graph",
      "requires": [],
      "accept": "Track references, distinct caller/target edges, distinct exposed bindings and directed domain pairs by name. Any increase in references or exposed surface per pair, including a new pair, blocks. A new edge even under flat counts requires review. Report cycles and local growth separately.",
      "evidence": [
        "tools/ratchet-controls.test.mjs: Directional growth, surface changes, edge swaps and internal/cycle reporting passed. All 306 ordered pairs measured."
      ]
    },
    {
      "id": "R02",
      "owner": "policy",
      "requires": [],
      "accept": "Compare to the actual base, not a checked-in numerical ceiling. A reduction tightens the next comparison without a baseline update.",
      "evidence": [
        "tools/ratchet-integration.test.mjs: Real commit comparison passes a reduction; reference regrowth on the reduced ceiling fails in independent controls."
      ]
    },
    {
      "id": "R03",
      "owner": "mutation",
      "requires": [],
      "accept": "Identify new external writers even under substitutions. Attribute owner, caller, target path and operation. Cover assignments, updates, deletion, proven collection methods and traceable local aliases. Distinguish potential indirect effects and unresolved dynamic cases from proven writes.",
      "evidence": [
        "tools/ratchet-mutations.test.mjs: Direct, path, collection, alias, shadow and uncertainty controls passed; baseline 247 distinct external writer signatures."
      ]
    },
    {
      "id": "R04",
      "owner": "reporting",
      "requires": [],
      "accept": "Deterministic actionable output: pair, before/after, caller, binding, operation, classification, and local investigation instructions.",
      "evidence": [
        "guidance/dependency-ratchet.md: Documented pair and caller diagnostics, new uncertainty summary, JSON investigation and exact review procedure."
      ]
    },
    {
      "id": "R05",
      "owner": "integration",
      "requires": [],
      "accept": "Reject missing history, malformed scripts, ambiguous domains and unexpected domain changes. Do not silently treat an unknown base as empty.",
      "evidence": [
        "tools/ratchet-integration.test.mjs: Missing and reversed history, malformed scripts, invalid ledger and domain identity controls fail closed."
      ]
    },
    {
      "id": "R06",
      "owner": "governance",
      "requires": [],
      "accept": "Require independent authorization for exact changes. Record rationale, alternatives and permanent or temporary intent. Temporary debt needs expiry and a follow-up issue, visible and enforced on later comparisons. No blanket allowances. Governance changes require independent review too.",
      "evidence": [
        "tools/ratchet-authorization.test.mjs: Exact decisions, independent review, stale and withdrawn evidence, expiry and reviewed closure controls passed."
      ]
    },
    {
      "id": "R07",
      "owner": "policy",
      "requires": [],
      "accept": "Repeatable results; stable ordering and explicit domain identities.",
      "evidence": [
        "tools/ratchet-controls.test.mjs: Repeated reports matched, with stable named directions and deterministic order."
      ]
    },
    {
      "id": "R08",
      "owner": "integration",
      "requires": [],
      "accept": "PR code and expectations cannot grant approval. Use trusted base logic on data only. Verify actual GitHub constraints. Separate bootstrap, activation and live proof from the candidate; no settings changes in this PR.",
      "evidence": [
        ".github/workflows/dependency-ratchet.yml: Base-only execution and separate publisher passed actionlint and structural tests. Proposed policy did not execute in the Git fixture. Shadow mode by default; publication switch absent. Live activation pending; eight existing required checks and only one collaborator verified."
      ]
    },
    {
      "id": "R09",
      "owner": "calibration",
      "requires": [],
      "accept": "Main against itself, internal-only edits and established equivalent renames pass. Unproven identity changes require review. Replay historical model, variable, engine, mobile, recovery, feature and ordinary fix PRs. Classify findings, address false positives, measure runtime and document developer workflow, limitations and adoption costs.",
      "evidence": [
        "guidance/ratchet-calibration.md: Replayed eight merges, classified all outcomes, measured runtime and documented review cost. Equivalent rename and internal-only controls passed."
      ]
    },
    {
      "id": "R10",
      "owner": "integration",
      "requires": [],
      "accept": "No changes to shipped HTML, runtime, editor, storage or dependencies.",
      "evidence": [
        "index.html: Byte identical to e6a7f881, no src or dependency changes. Build, symbol index, whitespace and 97 focused checks passed."
      ]
    }
  ]
}
```
