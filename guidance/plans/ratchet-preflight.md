# Pointliner Batch 21 — release preflight and independent review

Planning baseline: 22757eaec506dc2c987486b0678fb05142f7c2e9. Follow-up to closed #1833 and #2077. One implementation PR, no application or generated HTML changes. No settings changes, policy relaxation or standing exception.

## Decision before implementation

The trusted base protects tools/check-execution and workflow changes. This PR therefore needs an eligible non-author GitHub user even to ship the preflight correction. Identify a willing eligible reviewer before scheduling the merge. The #2077 exception expired. No reviewer means blocked release, not an automatic fallback.

Use automated review for advice only. Evaluate a separately administered reviewer as a feasibility study: document who controls the decision, who can change the reviewer, how evidence binds to the PR and exact commits, and how removal or reversal is reflected. A second process under the author's account is not independent. The current policy accepts User only. An automation-based authorization path would require its own explicit policy decision and independent approval under the existing rules. Do not build or install it here.

## Order and ownership

1. Coordinator: refresh main, open one planned PR, link #2077, commit plan and empty execution record, secure independent scope review and pin the planning SHA per guidance/execution.md. No implementation before the anchor.
2. Run four bounded lanes in parallel. Isolate writers; reviewers do not implement. Coordinator alone maintains execution evidence.
   - A, release checker: tools/check-execution.mjs. Use verified trusted workflow identity, PR, current base and head, run attempt and actual publication mode. An expected publisher skip is acceptable only with successful comparison and positive evidence publication was disabled. If mode cannot be established reliably, stop for design review. Do not infer it from the skip or a missing status. Preserve ordinary required checks and reject unknown failures.
   - B, reviewer feasibility: read-only assessment above and evidence of a viable current-policy reviewer. No permissions or account changes.
   - C, tests: own checker tests and sanitized rollup fixtures. Replay the actual #2077 result first: it must still fail because compare failed. Add positive and negative cases below. No real approval simulations presented as live evidence.
   - D, rollout: read-only map of trusted run evidence and lifecycle checks. Identify how a decision gets refreshed after approval, dismissal or base movement; document reruns and rollback. No production writes.
3. Integrate related commits on one branch. Reconcile A and D before finalizing the mode check. Run focused tests, assembly and symbol checks, verify unchanged index.html, then full CI. Independent architecture and release-reliability reviews on the exact final pair. Record evidence and rerun preflight against current GitHub state.

## Acceptance matrix

| Evidence | Expected |
| --- | --- |
| All ordinary checks green, trusted compare green, verified shadow mode, only publisher skipped | Pass |
| Actual #2077 rollup: failed compare and skipped publisher | Block |
| Publisher skipped in enabled or unknown mode, unrelated skip, missing or ambiguous evidence, cancelled or pending run | Block |
| Wrong workflow, PR, attempt, base or head; stale success after new commit | Block |
| Publishing enabled, successful comparison and publisher, matching trusted successful status | Pass in fixtures; verify live only after approval |
| Failed comparison, failed publisher, missing required status or ordinary check failure | Block |
| Matching ledger with author only, stale approval, dismissal or changes requested | Block |
| Exact independent approval after valid decision, confirmed on fresh trusted rerun | Pass if all other checks pass |

## Live validation and stop conditions

Use disposable never-merge PRs. Exercise clean change, reduction, intentional growth, valid review, dismissal and changed head. Test changed base with fixtures first; use a real main advance only when available. Re-run trusted checks and verify current reviews before release. Record links, SHAs, observed outcomes and cleanup. Do not claim an untested scenario. If a stale decision could survive until merge, activation remains blocked.

Delivery requires a green ordinary PR in shadow mode, a correctly blocked adverse control, genuine independent approval of protected changes, and passing unmodified release criteria other than the narrowly verified skip. Verify merged tree and production artifact on release. If any criterion is unmet, record the blocker rather than merging by exception.

## Separately authorized rollout

Only after the lifecycle evidence is complete: obtain owner approval to enable publication, verify positive and negative exact-head statuses and observe ordinary PRs. Require a separate owner decision before making the status mandatory. Preserve all existing protections. On mismatch stop rollout, report evidence and request approval to restore the prior configuration. Never silently remove a required check. No unrelated infrastructure work.
