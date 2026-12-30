
// C1: a self-contained export inlines its outline in #pl-embedded-doc. When that
// island is non-empty this file is a shared snapshot, so it wins over any localStorage
// autosave (a recipient must see exactly what was sent — never a stale local doc).
// The app shell ships the island empty, so the live editor is untouched.
let loadedFromEmbed = false;
let embedRestoreFailed = false;   // an embed was present but wouldn't parse (#449) — surfaced at boot
(function restoreEmbeddedDoc() {
  const el = document.getElementById('pl-embedded-doc');
  const opml = el && el.textContent ? el.textContent.trim() : '';
  if (!opml) return;   // no embed → a normal doc, nothing to restore or report
  // An embed IS present: a corrupt/unparseable one must NOT boot as a silent blank doc —
  // the recipient of a shared snapshot would think the sender sent an empty file (#449).
  // Record the failure; the boot rAF (where the toast infra is ready) surfaces it.
  try {
    const parsed = fromOpml(opml);
    if (!parsed) { embedRestoreFailed = true; return; }
    root = parsed;
    ensureDocId(root);
    loadedFromEmbed = true;
    documentEdits.saved();
  } catch(_) { embedRestoreFailed = true; }
})();

// Apply a parsed autosave payload (root + view prefs) to the live app. Shared by the
// synchronous localStorage boot restore and the async OPFS boot reconcile.
function applyAutosaveData(data) {
  if (!data || !data.root) return false;
  if (recoveryTreeIssue(data.root, MAX_OPML_DEPTH)) return false;
  root = data.root;
  root.appearance = normalizeAppearance(root.appearance); // #464: a pre-feature autosave has none; guarantee the {tags,props} shape
  root.calendar = normalizeCalendar(root.calendar); // #527: same hole as appearance — a tampered/stale autosave calendar must re-validate here or every date-chip render throws
  if (root.units) root.units = normalizeUnits(root.units) || undefined; // #875: same re-validate for a tampered/stale autosave units table
  normalizeCalendarBindings(root); // #653: guarantee {calendars, gamelog} shape + re-validate each named calendar (a pre-feature or tampered autosave has none / could be broken)
  root.inboxes = normalizeInboxSlots(root.inboxes); // #1582: the same slot list the OPML reader produces, empty slots kept in place
  initializeLoadedDocument();
  zoomRoot.restore(data.focusedId);
  if (data.fileName) {
    docLocation.rename(data.fileName);
    renderFileName();
    updateTitle();
  }
  const view = recoveryView(data, VERBOSITY_TIERS, ACCENT_PRESETS);
  applyRecoveredView(view);
  syncRollLogLabel();
  documentEdits.saved(); // restored state is "clean" relative to disk
  // Backfill a legacy (pre-ensureDocId) autosave. The scheduleAutosave IS needed: the restore
  // sets dirty=false and a read-only session never markDirty()s, so nothing else would persist
  // the assigned docId and every boot would mint a new identity (breaking the per-docId
  // earlier-version snapshots + cross-doc links). Safe mid-hydration: the _opfsReconciled boot
  // gate defers the actual write until reconcile completes (adoptDoc's "normalization #2" idiom).
  if (!root.docId) { ensureDocId(root); scheduleAutosave(); }
  return true;
}

function applyRecoveredView(view) {
  if (view.showDone !== undefined) {
    showDone = view.showDone;
    syncShowBtn('btn-done', 'Done points', showDone);
  }
  if (view.showNotes !== undefined) { showNotes = view.showNotes; syncNotesBtn(); }
  if (view.verbosity !== undefined) { verbosity = view.verbosity; syncVerbosityClass(); }
  if (view.agendaView !== undefined) agendaView = view.agendaView;
  if (view.agendaShowRunning !== undefined) agendaShowRunning = view.agendaShowRunning;
  if (view.agendaShowDone !== undefined) agendaShowDone = view.agendaShowDone;
  if (view.agendaOverdueOnly !== undefined) agendaOverdueOnly = view.agendaOverdueOnly;
  if (view.agendaSort !== undefined) agendaSort = view.agendaSort;
  if (view.agendaFolderScope !== undefined) agendaFolderScope = view.agendaFolderScope;
  if (view.ganttNamesW !== undefined) ganttNamesW = clampGanttNamesW(view.ganttNamesW);
  if (view.accentId !== undefined) accentId = view.accentId;
  if (view.forcedTheme !== undefined) forcedTheme = view.forcedTheme;
  applyTheme();
  if (view.fullWidth !== undefined) { fullWidth = view.fullWidth; applyWidth(); }
}

// The lookup id and the original file identity can differ after Open or New.
function earlierVersionForCurrentDoc() {
  try {
    if (!root || !root.docId) return null;
    if (USE_DOCUMENT_REVISIONS) {
      if (revisionWriter?.owner !== restoreOwner || revisionWriter.id !== root.docId) return null;
      return decodeRestorePoint({ prev: revisionWriter.earlier, owner: revisionWriter.owner }, root.docId, restoreOwner);
    }
    return decodeRestorePoint(readPrevVersions()[root.docId], root.docId, restoreOwner);
  } catch (_) { return null; }
}
function hasEarlierVersion() { return earlierVersionForCurrentDoc() !== null; }

// Only a version known to belong to this document can keep its save target.
async function restoreEarlierVersion() {
  const original = root, target = fileBinding.handle, generation = documentEdits.generation;
  const data = earlierVersionForCurrentDoc();   // UXP-165: only this document's snapshot
  if (!data) { flashHint('No earlier version to restore'); return false; }
  if (unsavedToDisk() && !await openConfirmDialog({
    title: 'Restore earlier version?',
    message: 'This replaces the current document with the last auto-saved snapshot. Changes not saved to a file will be replaced.',
    confirmLabel: 'Restore', cancelLabel: 'Keep current',
  })) return false;
  if (root !== original || fileBinding.handle !== target || documentEdits.generation !== generation) return false;
  try {
    if (recoveryTreeIssue(data.root, MAX_OPML_DEPTH)) { flashError('Could not read the earlier version'); return false; }
    const outgoing = capturePayloadOf(root);
    if (!outgoing) { flashError('Could not keep a copy of the current document'); return false; }
    if (USE_DOCUMENT_REVISIONS) {
      // Preserve the outgoing edit before switching. A failed save cancels restore.
      const writer = createRevisionWriter();
      const ack = await writer.enqueue(outgoing);
      if (root !== original || fileBinding.handle !== target || documentEdits.generation !== generation) return false;
      if (!ack.ok) { flashError('Could not save the current version. Nothing was replaced.'); return false; }
      writer.earlier = outgoing;
      revisionWriter = writer;
    }
    if (data.sameDocument) {
      // A snapshot from before a rename must not rename the live file back.
      data.fileName = docLocation.name;
    } else {
      if (data.replacedDocId) data.root.docId = data.replacedDocId;
      retireFileReopen();
      const inFolder = fileBinding.folderHandle || docLocation.pending;   // read before the change
      fileBinding.release();
      docLocation.clearKeys();
      clearLastFileHandle();
      if (inFolder) teardownWorkspace();
      resetRestoreOwner();
    }
    if (!applyAutosaveData(data)) { flashError('Could not read the earlier version'); return false; }
    // The restore swaps `root` as adoptDoc does, so the history and selection recorded against the
    // replaced tree go too: a stale text entry would write its old text into the restored point (#1522).
    undoStack.length = 0; redoStack.length = 0; removedPills.clear();
    pointSelection.clear();
    // Keep the reverse restore under the incoming key, even across a copied id.
    // Suppress the next autosave rotation so it cannot overwrite that provenance.
    _lastSnapshotAt = Date.now();
    const reverse = data.sameDocument ? outgoing : rekeyPayloadDocId(outgoing, root.docId);
    const kept = USE_DOCUMENT_REVISIONS || stashPayloadAsPrev(reverse, root.docId, data.sameDocument);
    updateFmStatus();
    markDirty();
    render();
    flashHint(await kept ? 'Restored the earlier version' : 'Restored, but could not keep a copy of the replaced document.');
    return true;
  } catch (_) { flashError('Could not read the earlier version'); return false; }
}

// UXP-126 first-run Examples state. DECLARED here, ABOVE the boot restore, because the restore
// path reads it: applyAutosaveData's legacy-docId backfill calls scheduleAutosave(), which checks
// _showingExamples. Declared any later, that read is a TDZ ReferenceError, swallowed by
// restoreAutosave's catch, so a docId-less autosave would silently boot as the Examples doc (#854).
// The examples logic itself (startBlankOutline / maybeShowFirstRun)
// stays below with FIRST_RUN_EXAMPLES; only the flag declarations are hoisted.
let _showingExamples = false;
_blankInviteReady = true;   // ALL state syncBlankInvite reads now exists; boot renders before this line no-op
let _adoptingExamples = false;   // true only during the examples adoptDoc, so adoptDoc doesn't self-clear the flag
let _restoredFromAutosave = false;   // UXP-126: did boot load a real doc from localStorage?
// Distinguish blocked storage, damaged data and excessive depth before showing examples.
const RESTORE_FAIL_MSG = {
  blocked: 'Could not read your saved work: this browser is blocking storage for this page. '
    + 'Private windows and locked-down profiles do this. Your previous document is still on disk if you saved one, and File then Open will load it.',
  corrupt: 'Your saved work could not be read: the stored copy is incomplete or damaged. '
    + 'It has not been deleted. Export or open a saved file before typing, because editing here replaces it.',
  deep: 'Your saved work could not be opened: it is nested too deeply to load safely. '
    + 'It has not been deleted. Open your last saved file instead, or share it so the nesting can be flattened.',
};
function restoreFailMessage(reason) { return RESTORE_FAIL_MSG[reason] || null; }

let autosaveRestoreFailed = null;   // #1136: 'blocked' | 'corrupt' | 'deep' - surfaced at boot
(function restoreAutosave() {
  if (USE_DOCUMENT_REVISIONS) return;
  if (loadedFromEmbed) return; // a shared snapshot is authoritative over local autosave
  let raw;
  try {
    raw = localStorage.getItem(AUTOSAVE_KEY);
  } catch(_) { autosaveRestoreFailed = 'blocked'; return; }   // #1136: a blocked profile, not "no autosave"
  if (!raw) return;                                            // genuinely fresh: stay silent
  const data = decodeBootCopy(raw);
  if (!data) { autosaveRestoreFailed = 'corrupt'; return; }
  const issue = recoveryTreeIssue(data.root, MAX_OPML_DEPTH);
  if (issue) { autosaveRestoreFailed = issue; return; }
  if (applyAutosaveData(data)) {
    _restoredFromAutosave = true;
    docLocation.restoreKeys(data);
    _lastSlotWrite = raw;
    _ownSlot = true;
  }
  else autosaveRestoreFailed = 'corrupt';
})();
