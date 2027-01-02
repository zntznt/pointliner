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
  "next": "Review exact published head for architecture and behavior, require CI and release preflight before merge authorization.",
  "items": [
    {
      "id": "A",
      "owner": "Characterization",
      "accept": "Reproduce hidden grid interception and suppressed fresh trigger after undo with actual keyboard and pointer controls.",
      "requires": [],
      "evidence": [
        "tests/browser.mjs: Baseline Home swallowed x and Enter confirmed the hidden grid. Undo then @ suppressed a fresh builder. Reproduced with keyboard and pointer entry."
      ]
    },
    {
      "id": "B",
      "owner": "Grid lifecycle",
      "accept": "Home, End, same-point click, Escape, focus and document changes retire the grid without swallowing text or confirming. Preserve visible keyboard and pointer insertion, history and shared menus.",
      "requires": [
        "A"
      ],
      "evidence": [
        "tests/browser.mjs: Home, End, click, Escape, focus transfer and adoption return typing and Enter to the editor. All arrows resize; Enter, Tab and pointer confirm once with undo/redo. Shared menus and shortcuts pass."
      ]
    },
    {
      "id": "C",
      "owner": "Trigger lifecycle",
      "accept": "Escape restores literal text and continuation without reopening. New triggers work after undo, replacement and same-ID adoption. Preserve redo, selection, composition, forced invocation and slash prose.",
      "requires": [
        "A"
      ],
      "evidence": [
        "tests/browser.mjs: Guided handback, continuation through redo, undo split and indent, undo deletion and continue the restored word, undo past cancellation to a different matching word, continuation, redo, selection replacement including identical @table, same-ID copy, snapshot undo with matching suffix, copied literal in a new document, forced insert, composition and slash prose pass."
      ]
    },
    {
      "id": "D",
      "owner": "Interaction",
      "accept": "Compare focus, caret, visibility, highlights and accessibility state on desktop and narrow screens in both themes.",
      "requires": [
        "B",
        "C"
      ],
      "evidence": [
        "index.html: Compared Chromium focus, caret, active descendant and visibility at 320 light, 390 dark and 1280 both themes. No residual grid or highlight. Fresh builder focused. Native IME and screen reader speech not verified."
      ]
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
      "evidence": [
        "tests/mutants.json: Ten mutation checks across the batch passed. Standalone assembly, symbols, undefined names, dependency comparison, 2884 unit/tool checks and 35 distinct browser checks passed. Independent release reviews and CI are separate gates."
      ]
    }
  ]
}
```
