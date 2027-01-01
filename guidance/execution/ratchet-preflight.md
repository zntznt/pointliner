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
  "next": "Review and pin scope. Release requires an eligible non-author GitHub review, not yet available.",
  "items": [
    {
      "id": "A",
      "owner": "Release checker",
      "accept": "Bind comparison and publication to trusted workflow, PR, base, head, attempt and verified mode. Reject uncertain evidence.",
      "requires": [],
      "evidence": []
    },
    {
      "id": "B",
      "owner": "Review policy analyst",
      "accept": "Document eligible reviewer availability, independent automation feasibility and release constraints.",
      "requires": [],
      "evidence": []
    },
    {
      "id": "C",
      "owner": "Test maintainer",
      "accept": "Replay #2077 and verify positive, negative, stale and ambiguous rollups and review lifecycle with fixtures.",
      "requires": [],
      "evidence": []
    },
    {
      "id": "D",
      "owner": "Rollout analyst",
      "accept": "Map trusted evidence, rerun, clean and adverse live validation, activation and rollback procedure.",
      "requires": [],
      "evidence": []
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
      "evidence": []
    }
  ]
}
```
