# Batch 32 — Submit only when intended

Part of #1836. A text field in openInsertDialog submitted and closed on
composing Enter and on a real Enter canceled during capture. A normal Enter
submitted as expected. This is evidence for the shared text field, not for
all 33 call sites. Test the complete path before expanding a fix.

## Acceptance

A. Inventory callers by host and control. Trace baseline and candidate for
ordinary keys, capture cancellation without stopping propagation, synthetic
composition and initial keyCode 229. Compare target, prevention, focus,
drafts, model writes, submit and cancel counts and undo where applicable.

B. Map local handling and fallback through the dialog shell and All Commands.
Separate propagation from prevention. Check protected and ordinary Tab and
Shift+Tab, nested Escape to search, single submit and native Cancel (#1464).
Distinguish a closed select from the native picker. Preserve preview updates.

C. Centralize proven fixes in the shared form. Keep direct keyboard bindings
visible to the census and preserve the outline shortcut shield. Include a
narrow builder pane or shared chip fix only if independently reproduced;
check Variable, pointer activation and caret behavior (#1586 and #1322).

D. Drive real callers and guard mutations. Cover text, multiline newline vs
Ctrl/Cmd+Enter, single checkbox, grouped checks, select and backing values,
chips, click and touch. Include a table view, roll-up picker and nested form.
Protected keys must not act or cause validation. Check the first real action,
invalid refusal once, raw draft recovery for matching seeds, clearing on
success, focus return, reopening and undo.

E. Compare matching focus, preview and refusal states at 1366×900 and
390×844 touch in both themes. Replay identical standalone HTML in Chromium
and WebKit. Separate synthetic cases from native IME and device evidence.
Verify build, symbols, dependencies, unit, browser and changed mutation checks.

F. Independent architecture and UX verdicts on the final head, green CI
and release preflight are required before merge. Verify deployed bytes after
merge and report the result on the PR.

## Limits

No global listeners, caller-by-caller rewrite, storage or visual changes,
new dependency edges or simulator work. Preserve one offline HTML file.
Leave #1836 open. Require separate merge approval.
