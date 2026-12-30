# Recovery across tabs (#1923)

**Status:** Reproduced on main 98965dc. The single-file app now exposes a read-only
inventory and migration dry run. It does not change what the app writes, promise four-way
recovery or ship a new storage format.

File → Recover browser copies and the same action in Welcome open a read-only
preview. Download copy produces an independent OPML file only after checking
the exported tree against the original. Otherwise it offers raw JSON; this is
an archival backup, not an OPML file. Original JSON also remains available
directly. Neither action installs a document in the current tab. In-place
opening is deferred because adoption can replace the only live recovery slot.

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

## Read contract (no live v2 writer)

Call `await readBrowserCopies()` for a fresh scan. Legacy keys remain unchanged.
The proposed revision key in local storage is `pointliner_recovery_v2:<revisionId>`;
in OPFS it is `pointliner-recovery-v2/<revisionId>.json`. Both hold this JSON form:

```json
{
  "version": 2, "revisionId": "r1", "lineageId": "l1", "parentRevisionId": null,
  "kind": "imported", "docId": "A", "importedFrom": { "store": "previous", "slot": "B" },
  "payload": "{\"root\":{\"docId\":\"B\",\"text\":\"\",\"children\":[]},\"replacedDocId\":\"A\"}"
}
```

`revisionId` must match the storage suffix. A non-null parent names a different
revision. Kinds are `live`, `earlier`, `displaced`, and `imported`; imports must
identify the legacy source (`local`, `opfs`, or `previous`, with a slot for keyed
earlier versions). The payload string is unchanged. The outer `docId` identifies
the original document, not the lookup slot. No revision grants file authority.

The reader returns `{candidates, issues}`. Each candidate carries the payload
`raw`, original `docId`, `displaced`, and all `sources` including the v2 kind.
Issues can include rejected source text in `raw` for explicit backup only; never
log it. A missing entry is not a read failure. A blocked store, disappearing
enumerated record, malformed payload or conflicting revision prevents the
dry run from certifying completeness, but does not hide healthy siblings.

`planRecoveryImports(inventory)` returns `{blocked, copies}`. Each copy is a
proposal for one unverified legacy source. The function does not allocate ids,
write data or authorize cleanup. The scan is not atomic: a future writer must
recheck the sources and verify every new record before considering retirement.

## Publication rehearsal (tests only)

The shipped build keeps USE_DOCUMENT_REVISIONS false. The disposable
fixture replaces that constant in memory, so real editing, debounce, unload
and document adoption exercise the new queue without a user-facing switch.
In that fixture, startup skips the shared-slot restore and OPFS seeding.
It runs `importRecoveryCopies()` before presenting an explicit choice.
A partial scan still offers the readable copies. A late result cannot replace
a document the user has already opened. Recovery suppresses automatic file
rebinding and keeps the remembered handle intact while Welcome is open.
Open as copy is available only from a blank Welcome session, uses the same
verified OPML round trip as export and assigns a fresh document identity.

The import serializes scans under a Web Lock,
refuses partial inventories, assigns new UUIDs to imports, calls
`publishRecoveryRevision(record)` and rechecks the inventory, including source
bytes and slots. Its `imported` count describes acknowledged copies, not
permission to remove originals. A failed attempt can leave valid revisions;
a retry skips verified source/payload pairs. Neither function removes source data or published revisions.

Publication holds a separate origin-wide lock, rejects conflicting bytes at
an observed revision id and checks identical retries. It stages OPFS data in
a unique `.pending` file, verifies its bytes, moves it to `.json`, then reads
the final file back. If OPFS move is unavailable or staging fails, it tries a
new local key and checks its value. A missing lock fails closed, not unlocked.
A failed stage removes only its own pending name on a best-effort basis.
Interruption can still leave a non-discoverable temporary file. A store unavailable
at publication may later reveal a conflict; the next complete scan must
reconcile it. This is not an atomic cross-store transaction.

The local fallback counts existing keys and values and reserves space for
the larger of the live autosave and the incoming payload. This character
budget cannot predict browser quota. It does not authorize pruning.

Each independent open gets its own queue and lineage, even with matching
document ids. A queued payload is immutable; only an acknowledged revision
becomes the next parent. A superseded acknowledgement is not a save of
the latest edit. The legacy writer remains authoritative.

### Repeating the rollback gate

    git show acde8fa:index.html > /tmp/pointliner-reader-acde8fa.html
    POINTLINER_ROLLBACK_HTML=/tmp/pointliner-reader-acde8fa.html POINTLINER_REQUIRE_BROWSER=1 node --test --test-name-pattern='#1923 rollback reader' tests/browser.mjs

The fixture uses separate disposable browser contexts for each close order
and storage backend. It blocks the other store on offline restart and serves
the specified reader instead of the working build. It checks the original ids
and texts in the inventory, exports all four versions through Welcome, and
parses each download as an independent OPML document. Without the environment
override it checks the working reader. The last edit is typed into the actual outline and saved by the debounce.
This does not exercise a service-worker upgrade or process termination.

On pagehide, visibility loss or beforeunload the gated writer also tries
a synchronous, independently readable local revision of the pending payload.
Repeated events reuse that record. Only after verified publication may it
remove its own exact staging bytes. Failure to buffer cannot clear the unload
guard. This covers delivered lifecycle events, not kills without notice.

The gated writer protects pending saves on beforeunload. A rejected write
keeps the document dirty and offers Save to file. A new edit can retry.
A document switch retires the old acknowledgement, even on a reused id.

Reopening disk content is a separate action. The remembered folder takes
precedence over a standalone handle. The chooser requests permission, reads
the actual file, checks the outline and verifies the user has not left Welcome.
An unreadable, partial or newer-format outline is never rebound by this path.

An open queue keeps the last two verified edits plus a checkpoint rotated
after five minutes of editing. Before pruning, all four records must match
their acknowledged bytes in one store under the publication lock. The pinned
checkpoint can be separated from the latest three by a gap. Until rotation
the oldest of those three is retired; on rotation the old checkpoint retires.
A restore first verifies a fresh copy of the outgoing state for reverse restore.
Matching ids from a different open never grant access to the queue.
A failed removal keeps proof for a retry on the next verified save. The
queue holds at most six envelopes between writes; a persistent failure,
a fork or a store transition can leave extra history. Imports and legacy
originals are never candidates. This is not an origin-wide size cap.

### Across sessions

Startup takes the publishing lock before examining generated UUID stages.
It finishes a valid interrupted move only if the destination is missing,
or removes a duplicate stage if the destination already has identical bytes.
It leaves partial, malformed and conflicting stages alone. A local exit buffer
names the revision it was protecting. Only a complete scan, an independent
live target with the same document and payload, no child of the buffer, and
an unchanged local value allow removing that duplicate. Without proof the
copy stays. There is no age-based purge of previous opens.

New and Open must verify the outgoing browser snapshot before switching.
An edit while saving cancels the switch. A failed save leaves the current
document in place. Folder reopen restores the existing tab list before
registering the current file. Disk reload preserves the displaced copy
before adopting the incoming version.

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
   `inventoryLegacyRecovery` in `src/core/recovery.mjs`: null means absent,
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

Before enabling writes, verify sustained usage and quota pressure across
many independent opens. Provide a way to manage unique old histories rather
than inferring that matching document ids make them disposable. The
5,000-point browser fixture reports publication and scan
times rather than imposing a machine-specific time limit. Test
backgrounding and termination on native mobile hardware separately.

## Storage pressure and mobile restart rehearsal

With Chromium available, run the browser tests matching `#1923 repeated local-only`.
The fixture fills one disposable origin across independent reloads until the
reserve refuses a save. It checks every previous payload, fills remaining
local space to an actual quota exception and retries via OPFS. The number
of successful saves is diagnostic, not a browser capacity guarantee.

Run from the repository root:

    node tools/ios-recovery.mjs --chromium
    node tools/ios-recovery.mjs

The first invocation uses a new persistent Chromium profile, a phone-sized
touch viewport and browser restarts. The second requires Xcode and an installed iPhone simulator runtime.
It prefers iPhone 16 on iOS 27.2 when available and logs the chosen model and runtime. It creates and removes its own simulator;
it must never target an existing device. Both serve an in-memory test build
on loopback, enabling the revision writer and allowing same-origin diagnostic
reports in that build only. No changes to the shipped HTML are needed.

The two phases insert an edit into the actual editor, first waiting for
acknowledgement, then holding the publication lock to keep the edit pending.
The iOS driver backgrounds Safari by opening Settings, then terminates Safari.
The final navigation fails the shell request but keeps the diagnostic server
available. The service worker must supply the shell; both recovery rows and
both texts must survive. Missing visibility evidence is a failure, not a skip.
This is not an iPhone hardware test or evidence about OS kills without a
lifecycle event.

**2026-12-30 — Thunderbolt, iPhone 17 simulator, iOS 27.2, Safari.**
With the writer enabled in the loopback fixture, Safari acknowledged the
first edit in v2-local. On the second edit, publication was held and the
visibilitychange event recorded pending=true and buffered=true. After
backgrounding and terminating Safari for each edit, the service worker
served the app despite blocked shell requests. Both exact texts appeared
in v2-local and the recovery chooser showed two rows. The simulator was
removed. The harness warms Settings before the first transition; terminating
Safari on a short fixed delay had previously missed the background event.
