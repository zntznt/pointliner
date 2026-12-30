# Recovery across tabs (#1923)

**Status:** Reproduced on main 98965dc. This change provides a read-only inventory
for testing migration. It does not change what the app writes, promise four-way
recovery or ship a new storage format.

## What survives now

Run with Chromium installed:

    POINTLINER_REQUIRE_BROWSER=1 node --test --test-name-pattern='#1923' tests/browser.mjs

Two pages on one origin start with separate documents and known earlier versions.
The test writes A1, B1, A2, B2 through the real autosave queue, checks both stores
after each, closes both tabs in either order and reopens the app offline via its
service worker in the same profile. This is a page restart, not process termination.

| Close order | Reopens | Restore slot keyed A | Restore slot keyed B |
| --- | --- | --- | --- |
| A then B | B2 | B1 | A2 |
| B then A | B2 | B1 | A2 |

Both seeded versions are gone. A2 is reachable from B, but as a displaced document,
not B's history. The test requires both latest texts to remain identifiable; it
reports the wrong history rather than requiring that defect to survive a fix.

- `writeAutosavePayloadNow` schedules a coalesced OPFS write to `autosave.json` and
  synchronously updates `pointliner_autosave` where available. Both writers can call
  `keepForeignAutosave`. This puts another tab's copy under the writer's id in
  `pointliner_autosave_prev`, retaining its original id as `replacedDocId`.
  The lock serializes updates but cannot give a slot two meanings.
- `restoreAutosave` boots from local storage. `reconcileOpfsOnBoot` can install a newer
  or tied OPFS copy while the initial document is unchanged. It can also seed
  OPFS from local storage. A migration scan must precede either store's **writes**.
- `earlierVersionForCurrentDoc` looks up only the current id. `restoreEarlierVersion`
  recovers the original id and drops file bindings for a displaced copy. Opening
  another file also uses rekeying: displacement alone does not identify an autosave.
- `switchWorkspaceDoc` flushes a dirty folder document before `adoptDoc` resets
  the timer, restore ownership and snapshot throttle. A pending write must retain
  its original document identity even if the tab switches before it finishes.

## Proposed sequence (not enabled)

1. **Read and export first.** Add File → Recover browser copies, also accessible
   from Welcome. Enumerate the records in each available store, not just a
   last-open pointer. Show title, first line, time, source and whether the copy
   was displaced. Allow preview, export and Open as copy, never silent rebinding.
   A last-open pointer may select a default only when the record is verified.
   A missing pointer, duplicate ids, a conflict or an unreadable record must not
   hide the chooser. Keep same-document file conflict prompts unchanged.
2. **Import without deleting.** Scan both live slots and every earlier slot,
   including the old single-snapshot form. Distinguish unavailable reads from
   absence (the current OPFS reader returns null for either). Model this with
   `inventoryLegacyRecovery` in `tools/recovery-inventory.mjs`: null means absent,
   undefined means unavailable. Group only identical payload strings; retain
   source provenance. Do not install raw payloads directly. Validate tree depth,
   identity and slot match, preserve rejected originals for export, and never
   infer file authority from an id. Do not promote a displaced copy to live
   automatically.
3. **Publish recoverable records.** Use a reserved v2 key prefix and OPFS directory
   with generated record names, not document names. Include a lineage id, unique
   revision id, parent revision, kind (live, earlier, displaced or imported),
   original document id and exact payload in each self-describing record.
   Compare original source, slot and bytes on rescan to skip verified imports;
   never replace a different payload, even on a timestamp tie. Write a fresh
   record, close and reread, verify metadata and payload before marking saved.
   An interrupted write must leave the last good revision discoverable without
   an index. Re-scan legacy bytes on every startup while older tabs may write.
4. **Switch only after the reader passes.** Capture lineage and generation at
   enqueue time. Serialize publication per lineage where locks exist. Compare
   the parent with the latest verified revision before advancing. Without a
   lock, or on a stale parent, retain sibling heads for explicit resolution.
   Independent opens with duplicate ids are separate lineages, not authorization
   to update another copy. Keep the previous verified revision until the new
   one is readable. Never evict another document's last live or earlier version.
   Prune only verified superseded revisions of the same lineage under lock,
   preserving conflict heads. On quota failure try the other store; if neither
   confirms the current edit, retain dirty state, warn and offer file export.
5. **Rollback gate.** First ship a reader/export build with the legacy writer,
   then test that build against v2 data in a disposable profile. An older
   pre-reader build cannot find arbitrary v2 records; never roll back to it
   without verified independent exports for every outstanding branch and
   version. Do not mirror a single preferred copy into the legacy slot as a
   substitute. Keep legacy originals and the foreign-copy fallback until the
   staged replacement passes. No automated deletion of legacy data in this plan.

Before enabling writes, extend the browser fixture to reopen all four expected
versions through the UI, checking text and ids in both close orders. Repeat with
only each store, quota and close failures, interrupted imports, stale older tabs,
duplicate ids, simultaneous same-document edits and a file switch mid-write.
Verify rollback exports by reopening them offline and comparing content, not
just file counts. A native mobile background/termination check is separate.
