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
  "next": "Pin reviewed scope, design independent negative controls and implement trusted comparison.",
  "items": [
    {
      "id": "R01",
      "owner": "graph",
      "requires": [],
      "accept": "Track references, distinct caller/target edges, distinct exposed bindings and directed domain pairs by name. Any increase in references or exposed surface per pair, including a new pair, blocks. A new edge even under flat counts requires review. Report cycles and local growth separately.",
      "evidence": []
    },
    {
      "id": "R02",
      "owner": "policy",
      "requires": [],
      "accept": "Compare to the actual base, not a checked-in numerical ceiling. A reduction tightens the next comparison without a baseline update.",
      "evidence": []
    },
    {
      "id": "R03",
      "owner": "mutation",
      "requires": [],
      "accept": "Identify new external writers even under substitutions. Attribute owner, caller, target path and operation. Cover assignments, updates, deletion, proven collection methods and traceable local aliases. Distinguish potential indirect effects and unresolved dynamic cases from proven writes.",
      "evidence": []
    },
    {
      "id": "R04",
      "owner": "reporting",
      "requires": [],
      "accept": "Deterministic actionable output: pair, before/after, caller, binding, operation, classification, and local investigation instructions.",
      "evidence": []
    },
    {
      "id": "R05",
      "owner": "integration",
      "requires": [],
      "accept": "Reject missing history, malformed scripts, ambiguous domains and unexpected domain changes. Do not silently treat an unknown base as empty.",
      "evidence": []
    },
    {
      "id": "R06",
      "owner": "governance",
      "requires": [],
      "accept": "Require independent authorization for exact changes. Record rationale, alternatives and permanent or temporary intent. Temporary debt needs expiry and a follow-up issue, visible and enforced on later comparisons. No blanket allowances. Governance changes require independent review too.",
      "evidence": []
    },
    {
      "id": "R07",
      "owner": "policy",
      "requires": [],
      "accept": "Repeatable results; stable ordering and explicit domain identities.",
      "evidence": []
    },
    {
      "id": "R08",
      "owner": "integration",
      "requires": [],
      "accept": "PR code and expectations cannot grant approval. Use trusted base logic on data only. Verify actual GitHub constraints. Separate bootstrap, activation and live proof from the candidate; no settings changes in this PR.",
      "evidence": []
    },
    {
      "id": "R09",
      "owner": "calibration",
      "requires": [],
      "accept": "Main against itself, internal-only edits and established equivalent renames pass. Unproven identity changes require review. Replay historical model, variable, engine, mobile, recovery, feature and ordinary fix PRs. Classify findings, address false positives, measure runtime and document developer workflow, limitations and adoption costs.",
      "evidence": []
    },
    {
      "id": "R10",
      "owner": "integration",
      "requires": [],
      "accept": "No changes to shipped HTML, runtime, editor, storage or dependencies.",
      "evidence": []
    }
  ]
}
```
