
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
  // WAVE-3 HARD-11: the autosave restore sets root from a raw JSON tree, bypassing fromOpml's depth
  // clamp — a tampered localStorage with a pathologically deep tree would overflow the first render/
  // serialize. Reject it (the caller falls back to the Examples doc), so a corrupt blob can't brick boot.
  if (treeDepthExceeds(data.root)) return false;
  root = data.root;
  root.appearance = normalizeAppearance(root.appearance); // #464: a pre-feature autosave has none; guarantee the {tags,props} shape
  root.calendar = normalizeCalendar(root.calendar); // #527: same hole as appearance — a tampered/stale autosave calendar must re-validate here or every date-chip render throws
  if (root.units) root.units = normalizeUnits(root.units) || undefined; // #875: same re-validate for a tampered/stale autosave units table
  normalizeCalendarBindings(root); // #653: guarantee {calendars, gamelog} shape + re-validate each named calendar (a pre-feature or tampered autosave has none / could be broken)
  root.inboxes = normalizeInboxSlots(root.inboxes); // #1582: the same slot list the OPML reader produces, empty slots kept in place
  migrateNodePrefixes(root);
  migrateDocFootnotes(root);   // lift legacy per-node footnotes into the doc store (Phase A)
  applyDocSeed();              // #1243: seed the session RNG from this doc's seed (or Math.random if none)
  buildIndex(root, null); resetDocCaches();
  zoomRoot.restore(data.focusedId);
  if (data.fileName) {
    fileName = data.fileName;
    renderFileName();
    updateTitle();
  }
  if (typeof data.showDone === 'boolean') {
    showDone = data.showDone;
    syncShowBtn('btn-done', 'Done points', showDone);
  }
  if (typeof data.showNotes === 'boolean') { showNotes = data.showNotes; syncNotesBtn(); }
  syncRollLogLabel();   // the third per-document toggle, synced here like its two siblings above (#1405)
  if (VERBOSITY_TIERS.includes(data.verbosity)) { verbosity = data.verbosity; syncVerbosityClass(); }   // the 3-position dial: restore the saved tier + sync the body class
  // New: a single active view. Migrate the legacy additive agendaBars (timeline/calendar
  // could both be open) into the one-at-a-time model: timeline wins, else calendar→month.
  if (data.agendaView === 'week' || data.agendaView === 'month' || data.agendaView === 'timeline' || data.agendaView === '') {
    agendaView = data.agendaView;
  } else if (data.agendaBars && typeof data.agendaBars === 'object') {
    agendaView = data.agendaBars.timeline ? 'timeline' : data.agendaBars.calendar ? 'month' : '';
  }
  if (typeof data.agendaShowRunning === 'boolean') agendaShowRunning = data.agendaShowRunning;
  if (typeof data.agendaShowDone === 'boolean') agendaShowDone = data.agendaShowDone;
  if (typeof data.agendaOverdueOnly === 'boolean') agendaOverdueOnly = data.agendaOverdueOnly;
  if (data.agendaSort === 'date' || data.agendaSort === 'priority') agendaSort = data.agendaSort;   // UXP-132
  if (typeof data.agendaFolderScope === 'boolean') agendaFolderScope = data.agendaFolderScope;      // #1099
  if (typeof data.ganttNamesW === 'number' && data.ganttNamesW > 0) ganttNamesW = clampGanttNamesW(data.ganttNamesW);
  if (data.accentId && ACCENT_PRESETS.some(p => p.id === data.accentId)) accentId = data.accentId;
  if (data.forcedTheme !== undefined) forcedTheme = data.forcedTheme;
  applyTheme();
  if (typeof data.fullWidth === 'boolean') { fullWidth = data.fullWidth; applyWidth(); }
  documentEdits.saved(); // restored state is "clean" relative to disk
  // Backfill a legacy (pre-ensureDocId) autosave. The scheduleAutosave IS needed: the restore
  // sets dirty=false and a read-only session never markDirty()s, so nothing else would persist
  // the assigned docId and every boot would mint a new identity (breaking the per-docId
  // earlier-version snapshots + cross-doc links). Safe mid-hydration: the _opfsReconciled boot
  // gate defers the actual write until reconcile completes (adoptDoc's "normalization #2" idiom).
  if (!root.docId) { ensureDocId(root); scheduleAutosave(); }
  return true;
}

// The lookup id and the original file identity can differ after Open or New.
function earlierVersionForCurrentDoc() {
  try {
    if (!root || !root.docId) return null;
    const entry = readPrevVersions()[root.docId];
    if (!entry || typeof entry.prev !== 'string') return null;
    const d = JSON.parse(entry.prev);
    if (!d || !d.root) return null;
    // Defensive: the stored snapshot's own docId must still match (a corrupt/mis-keyed entry is skipped).
    if (!d.root.docId || d.root.docId !== root.docId) return null;
    // Legacy snapshots cannot prove ownership. Prefer a fresh Save picker.
    d.sameDocument = entry.owner === restoreOwner && !('replacedDocId' in d);
    return d;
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
    if (treeDepthExceeds(data.root)) { flashError('Could not read the earlier version'); return false; }
    const outgoing = capturePayloadOf(root);
    if (!outgoing) { flashError('Could not keep a copy of the current document'); return false; }
    if (data.sameDocument) {
      // A snapshot from before a rename must not rename the live file back.
      data.fileName = fileName;
    } else {
      if (data.replacedDocId) data.root.docId = data.replacedDocId;
      retireFileReopen();
      const inFolder = fileBinding.folderHandle || pendingDir;   // read before the change
      fileBinding.release();
      standaloneKey = folderKey = null;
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
    const kept = stashPayloadAsPrev(reverse, root.docId, data.sameDocument);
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
// WHY a boot restore failed, and what the user can do about it. Pure + Node-testable. (#1136)
//
// Every restore failure ends at the welcome document, whose examples banner ("These are live
// examples to explore") is the OPPOSITE of a warning, so each failure must be named. Same rule as
// the embed path (#449, embedRestoreFailed): every boot losing-copy path flashes, honestly (#845).
//
// Four reasons, four remedies, because a blocked profile and a truncated blob are not the same
// problem (the braceAttemptReason house rule: name the fix, not just the miss).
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
  if (loadedFromEmbed) return; // a shared snapshot is authoritative over local autosave
  let raw;
  try {
    raw = localStorage.getItem(AUTOSAVE_KEY);
  } catch(_) { autosaveRestoreFailed = 'blocked'; return; }   // #1136: a blocked profile, not "no autosave"
  if (!raw) return;                                            // genuinely fresh: stay silent
  let data;
  try { data = JSON.parse(raw); } catch(_) { autosaveRestoreFailed = 'corrupt'; return; }
  // applyAutosaveData returns false for a missing root AND for a tree past MAX_OPML_DEPTH. Those are
  // different problems with different remedies, so separate them here rather than at the catch.
  if (!data || !data.root) { autosaveRestoreFailed = 'corrupt'; return; }
  if (treeDepthExceeds(data.root)) { autosaveRestoreFailed = 'deep'; return; }
  if (applyAutosaveData(data)) {
    _restoredFromAutosave = true;
    standaloneKey = data.standaloneKey || null;
    folderKey = data.folderKey || null;
    _lastSlotWrite = raw;
    _ownSlot = true;
  }
  else autosaveRestoreFailed = 'corrupt';
})();
