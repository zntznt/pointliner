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
  "next": "Require independent reviews, green CI and release preflight for the current head. Merge only after approval. Report verified paths and limitations on #1836.",
  "items": [
    {
      "id": "A",
      "owner": "Inventory",
      "accept": "Map document, editor and competing local handlers including runtime registrations, capture, observers and repairs.",
      "requires": [],
      "evidence": [
        "guidance/key-routing-map.md: Two fresh boots and repeated document swaps and reopen cycles confirmed four document captures and one bubble, distinguishing observation, repair, claims and fallback."
      ]
    },
    {
      "id": "B",
      "owner": "Characterization",
      "accept": "Record baseline gestures and order challenges including stopped propagation, redispatched Escape and focus recovery. Distinguish synthetic controls.",
      "requires": [],
      "evidence": [
        "tests/browser.mjs: On unchanged main both capture orders retained a stale menu loan after a stopped key. Search and All commands lost immediate typing. A claimed Escape dismissed Guide. Synthetic and real controls distinguished."
      ]
    },
    {
      "id": "C",
      "owner": "Routing",
      "accept": "Explicitly resolve competing paths using the agreed policy. Preserve composition, local controls, single dismissal, app exceptions and cleanup. Prove with driven checks and pure tests.",
      "requires": [
        "A",
        "B"
      ],
      "evidence": [
        "tests/core/keyboard-precedence.test.mjs: Covered the full popup state matrix against window claims. Driven cases verify single dismissal, current-point commands, guarded choices, held arrows, composition and immediate input."
      ]
    },
    {
      "id": "D",
      "owner": "Interaction",
      "accept": "Compare desktop and narrow keyboard workflows in both themes. Preserve caret, native editing and drafts. Record limitations.",
      "requires": [
        "B",
        "C"
      ],
      "evidence": [
        "tests/browser.mjs: Captures in both themes at 320, 390 and 1366 restored the original point at offset 6 after both immediate characters. Draft, range and native field checks passed. WebKit behavior and native limits documented in the map."
      ]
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
      "evidence": [
        "tests/mutants.json: All 13 changed guards killed their mutants. Assembly current, dependency comparison clean. 2887 unit and architecture checks, 72 focused Chromium cases including all 28 #1836 regressions plus a nested form control passed. No automatic issue closure."
      ]
    }
  ]
}
```
