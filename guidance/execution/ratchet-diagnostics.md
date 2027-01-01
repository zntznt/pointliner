# Ratchet diagnostics

[Plan](../plans/ratchet-diagnostics.md) · #2077 · #1833.

```json
{
  "id": "ratchet-diagnostics",
  "issue": 1833,
  "pr": 2077,
  "branch": "fix/ratchet-review-output",
  "base": "f15f1dbf5b8121c1dec960a52395eed83a7dff19",
  "objective": "Make trusted review diagnostics actionable without changing enforcement.",
  "exclusions": [
    "No graph, authorization, settings, workflow, dependency or runtime changes"
  ],
  "reviews": [
    "architecture",
    "developer-experience"
  ],
  "blockers": [],
  "next": "Verify independent reviews and exact-head CI before preflight. Status publication remains off.",
  "items": [
    {
      "id": "A",
      "owner": "CLI maintainer",
      "accept": "Read paginated review records with the installed CLI. Test empty, multiple, escaped and malformed inputs.",
      "requires": [],
      "evidence": [
        "tools/ratchet-integration.test.mjs: Empty, escaped, 101-record and malformed review controls passed. CLI 2.46.0 retrieved the actual empty review list from #2076."
      ]
    },
    {
      "id": "B",
      "owner": "diagnostics maintainer",
      "accept": "Group by direction, show all writers before capped detail and count each category. Verify unchanged JSON and replay historical reports.",
      "requires": [],
      "evidence": [
        "tools/check-ratchet.mjs: Historical summaries showed all 11 writers on #2051 and all three on #2073. JSON finding order and contents were unchanged."
      ]
    },
    {
      "id": "C",
      "owner": "integrator",
      "accept": "Distinguish a matching decision pending independent approval from invalid decisions. Document marker and reruns. Verify unchanged distribution and focused tests.",
      "requires": [],
      "evidence": [
        "tools/ratchet-authorization.test.mjs: Matching, missing and invalid approval controls passed. All 100 focused tests, assembly and symbol checks passed with unchanged application and workflow files."
      ]
    }
  ]
}
```
