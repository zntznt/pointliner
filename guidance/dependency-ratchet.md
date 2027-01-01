# Reviewing cross-domain dependencies

A domain is the named region of the assembled classic script under a DOMAIN
banner. This is a static model of references, not a claim about runtime calls.
No dependency budget lives in this file. The PR base is the budget.

## Reproduce a comparison

Use a trusted checkout with the pinned CI dependencies and the proposed commits
available locally. Do not run a contributor's scripts to decide their approval.

```sh
git fetch origin main
npm ci --ignore-scripts --prefix tools/ci
base=$(git rev-parse origin/main)
pr=2075  # replace with the proposal number
git fetch --no-tags origin "refs/pull/$pr/head"
head=$(git rev-parse FETCH_HEAD)
printf 'Comparing %s to %s\n' "$base" "$head"  # check against GitHub
node tools/check-ratchet.mjs "$base" "$head"
node tools/check-ratchet.mjs "$base" "$head" --json > comparison.json
node --test --test-concurrency=1 tools/ratchet-*.test.mjs
```

The head must contain the base. A nonzero exit means **not approved**.
The JSON report is still emitted when the comparison works but review is due.
No JSON means investigate the input or analyzer first. Local mode does not
fetch reviews or grant exceptions. The comparison uses committed files only.
For an individual binding, run `node tools/architecture-map.mjs NAME` on the
corresponding trusted build. The summary groups findings by direction. All new writers appear first.
Only non-writer details are limited (30 entries and three examples per
growth entry). Use JSON for every finding in its original decision order.
The CLI reads paginated reviews without requiring `gh api --slurp`.

## What to do when a change fails

1. Read the directional pair, then the caller and target. For instance, two
   reads of one binding instead of one increase `references`. A new distinct
   binding can increase `surface` even if total reads stay flat. The first
   relationship for a previously empty pair starts at zero.
2. A new caller-to-binding `edge` or a new `writer` requires review even if
   something else disappears. Check whether the owning domain already has
   an operation you can use. Do not move a banner to silence a finding.
3. If intentional, explain the design, use the exact findings below and
   request independent review. Reductions need no record and become the
   next ceiling. Removing stale dependencies never creates reusable credit.
4. A new, renamed or missing domain is not an ordinary exception. Stop and
   first review a separate, explicit identity migration in the trusted policy.
   Missing history, ambiguous input or unreadable decisions are not waivable.

Names, not line numbers or banner positions, identify endpoints. A unique
function or function-valued initializer renamed in the same domain with
identical surrounding source retains identity when both names are otherwise
absent. Ambiguous renames and simultaneous body changes are not guessed.
Top-level effects use `@top`. Nested functions share their top-level owner.
Cycle counts are multi-binding strongly connected components; internal
reference growth and cycles are informational, not extra gates.

### State ownership

Writers include the operation and statically known property path, not just
the number of assignments. A binding write has path `.`. Destructuring,
updates, deletion, loops, simple aliases and recognized built-in collection
mutators are inspected. Ordinary built-ins and static binding identity are
assumed. Unknown keys, uncertain aliases, possible mutators and argument
passing are warnings, not proof. Review `newWarnings` first; `warnings` includes
legacy sites. This is not heap or interprocedural analysis. Dynamic dispatch,
reflection, proxies, method overrides, indirect returns and effects hidden
inside called functions may be missed or misattributed. The graph measures
references to application bindings, not browser globals.

## Exact change records

Append to [architecture-decisions.json](architecture-decisions.json). Never
edit old rows. For a single permanent decision covering all findings, start
with this draft, inspect every entry and fill both explanations:

```sh
jq '{base, findings, rationale:"", alternatives:"", intent:"permanent"}' comparison.json
```

The ordered findings must match the current comparison exactly. No wildcard
or spare allowance. For temporary work use `"intent":"temporary"` and add
`"expires":"YYYY-MM-DD"` and `"followUp":"#123"` with a real issue. Open debt
is reported on subsequent checks and blocks from the UTC expiry day. To close
it, append a row with the current `base`, `resolves` (one-based original
record number) and `rationale`. Reviewers verify the issue and removal or
explicit permanent adoption; a note does not prove remediation. Put closures
before a new finding decision. Expiry is evaluated when a check runs, not
by a background timer.

Changes to decisions or protected tooling (including tests, CI lockfiles
and workflows) require an independent GitHub **Approve** review, even if
the product is unchanged. Governance-only changes do not need a fabricated
finding. The latest decisive review from an eligible human owner, member or
collaborator other than the PR author must be on this head, with exactly:

```text
Pointliner ratchet: <full-base-sha> <full-head-sha>
```

Use the actual IDs, not bracketed placeholders. “Decision matches the
findings” means the record is valid, **not** approved. The local command
cannot establish GitHub approval and still exits nonzero. A stale base or
mismatched record needs correction before requesting review. After approval
or dismissal, open **Actions → Trusted dependency ratchet**, select the run
for the current proposal and re-run all jobs. A review alone does not trigger
another comparison. If the base or head changes, refresh the decision
and obtain fresh review. A PR comment, local receipt or author approval is
insufficient. Without another eligible reviewer, change the implementation
to avoid the violation or arrange independent review; there is no override.

## Trust and activation

The [trusted workflow](../.github/workflows/dependency-ratchet.yml) runs from
the default branch for PRs targeting main. Only the base is checked out.
The proposed commit is fetched as Git objects; the trusted comparison reads
HTML and ledger blobs and path changes, never proposed code as a module.
Only the separate publisher gets status-write permission. The normal PR
suite runs the proposed tests but is not the authorization source.

### Release evidence

The release checker pins the reviewed workflow blob from the **base**. A
proposal cannot install its own proof. If the base lacks markers, or the
pin and base disagree, stop for owner review. Do not substitute the head
workflow. Review changes to the pin and workflow together. In particular,
#2078 cannot certify its own installation using the previous workflow.

Inspect the latest full attempt for this head. Its comparison must succeed
and record the PR number, event base and head, and attempt in exactly one
successful mode step. The opposite step must be skipped.

- **Shadow:** only the matching publisher may be skipped. A missing status
  or today's repository variable value is not proof of the mode at run time.
- **Publishing:** the publisher must succeed. The current head's latest
  `dependency-ratchet` status must be successful and link to this attempt.
  A status alone never substitutes for the trusted comparison. Other jobs
  can share the same publisher identity.

After a review, dismissal or reversal, rerun **all** jobs and recheck live
reviews immediately before merging. A green run is not a subscription to
review changes. A moved base or head requires a new PR event for that pair,
not a rerun of the old event. Confirm eligibility again if access changed.

### Who can approve

If the author is the only eligible collaborator, protected changes cannot
ship under this policy. A second process under the author's account is not
independent. Automated reviews are advisory. A future approval service would
need independent control of deployment, rules and credentials, auditable
decisions bound to repository, PR and both commits, and live invalidation
after reversal, access removal or commit movement. Changing eligibility
requires separate policy approval under the existing rules.

### Rollout

On disposable, never-merge PRs record the exact pair, attempt and outcome
for a clean change, reduction, growth, valid approval, dismissal, and head
and base movement. Verify failures as well as successes; close and remove
the test branches. Do not activate if stale approvals can still survive.

Obtain owner approval before setting `POINTLINER_RATCHET_PUBLISH` to
`true`. Verify successful and failed statuses on their exact heads and
observe ordinary PRs. Obtain separate approval before requiring the status.
On mismatch stop, report the evidence, and request approval to restore the
prior configuration. Never silently remove a required check.

See [calibration](ratchet-calibration.md) for the measured adoption cost.
