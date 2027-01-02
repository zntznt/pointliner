# Active command form

[Plan](../plans/active-command-form.md) · #2098 · #1836 · #2097

```json
{
  "id": "active-command-form",
  "issue": 1836,
  "pr": 2098,
  "branch": "fix/active-command-form",
  "base": "2ff30576598d07c7df3129dc492b213fecf44d1c",
  "objective": "Only the active command acts, refreshes previews and reports failed submission.",
  "exclusions": [
    "No global listeners, persistence changes, new dependency edges or unrelated navigation changes. Keep #1836 open."
  ],
  "reviews": [
    "architecture",
    "ux"
  ],
  "blockers": [],
  "next": "Require independent architecture and UX verdicts on the current head, green CI, release preflight and separate approval. Verify deployed bytes after merge. Leave #1836 open.",
  "items": [
    {
      "id": "A",
      "owner": "Command routing",
      "accept": "Guard All Commands search and navigation locally. Preserve native buttons, typing, filtered and empty results, ghost completion, Tab, arrows, paging, focus, draft, trigger and undo. Document the common keyboard contract. Require the first ordinary action after a protected event to work once.",
      "requires": [],
      "evidence": [
        "guidance/key-routing-map.md: search and list now yield claimed keys. Chromium exercised ghost completion, empty results, paging, draft restore, first ordinary key, apply and undo."
      ]
    },
    {
      "id": "B",
      "owner": "Preview lifetime",
      "accept": "Bind preview work to the active form, including non-bubbling chips. Release stale callbacks on replacement, cancellation, success and non-form takeover on both hosts. Check reopened Math, Guide, command switches, sibling formatting, grouped checks, roll-up, Variable and click and keyboard chips. Keep #1178 and target-before-bubble ordering. No retained inactive closures on shared hosts.",
      "requires": [],
      "evidence": [
        "src/legacy/command-menus-dialog-shell/insert-dialog.js: disposable field bindings replace persistent host listeners. Mixed-host reopen ran one current callback instead of six. Pointer and keyboard chips refresh once; Guide and Link ran none."
      ]
    },
    {
      "id": "C",
      "owner": "Validation feedback",
      "accept": "Attribute empty and invalid Math and Estimate to their own fields, not every expression-shaped input. Required fields win. Preserve focus and selection where appropriate, accessible field association and disclosure. Show one visible fallback for an unattributed refusal such as an unknown Markov start. Clear on correction. One announcement per intentional refusal, none on typing. Check both themes, desktop and narrow touch, scrolled and short forms.",
      "requires": [],
      "evidence": [
        "src/legacy/notes-properties-dialogs/scheduling.js: 60 Chromium scenes including both themes, emulated touch and low windows checked visible errors, focus, one announcement, correction and repeated attempts. Required fields take priority over Math and Estimate attribution; Markov uses a generic note."
      ]
    },
    {
      "id": "D",
      "owner": "Regression tests",
      "accept": "Drive failures and positive controls through the browser. Check switching, a current invalid form, native Cancel, first ordinary action, successful undo and repeated refusals. Maintain the keyboard and preview guards, mutation anchors and existing regression coverage. Include #1464, #1474, #1777, #1877.",
      "requires": [
        "A",
        "B",
        "C"
      ],
      "evidence": [
        "tests/browser.mjs: 11 of 13 new tests failed before; all 13 passed after. 35 distinct focused browser across integration and follow-up checks and 2687 unit tests passed. All ten changed mutations killed."
      ]
    },
    {
      "id": "E",
      "owner": "Integration",
      "accept": "Route header and keyboard submission only to the matching, mounted form. Do not enable a disabled button. Verify unchanged single-file delivery, build, symbols, names, dependency ratchet, unit, browser and changed mutations. Replay Enter, Down and Escape from search and list in ordinary, capture-canceled, synthetic composing and initial 229 modes: 24/24 on Chromium and WebKit. Emulation is not hardware evidence.",
      "requires": [
        "D"
      ],
      "evidence": [
        "src/legacy/chrome-boot-builder-autosave/builder-dialog.js: header dispatch checks command, pane and mounted button. Search/list replays passed 24/24 per engine in Chromium and WebKit. Composition and 229 synthetic. Build, names, symbols and dependency checks passed."
      ]
    }
  ]
}
```
