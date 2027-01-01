# Ratchet diagnostics · #1833

Base f15f1dbf5b8121c1dec960a52395eed83a7dff19. One tooling PR for
the contributor issues found in the shadow validation. Do not change
the graph, decision format, authorization policy, workflows, repository
settings, dependencies or shipped application.

1. Replace the unsupported review pagination flag with the existing
   per-record GitHub CLI convention. Test empty, escaped, multiple and
   malformed results. Verify read-only retrieval with the installed CLI.
2. Group the short report by direction, show all writer findings before
   capped detail and count each category. Preserve JSON output and exact
   decision ordering. Replay the recovery and document-data reports.
3. Tell contributors when the ledger matches but an independent review is
   still required. Keep malformed or stale decisions distinct, actionable
   and blocking. Document the review marker and re-run procedure.

Require independent review of architecture and developer experience,
focused controls, full CI, unchanged distribution and release preflight.
The proposed changes to the verifier should be flagged by the installed
shadow comparison. This is not authorization to publish a status, enable
a merge gate, change the reviewer policy or merge this PR.
