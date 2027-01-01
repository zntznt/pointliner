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
  "next": "Confirm scope independently and pin; verify local CLI compatibility and historical output.",
  "items": [
    {
      "id": "A",
      "owner": "CLI maintainer",
      "accept": "Read paginated review records with the installed CLI. Test empty, multiple, escaped and malformed inputs.",
      "requires": [],
      "evidence": []
    },
    {
      "id": "B",
      "owner": "diagnostics maintainer",
      "accept": "Group by direction, show all writers before capped detail and count each category. Verify unchanged JSON and replay historical reports.",
      "requires": [],
      "evidence": []
    },
    {
      "id": "C",
      "owner": "integrator",
      "accept": "Distinguish a matching decision pending independent approval from invalid decisions. Document marker and reruns. Verify unchanged distribution and focused tests.",
      "requires": [],
      "evidence": []
    }
  ]
}
```
