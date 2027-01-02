# Resume a planned change

- [Active command form · PR #2098](execution/active-command-form.md), #1836 and #2097.

- [Shared form keys · PR #2096](execution/shared-form-keys.md), #1836.

- [Dialog keyboard ownership · PR #2095](execution/dialog-key-ownership.md), #1836.

- [Mobile edit toolbar · PR #2093](execution/mobile-edit-toolbar.md), #2092.

- [Key routing · PR #2091](execution/key-routing.md), #1836.

- [Search actions · PR #2090](execution/search-actions.md), #2089.

- [Inline keyboard ownership · PR #2088](execution/inline-keyboard.md), #2087.

- [Calculation repair · PR #2086](execution/calculation-repair.md), #2085.

- [Standalone rename · PR #2084](execution/standalone-rename.md), #2083.

- [Safe point removal · PR #2082](execution/safe-point-removal.md), #2081.

- [Keyboard precedence · PR #2080](execution/keyboard-precedence.md), part of #1836.

- [Keyboard ownership · PR #2079](execution/keyboard-ownership.md), part of #1836.

- [Release preflight · PR #2078](execution/ratchet-preflight.md), follow-up to #1833.

- [Ratchet diagnostics · PR #2077](execution/ratchet-diagnostics.md), part of #1833.

- [Dependency ratchet · PR #2075](execution/dependency-ratchet.md), part of #1833.

- [Engines · PR #2074](execution/engine-ownership.md), part of #1833.

- [Document data · PR #2073](execution/document-data.md), part of #1833.

- [Document model · PR #2072](execution/document-ownership.md), part of #1833.

- [Variable resolution · PR #2071](execution/variable-resolution.md), part of #1833.

- [Math engine · PR #2069](execution/math-engine.md), part of #1833.
  This is the agreed scope. Check the PR branch for progress and GitHub for
  current status. If the branch predates the record, bring main into the
  integration branch before resuming. Do not start a second PR.

## Takeover

Read [the working rules](../AGENTS.md) and the relevant record. Compare its
base, branch and intended outcomes with the current diff, checks, outstanding
reviews, worktrees and active assignments. An owner is a responsibility, not
proof that someone is working. Resolve conflicting claims before dispatch.
Run `node tools/check-execution.mjs` from the root. It reports gaps, **not**
release approval. Resume the first unblocked task. A fresh checkout cannot
see unsent work: publish checkpoints on the existing branch when authorized
or explicitly hand off any unpushed changes.

## Records

Use this for planned multi-part work, not every fix. Copy the shape of the
math record into `guidance/execution/<id>.md` and link it above. If the
record is already on main it is authoritative. Otherwise, open the planned
PR with its design note to get a number. Commit the blank record before
implementation. Relative to the recorded base only the plan, record and
this index may change. After independent scope review, the repository
owner posts a single unedited comment on that PR with this first line:

    Pointliner scope: <id> #<PR number> <full planning commit SHA>

Keep the commit in the branch history; merging main is fine, rewriting
the anchor is not. The owner comment attests to scope review, not release.
PR checks and release preflight use read-only GitHub access and git ancestry
to verify the anchor. Missing history, inaccessible comments, edits or
duplicate pins require investigation, not a new approval inferred from chat.
The default handoff command needs no network.

No machine-specific paths,
private receipts or local sessions. One JSON block per file. Keep the prose
for constraints the checker cannot decide.

The coordinator edits owners, blockers, next action and evidence only. An
empty evidence list means unfinished. Otherwise cite a tracked test or
document as `path: observed result` for each claim. Keep review receipts
outside Git. Dependencies describe acceptance order, not when a writer can
start. Record a concrete next action even when waiting for verification.
Do not silently narrow the original objective, exclusions, review roles,
IDs, dependency list or acceptance criteria. Stop and get a scope decision
if the frozen plan is wrong; this checker does not authorize exceptions.

In PR CI, drift-guards compares records with the base commit. Only the
registered PR may update its progress; its check stays red until evidence is
complete and blockers are cleared. An in-progress record on main does not
block other work. A new record needs its external anchor. A standalone fix
needs neither a record nor coordinator receipts.

## Release

Reviewers must be independent of the implementation and each other. Examine
the actual diff, test results and unresolved findings, not just filled fields.
Integrate current main before final review. After publishing, run from the PR
head with GitHub CLI available:

    node tools/check-execution.mjs --release math-engine /path/to/reviews.json

The local file is an array with one entry per review role, for example:

    { "role": "architecture", "reviewer": "independent-reader-1",
      "head": "<full candidate SHA>", "base": "<full current main SHA>",
      "verdict": "pass",
      "evidence": "<where to find the review and what it verified>" }

Use distinct reviewer identifiers, never an implementation owner. The checker
checks attestations, not identity or the truth of their contents. It reads
GitHub checks; it never approves, pushes or merges. A stale or unavailable
result is not success. Recheck after head or base changes, and merge only the
authorized SHA. Verify the actual merged commit and live artifact; record
the result on the PR, not as a prediction in a commit. For historical records,
the PR is authoritative for merge and release status.
