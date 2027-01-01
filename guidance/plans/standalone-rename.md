# Batch 25 — Keep standalone renames attached to their document

#2083 · base 21a69ce99226b14d0e09807abbaf0bc11c87b583. On standalone A start a delayed move, open B, then release A. B keeps its handle and text but takes the new title and becomes dirty. Synthetic reproduction, not an observed disk overwrite.

**A · Characterize.** Drive delayed success and rejection with controlled promises. Switch to B with similar names or IDs; revisit A. Check title, binding, dirty generation, history, content and feedback. Verify the next Save of B reaches B alone with its own bytes.

**B · Ownership.** Trace adoption, rebinding and reopen metadata. Require the initiating activation and standalone destination to still own a completion. Names and document IDs are insufficient. Typing in A does not abandon it or imply a save.

**C · Ordering.** Challenge overlapping renames, Save, Save As, cancellation, conflict checks and retry using disposable handles. Establish deterministic ordering for physical moves, not just display. Check before queued work and after waits. Do not try to reverse an already started move by touching another file.

**D · Feedback.** Review active success, failure and stale completion, including announcements. No feedback about A should masquerade as a result for B. Preserve download naming and folder behavior. No new dialog.

**E · Integration and verification.** Gather A–D evidence in parallel before integration. One PR with outcome commits. Keep the single standalone file. Require regression and mutation tests, assembly, dependency checks, exact-head architecture and behavior reviews, CI, release preflight, separate merge approval and production comparison. Distinguish mock proof from native support. Roll back by reviewed revert, never file changes.

No schema change, unrelated persistence rewrite, formula, picker or keyboard fixes. Stop for scope review on evidence of actual cross-file writes or if broader changes are needed.
