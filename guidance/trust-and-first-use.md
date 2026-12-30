# Trust, interaction and first use

Planned against main `98965dc` after #2043. This is the next execution plan, not a
claim that unchecked items in [the previous plan](product-hardening.md) are still
broken. Keep one offline HTML file, plain-text documents, existing syntax and no
telemetry. No new feature work in this batch.

## Delivery and ownership

Start A, B and C in parallel in isolated worktrees. D starts with read-only
mapping and behavior tests; defer changing edit ownership until the other work
lands. Use one integrator for shared test entry points, generated HTML and the
symbol index. Regenerate after integration rather than merging generated hunks.
Stack commits by behavior, not one PR per fix:

1. **Interaction and first use (B + C).** Can ship independently while A is tested.
2. **Recovery (A).** Highest priority, separate review and rollback boundary.
3. **Edit ownership (D).** Behavior-preserving follow-up, not a release blocker.

## A · Protect writing across tabs — P0

- [ ] Reproduce [#1923](https://github.com/zntznt/pointliner/issues/1923) with two
  tabs sharing one browser profile. Give A and B distinct edits and earlier versions.
  Alternate autosaves, close in both orders, restart offline. Assert contents and
  document IDs, not just save indicators.
- [ ] Trace local storage, OPFS, recovery, startup and document switching from
  `keepForeignAutosave`. Before changing writes, specify how either document can
  be found after both tabs close. A last-open pointer alone is insufficient.
- [ ] Separate live and earlier versions per document. Keep same-document conflict
  handling intact. Import legacy shared slots idempotently; verify readback before
  retiring any copy. Never silently overwrite divergent snapshots. Define handling
  for interrupted imports, quota exhaustion, stale tabs and cleanup.
- [ ] Test one store unavailable, failed writes, reload mid-migration, duplicate
  document IDs and two tabs on the same document. Confirm recovery remains reachable
  through the UI. Rehearse rollback on disposable data: an older build must not
  strand newer work. If it would, require a recovery/export path before release.

**Gate:** independent reviewer can reopen both documents and each one's earlier
version after both close orders. No false saved state on failure. Do not remove
the foreign-copy fallback until its replacement passes.

## B · Keyboard and phone interaction — P1

- [ ] Reproduce File → Settings/Export → Enter, Space or Right Arrow. Move focus
  to the first enabled action in that category rather than the first global row.
  Test filtered and unavailable actions, active-category announcement, reverse
  navigation, Tab and Escape. Keep pointer and keyboard selection consistent.
- [ ] Compare File and Concept guide with the existing All Commands viewport logic.
  Reproduce before changing positioning. With search focused, reach the last result
  and Close, dismiss the keyboard, rotate and reopen. Keep the header, search and
  scrolling content usable without trapping focus or fighting manual scrolling.
- [ ] Test the first typed line, a long outline, zoom return and deliberate swipes
  on iPhone Safari. With A, test type → background → terminate → reopen offline
  using disposable data. Record device, OS, storage mode and outcome. Distinguish
  edits still pending from acknowledged saves. Emulation is not device evidence.

## C · Teach one useful action, then get out of the way — P1/P2

- [ ] In the expense tour show the precise supported input and where it goes.
  Verify a new child expense of 20 raises the total by 20, reduces the remainder
  by 20 and reverses cleanly with Undo. Test the published example itself.
- [ ] Dismissing Welcome by Escape, Close or backdrop suppresses the follow-up
  invitation for this session. Keep File → Templates & examples reachable. Verify
  explicit blank creation, reopening examples, reload and real save warnings.
- [ ] Ask a first-time reader to add an expense without coaching, then start a
  blank document. Record friction separately from automated results.

## D · Give editing one owner — P2

- [ ] Inventory writers of `activeContentId`. Pin entry, commit, cancellation,
  base editing, undo/redo, pill edits, deferred focus and document switches.
- [ ] Move transitions behind one owner following the zoom pattern. Keep
  rendering free of new writes. Test that a later click or document switch wins.
- [ ] As affected tests move into existing suite modules, replace incidental call
  counts with behavior and unauthorized-write checks. Preserve registration order,
  mutation coverage and the existing test entry points. No wholesale rewrite.

## Release evidence for each PR

Record baseline reproduction, changed behavior, remaining limitations and rollback.
Use the repository build and symbol-index checks, unit and relevant browser suites,
architecture checks, layout sweep and required CI. Compare matching light/dark
screenshots at 1366×900 and 390×844; include 320px and the 460/461 and 600/601
boundaries for dialogs. Verify the standalone file offline. An independent reviewer
checks the integrated diff and actual interactions. Label native-device checks
pending until performed. After merge verify the served build against main.
