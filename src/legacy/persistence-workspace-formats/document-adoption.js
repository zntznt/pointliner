// The caller has installed root. Incoming task keywords must not see the previous
// document's sequences. Drop any caches filled during migration again after indexing.
function initializeLoadedDocument(prepareImport = null) {
  resetDocCaches();
  migrateNodePrefixes(root);
  migrateDocFootnotes(root);
  applyDocSeed();
  if (prepareImport) prepareImport();
  buildIndex(root, null);
  resetDocCaches();
}

// Runtime swaps also replace the file binding, zoom, history and search state.
// Boot and recovery share initialization, not those side effects.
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
  forgetDocumentCaret();
  retireFileReopen();
  root = newRoot;
  if (USE_DOCUMENT_REVISIONS && root.docId && !keepWelcome) pinRecoveryDocument(root.docId);
  if (wf) fileBinding.folder(wf); else if (fh) fileBinding.standalone(fh); else fileBinding.release();
  docLocation.adopt(fname, wf);
  // UXP-127: remember a STANDALONE file open (a handle with no folder backing) so next session can
  // reopen it; a folder-backed doc is remembered via WORKSPACE_KEY instead, and a fresh/unsaved doc
  // clears the memory (it has no disk identity to reopen).
  if (hasFSA) { if (fh && !wf) saveLastFileHandle(fh, fname); else if (!fh && !(USE_DOCUMENT_REVISIONS && keepWelcome)) clearLastFileHandle(); }
  resetWorkspaceWarn();    // fresh doc → a later lost-access event may warn again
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
  document.getElementById('search-box').dispatchEvent(new Event('searchrestore'));
  initializeLoadedDocument(() => {
    normalizeCalendarBindings(root);
    const invalidDateMessages = [];
    promoteLoadedShorthand(root, message => invalidDateMessages.push(message)); // keep adoption feedback out of the toast until the walk finishes
    if (invalidDateMessages.length) flashHint(invalidDateFeedbackSummary(invalidDateMessages));
    const loadMessage = opmlLoadMessage(newRoot.loadReport);
    if (loadMessage) flashError(loadMessage);
  });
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
  if (docLocation.directory) { await newWorkspaceDoc(); return; }   // folder connected → the new doc lands in the notebook (brief #5b)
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
      : USE_DOCUMENT_REVISIONS
        ? 'Your current document will be kept in File → Recover browser copies.'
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

// Only the legacy writer rekeys the outgoing shared slot under the incoming id.
async function adoptDocWithRestorePoint(newRoot, opts) {
  let outgoing = null;
  if (USE_DOCUMENT_REVISIONS && !loadedFromEmbed) {
    commitActiveEdit();
    const original = root, generation = documentEdits.generation, current = folderConnectionGuard();
    if (!_welcomeOpen && !_showingExamples && (documentEdits.dirty || (!diskTargetOpen() && !docIsBlank(root)))) {
      const payload = capturePayloadOf(original);
      const saved = payload && await writeDocumentRevision(payload);
      if (!current() || documentEdits.generation !== generation) {
        flashHint('The document changed. Try again when ready.');
        return false;
      }
      if (!saved) {
        revisionBackupFailed = true;
        updateDirtyDot();
        showStorageWarn('hard', 'Could not keep the current document. Save to a file before switching.');
        return false;
      }
    }
  } else if (!USE_DOCUMENT_REVISIONS) {
    flushPendingAutosave();
    if (loadedFromEmbed) outgoing = capturePayloadOf(root);
    else { try { outgoing = localStorage.getItem(AUTOSAVE_KEY); } catch (_) {} }
  }
  adoptDoc(newRoot, opts);
  if (outgoing) {
    const rekeyed = rekeyPayloadDocId(outgoing, root.docId);
    if (rekeyed) await stashPayloadAsPrev(rekeyed, root.docId);
  }
}
