# Search that follows what you typed
## Baseline
On the unchanged standalone HTML in disposable Chromium profiles, seeded Train / Guesthouse / Final, real keys and clicks: immediate Down after Guesthouse edited Train and subsequent repaint lost point focus. With a 320 ms wait Guesthouse retained focus. Star save/remove/save left undo depth at zero; chip remove increased it to one. The 140 ms input timer and Down's immediate flatRows read are separate. These are the observed failures, not claims about native devices or other cases.

## Decisions and acceptance

A. Make deterministic failing browser controls on untouched main before implementation. Record field, applied filter, visible row IDs, active editor ID and caret, results, announcements, undo/redo depths and saved order. Exercise pending and settled timing with controlled timer and real keyboard replay. Distinguish a clean no-match from a delayed repaint.

B. Keep debounced typing. Down must resolve a pending visible query once before selecting the first current in-scope match, never a context ancestor or a folder hit. No local result: retain search focus and selection. Empty query: preserve ordinary first-row behavior. Confirm the next character lands in the correct point immediately and beyond the old deadline. No duplicate apply, announcement or extra document walk on a settled query. Check changed existing filter, missing results, zoom, collapsed ancestors, IME, Escape, clearing and adoption during pending work.

C. Save and unsave via star, remove via chip pointer, keyboard and Delete all use one document mutation path. One effective change = one undo step. Empty/no-op/stale interactions make no history. Keep query editing native: do not redirect field Undo. Document undo/redo restores precise saved order, star state, accessible labels and chips, never undoes preceding prose first or restores stale query text. Preserve field caret and intended focus. Verify save before debounce, OPML round trip, same-query different documents and redo invalidation. No persistence format change.

D. Compare actual keyboard and pointer workflows and focus indicators at desktop and narrow widths, light and dark. Verify counts, clear, saved state, empty results and return to writing; no stale highlights or hidden targets. Report emulation vs real-device gaps.

E. Verify both original failures with standing mutants on the final build. Require source guards, assembly, dependency comparison, independent architecture and behavior reviews, CI and release preflight.

## Boundaries

Keep the single offline HTML, existing search grammar, ranking, shortcuts and persistence format. No workspace indexing changes, unrelated overlay fixes or global keyboard rewrite. This does not close #1836.

## Boundary cases

- Cancel pending work even for whitespace or an edit back to the applied query. A timer handle alone does not prove work is pending. Clear, Escape, chip activation and adoption retire older requests. Check inherited tags, folder-only hits and offscreen matches. Respect existing non-text view behavior.
- Removal is idempotent, not a toggle. Ignore missing or stale chip actions before touching history. A removed chip returns focus to the field. Preserve redo on no-op and invalidate it on a new change.
- Verify chips and star immediately after document undo, redo and adoption, before any refocus that might rebuild the controls. Refresh without applying a filter or stealing focus. Verify real document Undo separately from native field editing.
- Use shared fixtures, seeded pure tests where appropriate, wiring guards and mutations for timer consumption, history and restored controls. Include UX conformance and report any native-device gaps.
