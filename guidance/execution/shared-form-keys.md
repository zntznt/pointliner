# Shared form keys

[Plan](../plans/shared-form-keys.md) · #2096 · #1836. Release follows section F.

```json
{
  "id": "shared-form-keys",
  "issue": 1836,
  "pr": 2096,
  "branch": "fix/shared-form-keys",
  "base": "761bd1058541f6e8433090807a495356d7f3a0ae",
  "objective": "Submit only on intentional actions in shared forms and All Commands. Preserve native input and local keyboard behavior.",
  "exclusions": [
    "No global listeners, caller-by-caller rewrite, storage or visual changes, new dependency edges or simulator work. Preserve one offline HTML file. Leave #1836 open. Require separate merge approval."
  ],
  "reviews": [
    "architecture",
    "ux"
  ],
  "blockers": [],
  "next": "Require independent architecture and UX verdicts on the final head, green CI and separate merge approval. Run release preflight, then verify deployed bytes and report on #2096. Keep #1836 open.",
  "items": [
    {
      "id": "A",
      "owner": "Characterization",
      "accept": "Inventory callers by host and control. Trace baseline and candidate for ordinary keys, capture cancellation without stopping propagation, synthetic composition and initial keyCode 229. Compare target, prevention, focus, drafts, model writes, submit and cancel counts and undo where applicable.",
      "requires": [],
      "evidence": [
        "guidance/key-routing-map.md: 33 calls inventoried. In Chromium and WebKit each, 40 ordinary traces matched exactly; unintended actions fell from 18 to zero in each set of 40 capture-canceled, composing and initial 229 cases. The latter two are synthetic."
      ]
    },
    {
      "id": "B",
      "owner": "Routing contract",
      "accept": "Map local handling and fallback through the dialog shell and All Commands. Separate propagation from prevention. Check protected and ordinary Tab and Shift+Tab, nested Escape to search, single submit and native Cancel (#1464). Distinguish a closed select from the native picker. Preserve preview updates.",
      "requires": [],
      "evidence": [
        "guidance/key-routing-map.md: non-Tab shielding, closed select, chip and builder fallback routes. Protected Shift+Tab moved focus before the fix. Ordinary Tab, Escape and native Cancel retained."
      ]
    },
    {
      "id": "C",
      "owner": "Shared forms",
      "accept": "Centralize proven fixes in the shared form. Keep direct keyboard bindings visible to the census and preserve the outline shortcut shield. Include a narrow builder pane or shared chip fix only if independently reproduced; check Variable, pointer activation and caret behavior (#1586 and #1322).",
      "requires": [
        "A",
        "B"
      ],
      "evidence": [
        "src/legacy/command-menus-dialog-shell/insert-dialog.js: shared fieldKeydown stops non-Tab propagation before the eligibility check. Shared chips and the builder pane also guard their own keys. Dice and Variable caret and pointer probes passed. No new dependency edges."
      ]
    },
    {
      "id": "D",
      "owner": "Regression checks",
      "accept": "Drive real callers and guard mutations. Cover text, multiline newline vs Ctrl/Cmd+Enter, single checkbox, grouped checks, select and backing values, chips, click and touch. Include a table view, roll-up picker and nested form. Protected keys must not act or cause validation. Check the first real action, invalid refusal once, raw draft recovery for matching seeds, clearing on success, focus return, reopening and undo.",
      "requires": [
        "A",
        "B",
        "C"
      ],
      "evidence": [
        "tests/browser.mjs: seven of eight new cases failed before; all eight and ten related tests passed after. Five new and two updated mutations in tests/mutants.json killed."
      ]
    },
    {
      "id": "E",
      "owner": "Integration",
      "accept": "Compare matching focus, preview and refusal states at 1366×900 and 390×844 touch in both themes. Replay identical standalone HTML in Chromium and WebKit. Separate synthetic cases from native IME and device evidence. Verify build, symbols, dependencies, unit, browser and changed mutation checks.",
      "requires": [
        "A",
        "B",
        "C",
        "D"
      ],
      "evidence": [
        "guidance/plans/shared-form-keys.md: 40 Chromium scenes at 1366×900 and 390×844 touch across light and dark. All 20 simulated composing Enters stayed in the form; the next ordinary Enter submitted or refused as intended. Not physical IME or device testing. Both engines replayed the same standalone build. Build, symbols, names, ratchet and 2687 unit checks passed."
      ]
    }
  ]
}
```
