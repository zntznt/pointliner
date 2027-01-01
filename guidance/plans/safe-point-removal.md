# Batch 24 — Safe point removal during writing

#2081 · baseline 38e0c5443e3776b499e769e1afcb0578f0f82115. One branch and one PR. Preserve the single offline HTML file.

**A · Reproduce.** On unchanged main give two children costs 80 and 140, put a note on the second and total them on the parent. Backspace at the second line's start must not change 220 to 80 or lose the note. Check OPML round trips and an unrelated undo. Reproduce text-empty annotated leaf loss and a dangling local ID link separately. Contrast ordinary joins and disposable blank lines.

**B · Decide before removal.** Use the persisted-field inventory. Protect authored notes, non-stamp properties, persisted extension data and other non-transferable state on the source. Count known same-document ID links including labels and mirrors, not external guesses. Refuse rather than guessing how to combine metadata or retarget references. Preserve normal text, transferable pills and children on safe joins. Created/edited stamps alone must not trap cleared lines. No extra document walk on ordinary typing.

**C · Apply both routes.** Cover plain Backspace at a collapsed start and empty-leaf removal, before a destructive action, history or dirty write. Consume refused keys, preserve caret and identity and give visible, announced, actionable feedback. Respect composition, text selection, chip handling and deliberate whole-point deletion. Do not introduce a new dialog or an alternative resolver.

**D · Verify.** Exercise persisted values, UI and history on the assembled file. Include an ordinary join with children and live pills, undo/redo without rerolling, no accidental native merge, reference and stamp controls. Check source guards, dependency comparison, generation, tests and current-head independent behavior and architecture reviews. Verify release preflight, await separate merge approval, and compare deployed HTML to the merge.

No persistence race, aggregation, saved-search or dice-history changes, broad keyboard rewrite, schema change, or settings changes. Evidence and blockers go in the execution record. Keep unrelated work out.
