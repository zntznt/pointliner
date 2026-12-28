


// The single runtime chokepoint for making `newRoot` the live document. Every
// runtime swap (newFile + both openFile paths) funnels through here, so the
// future document-switcher swaps through this one seam, not four call sites.
// (Load-time bootstrap — the restoreEmbeddedDoc / restoreAutosave IIFEs + the
// post-init block — is a separate one-time path and does NOT go through here:
// it also restores app prefs / snapshot mode and is structurally different.)
//
// Reset the document, file binding, zoom, search, history, storage warnings and checks.
// Display and agenda preferences belong to the app and survive a swap.
function adoptDoc(newRoot, { fileName: fname = 'unsaved', fileHandle: fh = null, workspaceFile: wf = null, restoreFocusId = null, keepWelcome = false } = {}) {
  // An outgoing timer would read the new document. Callers that need to save
  // the old one must flush it first, as switchWorkspaceDoc does.
  cancelPendingAutosave();   // #1888: the idle-time write too, not only the timer
  // UXP-165: reset the snapshot throttle on a doc swap so the NEW doc gets its own snapshot window
  // promptly (rather than inheriting the outgoing doc's cooling timer). The docId gate on restore is
  // what prevents a cross-doc restore; this just makes each doc's rolling snapshot timely. (Declared
  // with the autosave block below; adoptDoc only ever runs post-boot, so it's initialized by then.)
  _lastSnapshotAt = 0;
  resetRestoreOwner();
  // UXP-126: adopting any real doc (an open/new/reopened/swapped one) means the first-run Examples
  // are done — stop suppressing autosave and drop the banner. The examples adoption itself sets
  // _adoptingExamples so it doesn't clear its own flag.
  if (typeof _showingExamples !== 'undefined' && _showingExamples && !_adoptingExamples) {
    _showingExamples = false;
    if (typeof hideExamplesBanner === 'function') hideExamplesBanner();
  }
  // #1192: a stored doc rehydrating ASYNC (workspace reopen, single-file reopen) lands here after
  // first-run already put the Welcome chooser on screen. Take it down, or a returning user meets a
  // welcome modal floating over their own restored work. #1841: outside the branch above, because
  // _showingExamples is already false by the end of boot, and the chooser also blocks autosave.
  // Only first run's own blank document, adopted under the chooser it just opened, keeps it.
  if (_welcomeOpen && !keepWelcome) closeIo();
  standaloneKey = null;
  retireFileReopen();
  root = newRoot;
  if (wf) fileBinding.folder(wf); else if (fh) fileBinding.standalone(fh); else fileBinding.release();
  fileName = fname;
  folderKey = wf ? folderKeyFor(fname) : null;
  // UXP-127: remember a STANDALONE file open (a handle with no folder backing) so next session can
  // reopen it; a folder-backed doc is remembered via WORKSPACE_KEY instead, and a fresh/unsaved doc
  // clears the memory (it has no disk identity to reopen).
  if (hasFSA) { if (fh && !wf) saveLastFileHandle(fh, fname); else if (!fh) clearLastFileHandle(); }
  _wsWarned = false;    // fresh doc → a later lost-access event may warn again
  _wsPromptSnooze = 0;  // #845: a dismissed prompt's snooze belongs to the outgoing doc, not this one
  zoomRoot.home();
  // The row cursor and the selection belong to the OUTGOING document (#1522).
  pointSelection.clear();
  clearTimeout(searchDebounce);
  clearTimeout(_agendaTimer); _agendaTimer = null;   // a pending agenda rebuild belongs to the outgoing doc
  searchQuery = ''; searchQueryLC = ''; searchTerms = [];
  undoStack.length = 0; redoStack.length = 0; removedPills.clear();
  // #1581: the check chips' last verdicts belong to the OUTGOING document. Ids repeat across copies
  // of a file, so without this the first paint of a reopened copy would announce "Check failing" against
  // a verdict the user never saw change. (Not a DOC_CACHES reset: see _checkVerdicts.)
  _checkVerdicts.clear();
  autosaveDisabled = false; storageWarnState = null;
  renderFileName();
  updateTitle();
  document.getElementById('search-box').value = '';            // clear stale search UI on every swap
  document.getElementById('search-clear').classList.remove('on');
  // Reset the doc caches BEFORE the migrations (#807): they consult
  // knownStates()/collectSequences(), which until this bump still serve the OUTGOING doc's
  // cached state set, so an incoming doc's custom-sequence keywords (#BACKLOG …) would read as
  // unknown and migrateTodoText would prepend task markers: silent, permanent text mutation on

  // File→Open. (The reset after buildIndex below stays — migrations/promotions may populate
  // caches mid-run with half-migrated data; that final bump re-clears them.)
  resetDocCaches();
  migrateNodePrefixes(root);
  migrateDocFootnotes(root);   // lift legacy per-node footnotes into the doc store (Phase A)
  applyDocSeed();              // #1243: seed the session RNG from this doc's seed (or Math.random if none)
  normalizeCalendarBindings(root); // #653: every adopted doc gets the {calendars, gamelog} shape (mkRoot has it, but a legacy import / self-contained HTML may not)
  const invalidDateMessages = [];
  promoteLoadedShorthand(root, message => invalidDateMessages.push(message)); // keep adoption feedback out of the toast until the walk finishes
  if (invalidDateMessages.length) flashHint(invalidDateFeedbackSummary(invalidDateMessages));
  const loadMessage = opmlLoadMessage(newRoot.loadReport);   // #1834/#1842: what the file held that this load could not keep
  if (loadMessage) flashError(loadMessage);
  buildIndex(root, null);
  resetDocCaches();
  const assigned = !root.docId; ensureDocId(root);
  if (assigned) scheduleAutosave();                            // normalization #2: a freshly-assigned docId persists; final dirty state stays clean
  markClean();
  plAnnounce('open');   // #847: tell peer tabs which document this tab now holds (they reply if they hold it too)
  // Restore a remembered zoom for this doc, but only if that point STILL EXISTS (the file
  // may have changed on disk since we left).
  zoomRoot.restore(restoreFocusId);
  syncRollLogLabel();   // #1405: rollLog belongs to the DOCUMENT, so a swap must re-derive it too
  render();
}

async function newFile() {
  if (workspaceDir) { await newWorkspaceDoc(); return; }   // folder connected → the new doc lands in the notebook (brief #5b)
  // Confirm whenever there is a document to lose, not only when a FILE would lose edits.
  //
  // Not unsavedToDisk() (UXP-103's "autosave keeps the doc safe" does not hold for New):
  // adoptDoc mints a fresh root.docId, the next autosave overwrites AUTOSAVE_KEY in place, and the
  // prev snapshot is keyed by the OUTGOING docId so earlierVersionForCurrentDoc can never find it
  // again. Default mode needs the prompt most.
  //
  // The gate is docIsBlank, not `dirty`: a document restored from autosave and not yet touched is
  // clean, and New destroys it just the same. A genuinely blank canvas still gets no prompt, so a
  // first-run New stays frictionless.
  if (!docIsBlank(root) && !await openConfirmDialog({
    title: 'Start a new document?',
    message: diskTargetOpen()
      ? 'Your current document has changes not saved to its file. Starting a new one will discard them permanently.'
      : 'Your current document will be replaced. You can bring it back with File, then Restore earlier version.',
    confirmLabel: 'New document', cancelLabel: 'Keep editing',
  })) return;
  // Prompt for a name up front, so a new outline has an identity from the start.
  openInsertDialog({
    icon: { fa: 'fa-solid fa-plus', fb: '+' },
    title: 'New document',
    submitLabel: 'Create',
    fields: [
      { key: 'name', label: 'Name', placeholder: 'e.g. Project notes', value: '',
        hint: 'You can rename it later from the menu header.' },
    ],
    validate: () => true,   // blank is fine → falls back to a default name
    onSubmit: async v => {
      const fname = v.name && v.name.trim() ? toFileName(v.name) : 'unsaved';
      dialogSession.dropReturn();   // #1705: the File button belongs to the old document; the new one starts in its first point
      await adoptDocWithRestorePoint(mkRoot(), { fileName: fname });
      if (!IS_TOUCH && flatRows.length) focusNode(flatRows[0].node.id);   // as dismissWelcome does
    },
  });
}

// adoptDoc, leaving the outgoing document a restore point: New and both File > Open paths. In default
// mode the outgoing document lives only in AUTOSAVE_KEY, and the incoming one's first autosave
// overwrites it in place under a different docId, where earlierVersionForCurrentDoc never looks.
// Order matters twice over:
//   · flush first, so the captured payload is the CURRENT document and not one up to
//     800ms stale (scheduleAutosave's debounce);
//   · capture BEFORE adoptDoc, whose own scheduleAutosave overwrites AUTOSAVE_KEY in place;
//   · stash AFTER adoptDoc, so root.docId is the new identity, and REKEY the payload to it.
// Without the rekey, earlierVersionForCurrentDoc's mis-keyed-entry guard rejects the entry
// (it re-checks the embedded docId against the store key). This is the reopenWorkspaceDoc
// unknownIdentity precedent: the discarded document becomes THIS document's earlier version.
// A shared snapshot never writes AUTOSAVE_KEY (that slot holds the user's own document), so the
// outgoing snapshot is captured from memory instead.
async function adoptDocWithRestorePoint(newRoot, opts) {
  flushPendingAutosave();
  let outgoing = null;
  if (loadedFromEmbed) outgoing = capturePayloadOf(root);
  else { try { outgoing = localStorage.getItem(AUTOSAVE_KEY); } catch (_) {} }
  adoptDoc(newRoot, opts);
  if (outgoing) {
    const rekeyed = rekeyPayloadDocId(outgoing, root.docId);
    if (rekeyed) await stashPayloadAsPrev(rekeyed, root.docId);
  }
}
