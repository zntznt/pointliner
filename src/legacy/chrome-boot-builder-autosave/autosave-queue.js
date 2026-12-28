
function scheduleAutosave() {
  // The durable working-copy store is OPFS (no size cap) where available, else the
  // localStorage crash-buffer. Folder-backed docs (brief #4) ALSO write to the user's
  // disk. Only bail when there is NO durable store at all: localStorage disabled AND no
  // OPFS AND no folder. With OPFS present, a too-large tree still autosaves to OPFS.
  if (autosaveDisabled && !opfsOk && !fileBinding.folderHandle) return;   // #1113: capability, not presence
  if (_showingExamples) return;   // UXP-126: the pristine first-run Examples doc never persists as the user's doc
  if (_welcomeOpen) return;       // #1192: nor does the blank document sitting under the Welcome chooser, until a pick
  // Boot race guard: until the OPFS boot reconcile has run, do NOT autosave at all — a
  // fresh-boot empty doc would clobber the durable OPFS copy before we can restore it.
  // A real user keypress in that tiny window sets _userEdited, so we don't lose it: the
  // pending flag re-fires the autosave the moment reconcile completes.
  if (!_opfsReconciled) { _autosaveDeferred = true; return; }
  cancelPendingAutosave();
  // #1888: the write serializes the whole document (~118 ms at 50k points), so after the pause it
  // waits for idle time, at most a second, instead of blocking the next keystroke.
  autosaveTimer = setTimeout(() => { _autosaveIdleCancel = whenIdle(writeAutosavePayloadNow, 1000, window); }, 800);
  _savePending = true; updateSaveStatus();   // #1268: the chip reads "Saving…" until the debounced write lands
}
let _persistAsked = false;   // navigator.storage.persist() is requested once, on the first autosave write
// #1888: run fn once the main thread is idle, at most `timeout` ms late; returns its cancel. `env` is
// the window (passed, so this stays testable); without requestIdleCallback (Safari) a 0 ms timeout.
function whenIdle(fn, timeout, env) {
  if (typeof env.requestIdleCallback === 'function') { const id = env.requestIdleCallback(() => fn(), { timeout }); return () => env.cancelIdleCallback(id); }
  const id = env.setTimeout(fn, 0);
  return () => env.clearTimeout(id);
}
// Drops a pending autosave in either phase: the debounce timer or the queued idle-time write.
function cancelPendingAutosave() {
  clearTimeout(autosaveTimer); autosaveTimer = null;
  if (_autosaveIdleCancel) { _autosaveIdleCancel(); _autosaveIdleCancel = null; }
  _savePending = false;   // the next document must not inherit a cancelled write
}
// The debounce body, extracted so the pagehide flush below can run it synchronously.
function writeAutosavePayloadNow() {
  cancelPendingAutosave();   // a flush writes now, so the queued idle-time copy must not write again
  const payload = withFoldedActive(() => JSON.stringify({ root, focusedId: zoomRoot.id, fileName, showDone, showNotes, verbosity, forcedTheme, fullWidth, accentId, agendaView, agendaShowRunning, agendaShowDone, agendaOverdueOnly, agendaSort, agendaFolderScope, ganttNamesW, savedAt: Date.now(), standaloneKey, folderKey, fileModified: (fileBinding.folderHandle ? _wsKnownModified : 0) }));
  // A shared snapshot never writes the browser slot: the embed wins every reload, so it could never
  // read the write back, and the slot belongs to the user's OWN document on this origin.
  if (!loadedFromEmbed) {
    if (hasOPFS) writeOpfsAutosave(payload);             // durable primary (no 5MB cap) — coalesced, not awaited
    if (!autosaveDisabled) writeLocalAutosave(payload);  // fast-boot copy + fallback where OPFS is absent
    // Ask once that the browser not evict this origin's storage under pressure. Best-effort: the
    // browser may say no, and there is nothing to do differently either way.
    if (!_persistAsked && navigator.storage && navigator.storage.persist) { _persistAsked = true; try { navigator.storage.persist().catch(() => {}); } catch (_) {} }
  }
  // `&& dirty`: the folder write follows the DOCUMENT, not the view. Many scheduleAutosave() call
  // sites are pure view state (the agenda Running/Done/Overdue filters, its sort order and folder
  // scope, the Gantt column width). Those live in the JSON payload above and change no point text.
  //
  // Rewriting the file anyway changes an untouched document's mtime, which wakes
  // Dropbox/iCloud/Syncthing to re-upload the whole
  // file, re-anchors the staleness guard that exists to prevent clobbering, and re-serializes the
  // entire tree on every drag frame of a Gantt resize.
  //
  // Gate view-only ticks here. Manual saves, first writes and conflict decisions share the writer. (#1440)
  if (fileBinding.folderHandle && documentEdits.dirty) flushWorkspaceFile();    // continuous folder write (brief #4) — coalesced, not awaited
  maybeBackupNudge(payload.length);                    // UXP-119: gentle backup reminder on the weakest durability tier
  _lastSavedAt = Date.now(); _savePending = false; updateSaveStatus();   // #1268: the working copy is written; the chip settles to "Saved just now"
}
// Text typed in the debounce window must survive a tab close: flush the PENDING autosave
// synchronously on pagehide/hidden (the localStorage write is sync; OPFS/folder writes are fired
// best-effort). The beforeunload guard only covers disk-mode (unsavedToDisk). (#802, UXP-195)
function flushPendingAutosave() {
  if (!autosaveTimer) return;                          // nothing pending — already written
  writeAutosavePayloadNow();
}
window.addEventListener('pagehide', flushPendingAutosave);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushPendingAutosave(); });
// UXP-119: on the weakest durability tier (no working File System Access, so no folder auto-write and
// "Save" is a plain download), the notes live in this browser only and vanish on clear-site-data.
// Nudge once per session, after the doc has real content, to download a backup — reusing the soft
// #storage-warn banner (its "Save to file" button already triggers the download). Session-scoped
// (not persisted), so it re-reminds on a later session but never nags twice in one sitting; skipped
// entirely when a file/folder target exists (the work already lands on disk) or the size warning
// is already showing.
let _backupNudged = false;
const BACKUP_NUDGE_MIN = 4000; // chars — a doc with a paragraph or two of real work, not an empty shell
function maybeBackupNudge(size) {
  // "Save is a plain download" by capability, not hasFSA: a profile that refused the picker is
  // exactly the one whose browser storage is likeliest to be wiped. (#1583)
  if (_backupNudged || currentSaveRoute() !== 'download' || fileBinding.folderHandle || storageWarnState) return;
  if (size < BACKUP_NUDGE_MIN) return;
  _backupNudged = true;
  showStorageWarn('soft', 'Your document lives in this browser only. Save to a file to keep a backup you can reopen.');
}
