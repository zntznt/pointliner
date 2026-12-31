# Working on Pointliner

Read [CLAUDE.md](CLAUDE.md) for technical rules, tests and PR requirements.
Standalone fixes follow that process without a batch record.

Before implementation, after compaction, on takeover and before release,
read the relevant plan via [guidance/execution.md](guidance/execution.md).
Find the issue's open PR and check its branch, current head, checks and active
workers against the plan. Never duplicate uncertain assignments or treat an
inherited approval as authorization.

- Group related work by outcome, not commit count. Freeze deliverable IDs and
  acceptance checks on the issue or PR. Record why a split is necessary and
  get agreement before cutting scope.
- Parallelize independent work when useful. Give every worker these instructions, an isolated worktree and explicit
  ownership. Workers return changes and evidence without pushing or merging.
- The coordinator alone updates `guidance/execution/<id>.md` on the integration
  branch. Run `node tools/check-execution.mjs` and commit meaningful checkpoints
  with the work. Before handoff, publish to the existing branch if authorized
  or flag unpushed work. Leave a concrete next action and any blockers.
- Before merge, compare the full candidate with the original scope and run
  `node tools/check-execution.mjs --release <id> <reviews.json>`. Require
  independent review and passing checks for the current head. Missing evidence
  blocks release. After merge, verify the merge commit and production artifact
  against merged main and report the result on the PR.
- Keep private infrastructure details, host names, session links and agent
  attribution out of tracked files, commits and PRs.
