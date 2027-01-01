# Keyboard precedence

[Plan](../plans/keyboard-precedence.md) · #2080 · #1836.

```json
{
  "id": "keyboard-precedence",
  "issue": 1836,
  "pr": 2080,
  "branch": "fix/keyboard-precedence",
  "base": "a359d1465466cdb52d4ff9e89ed5f36113a88e31",
  "objective": "Make competing keyboard actions predictable across the editor and overlays, preserving drafts and caret return.",
  "exclusions": [
    "No visual redesign, new shortcuts, unrelated routing changes, tooling or settings changes"
  ],
  "reviews": [
    "behavior",
    "architecture"
  ],
  "blockers": [],
  "next": "Require exact-head reviews, green CI and release preflight before merge authorization. Keep #1836 open pending final ownership review.",
  "items": [
    {
      "id": "A",
      "owner": "Browser characterization",
      "accept": "Document actual command ownership, baseline reproductions and already passing controls.",
      "requires": [],
      "evidence": [
        "tests/browser.mjs: On a359d146 Chromium, six failures: claimed keys acted again, toolbar IME and behind-window Alt+F10 leaked, Schedule Escape closed two layers, pill dismissal rerolled or zoomed out, Link cancellation returned at 12. Toolbar Link submission was a passing control. IME and covered-target F10 were synthetic."
      ]
    },
    {
      "id": "B",
      "owner": "Policy maintainer",
      "accept": "Define explicit tested precedence, preserving local editing, composition and observer behavior.",
      "requires": [],
      "evidence": [
        "src/core/keyboard-precedence.mjs: Unit matrix passed for claimed, composing, modifier, focused, hover and requested popup cases. Capture dismisses an explicit popup before activation; bubble runs app/window, panel, document, clipboard and outline fallbacks only for unclaimed keys. Existing native history, range, strip and Escape rules remain local.",
        "src/legacy/chrome-boot-builder-autosave/shortcuts-and-print.js: Five document registrations remain: popup capture and command bubble share one event; the behind-window guard precedes outline capture. Pointer modality and pending word repair observe without consuming. Toolbar is scoped to outline capture; point pickers yield only on decline."
      ]
    },
    {
      "id": "C",
      "owner": "Overlay maintainer",
      "accept": "Verify popup, picker, toolbar and modal transitions. Resolve competing actions and preserve documented shortcuts.",
      "requires": [
        "A",
        "B"
      ],
      "evidence": [
        "tests/browser.mjs: Chromium verified calendar then Schedule dismissal, no roll, undo or zoom on pill dismissal, Link activation once, composition and the covered toolbar, plus a focused control preventing document commands.",
        "tests/browser.mjs: Reproduced three further failures at ac1a321e with synthetic input: size grid blocked app chords, Escape before Shift+F10 focus escaped the menu, and composing left hover visible. All three passed after correction in a nine-test Chromium rerun. Ctrl and Meta routing used instrumented commands, not native file dialogs.",
        "tests/browser.mjs: A second review reproduced blocked strip and history chords and a menu lost on keyboard takeover. Ten targeted tests passed after delegating modified keys, blocking unmatched paste in the grid and retaining the newly keyboard-owned popup. Removing post-command cleanup still failed its guard.",
        "tests/browser.mjs: Ctrl+Shift+Backspace merged at offset zero and selected an adjacent atomic pill. Both now delete the intended point in one undoable step. Plain chip selection remains intact. Passive hover cleanup now runs even on claimed keys without consuming them."
      ]
    },
    {
      "id": "D",
      "owner": "Continuity maintainer",
      "accept": "Exercise strip history, commit or dismissal, panel navigation and caret return. Resolve confirmed conflicts.",
      "requires": [
        "A",
        "B"
      ],
      "evidence": [
        "src/legacy/command-menus-dialog-shell/dialog-return.js: Link cancellation restored 8 forward and 4 backward in Buy milk now. Independent offline checks of strip drafts, history and panel navigation matched baseline. Both F6 directions returned to point kb at 6 after rebuilding; pending Capture return did not override another click, removal or document replacement."
      ]
    },
    {
      "id": "E",
      "owner": "Independent verification",
      "accept": "Replay integrated interactions offline including table range controls, note platform gaps and verify assembly, symbols and boundaries before release.",
      "requires": [
        "C",
        "D"
      ],
      "evidence": [
        "tests/browser.mjs: 37 paired offline Chromium replays including strip and table clipboard, history, panel and toolbar combinations completed without page errors. Only propagation of dismissed Escape changed, apart from generated dice IDs. No native macOS or WebKit result.",
        "index.html: Single-file assembly and symbol checks passed, 2878 combined unit, core, boundary and map tests passed. Comparison: two fewer references, no new edges, writers or cycles. The new potential argument effect passes the same mtSel snapshot to the local outline handler for dismissal; no new mutation.",
        "tests/mutants.json: Removing the claimed-key gate failed its browser guard. All 43 targeted Chromium tests passed on the assembled file; runtime registration capture confirmed the seven to five document listener change."
      ]
    }
  ]
}
```
