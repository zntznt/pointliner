# Give the keyboard back after inline commands

Part of #1836. Only the active, visible interaction owns input. Keep the standalone HTML and existing keyboard grammar. No general keymap rewrite, new UI, schema, search or unrelated menu changes.

## Table picker

In Standard mode choose Table from `@table`, press Home, type x and press Enter. Chromium hid the grid but swallowed x and inserted table text. Close through the picker lifecycle, without clearing an unrelated popup sharing the menu. Test Home, End, same-point click, Escape, focus transfer and document switch. Verify the caret, plain typing and ordinary Enter after dismissal. While visible, arrows adjust dimensions; Enter or pointer inserts exactly once. Verify undo and redo.

## Guided commands

Type `@date`, Escape, undo and type `@` again. Chromium suppressed the new builder. Dismiss only the cancelled word in its current edit. Restore literal text and caret once; continuing the same word stays literal. Fresh triggers at the same offset must work after undo, replacement or switching to a document sharing point IDs. Redo alone must not open UI. Check selection, composition, forced commands and slash in prose.

## Verification

Reproduce both failures with real input before fixing them. Compare focus, caret, announcements and highlights on wide and narrow screens in both themes. Check source wiring, mutations, tests, assembly, dependencies and independent architecture and behavior reviews. Roll back by reverting the reviewed change.
