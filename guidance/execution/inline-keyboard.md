# Inline keyboard ownership

[Plan](../plans/inline-keyboard.md) · #2088 · #2087.

```json
{
  "id": "inline-keyboard",
  "issue": 2087,
  "pr": 2088,
  "branch": "fix/inline-keyboard",
  "base": "c5a24ed62cbac89e5e3de76500462dd3fcfdae4f",
  "objective": "Return keyboard ownership to writing after dismissing a grid or cancelling a guided trigger.",
  "exclusions": [
    "No keymap rewrite, new UI, schema changes or unrelated menu or search fixes."
  ],
  "reviews": [
    "architecture",
    "behavior"
  ],
  "blockers": [],
  "next": "Freeze failing browser controls before editing picker and cancellation behavior.",
  "items": [
    {
      "id": "A",
      "owner": "Characterization",
      "accept": "Reproduce hidden grid interception and suppressed fresh trigger after undo with actual keyboard and pointer controls.",
      "requires": [],
      "evidence": []
    },
    {
      "id": "B",
      "owner": "Grid lifecycle",
      "accept": "Home, End, same-point click, Escape, focus and document changes retire the grid without swallowing text or confirming. Preserve visible keyboard and pointer insertion, history and shared menus.",
      "requires": [
        "A"
      ],
      "evidence": []
    },
    {
      "id": "C",
      "owner": "Trigger lifecycle",
      "accept": "Escape restores literal text and continuation without reopening. New triggers work after undo, replacement and same-ID adoption. Preserve redo, selection, composition, forced invocation and slash prose.",
      "requires": [
        "A"
      ],
      "evidence": []
    },
    {
      "id": "D",
      "owner": "Interaction",
      "accept": "Compare focus, caret, visibility, highlights and accessibility state on desktop and narrow screens in both themes.",
      "requires": [
        "B",
        "C"
      ],
      "evidence": []
    },
    {
      "id": "E",
      "owner": "Integration",
      "accept": "Verify assembly, regression and mutation guards, dependency comparison, independent reviews and release gates.",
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
