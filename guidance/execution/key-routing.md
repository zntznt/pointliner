# Key routing

[Plan](../plans/key-routing.md) · #2091 · #1836.

```json
{
  "id": "key-routing",
  "issue": 1836,
  "pr": 2091,
  "branch": "refactor/key-routing",
  "base": "6907f8b258bed5113309b98ddb828603e138b525",
  "objective": "One command per keyboard gesture, independent of listener registration order. Return focus to the intended target.",
  "exclusions": [
    "No new keys, global handler rewrite, unrelated mobile toolbar or style work, storage or release tooling changes."
  ],
  "reviews": [
    "architecture",
    "behavior"
  ],
  "blockers": [],
  "next": "Freeze runtime inventory and baseline controls before implementation.",
  "items": [
    {
      "id": "A",
      "owner": "Inventory",
      "accept": "Map document, editor and competing local handlers including runtime registrations, capture, observers and repairs.",
      "requires": [],
      "evidence": []
    },
    {
      "id": "B",
      "owner": "Characterization",
      "accept": "Record baseline gestures and order challenges including stopped propagation, redispatched Escape and focus recovery. Distinguish synthetic controls.",
      "requires": [],
      "evidence": []
    },
    {
      "id": "C",
      "owner": "Routing",
      "accept": "Explicitly resolve competing paths using the agreed policy. Preserve composition, local controls, single dismissal, app exceptions and cleanup. Prove with driven checks and pure tests.",
      "requires": [
        "A",
        "B"
      ],
      "evidence": []
    },
    {
      "id": "D",
      "owner": "Interaction",
      "accept": "Compare desktop and narrow keyboard workflows in both themes. Preserve caret, native editing and drafts. Record limitations.",
      "requires": [
        "B",
        "C"
      ],
      "evidence": []
    },
    {
      "id": "E",
      "owner": "Integration",
      "accept": "Run sibling census, pins, mutation, assembly and dependency checks. Document remaining paths and issue disposition. Independent reviews, CI and preflight required.",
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
