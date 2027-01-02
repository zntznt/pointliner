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
  "next": "Trace baseline forms and nested fallback before assigning implementation.",
  "items": [
    {
      "id": "A",
      "owner": "Characterization",
      "accept": "Inventory callers by host and control. Trace baseline and candidate for ordinary keys, capture cancellation without stopping propagation, synthetic composition and initial keyCode 229. Compare target, prevention, focus, drafts, model writes, submit and cancel counts and undo where applicable.",
      "requires": [],
      "evidence": []
    },
    {
      "id": "B",
      "owner": "Routing contract",
      "accept": "Map local handling and fallback through the dialog shell and All Commands. Separate propagation from prevention. Check protected and ordinary Tab and Shift+Tab, nested Escape to search, single submit and native Cancel (#1464). Distinguish a closed select from the native picker. Preserve preview updates.",
      "requires": [],
      "evidence": []
    },
    {
      "id": "C",
      "owner": "Shared forms",
      "accept": "Centralize proven fixes in the shared form. Keep direct keyboard bindings visible to the census and preserve the outline shortcut shield. Include a narrow builder pane or shared chip fix only if independently reproduced; check Variable, pointer activation and caret behavior (#1586 and #1322).",
      "requires": [
        "A",
        "B"
      ],
      "evidence": []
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
      "evidence": []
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
      "evidence": []
    }
  ]
}
```
