# Release preflight

[Plan](../plans/ratchet-preflight.md) · #2078 · #1833.

```json
{
  "id": "ratchet-preflight",
  "issue": 1833,
  "pr": 2078,
  "branch": "fix/ratchet-preflight",
  "base": "22757eaec506dc2c987486b0678fb05142f7c2e9",
  "objective": "Distinguish verified shadow publication skips without weakening review or release checks.",
  "exclusions": [
    "No application, settings, eligibility, automatic approval or activation changes"
  ],
  "reviews": [
    "architecture",
    "release-reliability"
  ],
  "blockers": [],
  "next": "Blocked for release: the trusted base lacks mode markers and no eligible non-author GitHub reviewer is available. Obtain an owner decision on installation. Do not activate; live lifecycle validation remains outstanding.",
  "items": [
    {
      "id": "A",
      "owner": "Release checker",
      "accept": "Bind comparison and publication to trusted workflow, PR, base, head, attempt and verified mode. Reject uncertain evidence.",
      "requires": [],
      "evidence": [
        "tools/check-execution.mjs: Verified synthetic shadow and published modes; rejected missing base pin, mismatched attempt, stale status and ambiguous evidence."
      ]
    },
    {
      "id": "B",
      "owner": "Review policy analyst",
      "accept": "Document eligible reviewer availability, independent automation feasibility and release constraints.",
      "requires": [],
      "evidence": [
        "guidance/dependency-ratchet.md: Collaborator check found only the author. Independent review assessment retained human eligibility and advisory-only automation."
      ]
    },
    {
      "id": "C",
      "owner": "Test maintainer",
      "accept": "Replay #2077 and verify positive, negative, stale and ambiguous rollups and review lifecycle with fixtures.",
      "requires": [],
      "evidence": [
        "tools/check-execution.test.mjs: All 14 execution tests passed, including the #2077 failure pattern. Existing review controls passed for stale, dismissed and superseded approvals."
      ]
    },
    {
      "id": "D",
      "owner": "Rollout analyst",
      "accept": "Map trusted evidence, rerun, clean and adverse live validation, activation and rollback procedure.",
      "requires": [],
      "evidence": [
        "guidance/dependency-ratchet.md: Run 53086372424 confirmed a successful comparison and skipped publication without mode markers. Documented fresh events, full reruns and rollback conditions."
      ]
    },
    {
      "id": "E",
      "owner": "Coordinator",
      "accept": "Integrate lanes, verify focused suites, assembly, symbols and unchanged distribution. Document live gaps; full CI, live controls and eligible approval required before release.",
      "requires": [
        "A",
        "B",
        "C",
        "D"
      ],
      "evidence": [
        "guidance/code-index.md: Assembly and symbol checks passed with 2576 declarations. 93 focused architecture and ratchet tests plus 14 execution tests passed. No application changes. Live approval and new marker validation remain outstanding."
      ]
    }
  ]
}
```
