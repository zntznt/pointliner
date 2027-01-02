# Batch 33 — Only the active form acts

Part of #1836 (leave open) and #2097. The six ordinary command keys
worked but 18 protected search and list events acted too. The fourth
standalone form ran four previews on one edit. Nested Math reused a
pane with stale callbacks; a chip changed the value without a refresh.
Empty Math gave a generic refusal. With 2+ the header silently focused
Expression, and Enter put a generic refusal below the visible area.
Estimate and Markov also gave generic refusals.

## Acceptance

A. Guard All Commands search and navigation locally. Preserve native buttons,
typing, filtered and empty results, ghost completion, Tab, arrows, paging,
focus, draft, trigger and undo. Document the common keyboard contract.
Require the first ordinary action after a protected event to work once.

B. Bind preview work to the active form, including non-bubbling chips. Release
stale callbacks on replacement, cancellation, success and non-form takeover
on both hosts. Check reopened Math, Guide, command switches, sibling formatting,
grouped checks, roll-up, Variable and click and keyboard chips. Keep #1178 and
target-before-bubble ordering. No retained inactive closures on shared hosts.

C. Attribute empty and invalid Math and Estimate to their own fields, not every
expression-shaped input. Required fields win. Preserve focus and selection
where appropriate, accessible field association and disclosure. Show one
visible fallback for an unattributed refusal such as an unknown Markov start.
Clear on correction. One announcement per intentional refusal, none on typing.
Check both themes, desktop and narrow touch, scrolled and short forms.

D. Drive failures and positive controls through the browser. Check switching,
a current invalid form, native Cancel, first ordinary action, successful undo
and repeated refusals. Maintain the keyboard and preview guards, mutation
anchors and existing regression coverage. Include #1464, #1474, #1777, #1877.

E. Route header and keyboard submission only to the matching, mounted form.
Do not enable a disabled button. Verify unchanged single-file delivery,
build, symbols, names, dependency ratchet, unit, browser and changed mutations.
Replay Enter, Down and Escape from search and list in ordinary, capture-canceled,
synthetic composing and initial 229 modes: 24/24 on Chromium and WebKit.
Emulation is not hardware evidence.

F. Require independent architecture and UX reviews of the published head,
green CI, release preflight and separate merge approval. Verify production
bytes and report after merge. No global listeners, persistence changes,
new dependency edges or unrelated navigation changes.
