# Editing ownership: transition inventory

Track D baseline: `98965dc`. A focused table cell, zoom title, row cursor or
selection is not the point's text editor. Raw Markdown for a base **is**.

## Writers

The old `activeContentId` global has been replaced by `pointEdit` in
`src/legacy/search-caret/caret-restore.js`. Read `pointEdit.id` (null when idle).
The five previous writes now go through `claim(id)`, `release(id)` or
`abandon()`. Paths below are relative to `src/legacy/`.

| Writer | Transition | Invariant |
|---|---|---|
| `search-caret/edit-session.js` · `enterEdit`, prose | Claim point | Save folded baseline before unfolding pills and painting the buffer. Clear armed chrome return. |
| Same function, base branch | Claim raw base | Keep the old Markdown and replace the grid with an editable buffer. Ignore repeat entry. |
| Same file · `exitEdit`, prose | Release **if still owner** | Commit outgoing text and artifacts. A different row may already have claimed editing before blur. |
| `search-caret/base-edit.js` · `commitBaseEdit` | Release **if still owner** | Read block-aware Markdown, then rebuild the widget or demote to prose. Escape restores the baseline **before** blur; Ctrl/Command+Enter commits. |
| `tree-editing-history/undo-history.js` · `abandonActiveEdit` | Abandon current editor | Clear editing markers and refold artifacts without committing a new edit. Both text and snapshot history use this before repaint. |

In `search-caret/content-events.js`, a base mousedown outside the widget enters
raw editing before focus. Likewise `tree-editing-history/focus-caret-navigation.js`
enters mounted prose before focus. The **old** blur can run after the **new**
claim. An unconditional release would lose the new editor. Keep rendering a
caller of `commitActiveEdit` (blur), not a writer. Preserve virtual-list and
picker blur guards. `flushActiveTextEdit` records a folded undo baseline without
releasing the editor; it is not abandonment.

Browser and layout fixtures use the same focus and blur paths as the app.
The VM clock test calls claim/release directly to simulate a midnight tick
without DOM events. The ownership test checks permitted callers rather than
an exact number of calls. A mutation makes render abandon the edit directly.

## Characterization

- `tests/browser/edit-boundaries.mjs`: prose → raw base → raw base, Escape on
  the last base, undo/redo on the previous one. A separate case undoes another
  point's text edit with a dice pill unfolded, checking its token, key, result,
  the sole editor and redo.
- `tests/browser.mjs` already covers table demotion, command handback,
  structural pill history and **chrome** return after Escape. The latter
  compares a normal return with later focus, pointer press and a replacement
  document reusing the same point ID. `restoreChromeReturn` cancels pending work
  and checks object identity; `adoptDoc` calls `forgetDocumentCaret` before
  replacing the root.

## Separate deferred navigation race

Reproduced in Chromium at the baseline: `_focusNodeGo` schedules a frame by ID
alone. Render 500 flat points at the top. Verify row 499 (zero-based) is
unmounted and request `focusNode` on its ID. In the same task dispatch
`pointerdown` on row 0 and focus it. After two frames the editor moves from
row 0 to row 499. For the cross-document variant, between scheduling and the
later press, use `adoptDoc` with two fresh points, the second reusing row 499's
ID. Focus moves from the new first point to the unrelated second.

The later intent should win both races. An uninterrupted offscreen request
must still land, and focus on a mounted row must stay synchronous. Keep this
race fix separate from the behavior-preserving ownership move.

The fix shares one cancellable frame between chrome return and offscreen focus.
A later press, focus event, navigation request or document adoption cancels
that frame. The callback also checks object identity before scrolling or
focusing. The offscreen focus case in `tests/browser/edit-boundaries.mjs`
checks the uninterrupted offset, a press on an already-focused row, search
focus, same-ID document replacement and a newer synchronous focus request.
