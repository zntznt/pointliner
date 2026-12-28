

// ══════════════ DOMAIN: Persistence, workspace & import/export ══════════════
// ─── file I/O ─────────────────────────────────────────────────────────────────

const hasFSA = 'showOpenFilePicker' in window;
// #1112: hasFSA is PRESENCE. The method exists in profiles that refuse to open the picker,
// so presence is not capability -- the same distinction #1113 drew for OPFS. fsaOk starts
// optimistic and is cleared the first time a picker is actually refused.
// #1583: and it must be READ: a gate branching on presence reopens the refused picker on each
// Save. Anything asking "will the picker open
// here?" reads fsaOk (Save asks through currentSaveRoute); hasFSA is only for "does the API exist",
// and a test censuses its reads. Session-scoped like opfsOk, deliberately not persisted: a reload
// starts optimistic again, so a false refusal costs one session at most and needs no reset control.
let fsaOk = hasFSA;
// #1583: what Save does right now, by capability. A bound file writes back in place with no picker,
// even after a refusal; otherwise Save asks the picker where it opens, else it downloads, which is
// exactly the no-API tier. Pure, so the status line, the Save row and the backup nudge can ask the
// same question saveFile acts on instead of each re-deriving it.
function saveRoute({ bound, fsaOk } = {}) {
  if (bound) return 'write';
  return fsaOk ? 'pick' : 'download';
}
function currentSaveRoute() { return saveRoute({ bound: !!fileBinding.handle, fsaOk }); }
const OPML_TYPE = { description:'Pointliner document (.opml)', accept:{'text/x-opml':['.opml']} };
// Did the picker get REFUSED, or did the user cancel it (#1112)? The two are indistinguishable by
// error name, and treating a refusal as a cancel makes Save silently do nothing. Measured in Chromium: a refused showSaveFilePicker rejects with **AbortError in 1ms**,
// message "The user aborted a request", when no user aborted anything. Other refusals arrive as
// NotAllowedError, which the existing catches already report.
//
// So: anything that is not AbortError is a refusal. An AbortError that arrives faster than a human
// could see, reach and dismiss a native dialog is a refusal too.
//
// This is a HEURISTIC and the threshold is a judgement call, not a fact. The asymmetry is what
// justifies it: a false "refused" costs a visible message plus a download that works (and Save
// downloading until a reload, #1583), while a false "cancelled" is a silent Save. 250ms sits 250x above the measured refusal and well under any real dismissal, so both
// errors are unlikely and the cheap one is the survivor.
const PICKER_REFUSAL_MS = 250;
function pickerOutcome({ errName, elapsedMs, message } = {}) {
  // #1583: Chromium's answer to a second picker opened while one is already showing. runPicker's
  // flag stops that call reaching the browser at all; this is the second line of defence for one that
  // got there anyway. Busy, not refused: the picker on screen proves the capability.
  if (errName === 'NotAllowedError' && /already active/i.test(String(message || ''))) return 'busy';
  if (errName !== 'AbortError') return 'refused';
  return (Number(elapsedMs) >= 0 && Number(elapsedMs) < PICKER_REFUSAL_MS) ? 'refused' : 'cancelled';
}

// Run a picker and classify its failure. Returns { ok, value, outcome } -- outcome is null on
// success, else 'cancelled' | 'refused' | 'busy'. Callers decide what to do; this only answers "what
// happened", so the decision stays in one testable place (#1112).
//
// #1583: ONE picker at a time. Chromium rejects a picker opened while another is showing with
// NotAllowedError "File picker already active", and pickerOutcome reads a NotAllowedError as a
// refusal. Once a refusal governs Save, a fast double ⌘S (or File, Save, then ⌘S) would turn
// Save into a download until reload. So a second call answers 'busy' WITHOUT opening anything, and
// 'busy' never touches fsaOk. Every caller acts only on 'refused', so busy is a quiet no-op: the
// picker already on screen is the feedback.
let _pickerInFlight = false;
async function runPicker(fn) {
  if (_pickerInFlight) return { ok: false, error: null, outcome: 'busy' };
  _pickerInFlight = true;
  const t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
  try {
    return { ok: true, value: await fn(), outcome: null };
  } catch (e) {
    const t1 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    const outcome = pickerOutcome({ errName: e && e.name, elapsedMs: t1 - t0, message: e && e.message });
    if (outcome === 'refused') fsaOk = false;   // capability learned by experience, as opfsOk is (#1113)
    return { ok: false, error: e, outcome };
  } finally {
    _pickerInFlight = false;
  }
}
// The message a refused picker earns. Names the browser as the cause and the way out, rather than
// echoing a raw DOMException the user cannot act on. `fallback` is what the app did instead.
function pickerRefusedMessage(what, fallback) {
  return 'This browser would not open the file picker for ' + what + '. '
    + (fallback || 'Use File then Export to save a copy.')
    + ' (Private browsing and locked-down profiles do this.)';
}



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

// Rename the current outline from the menu header. On a Chromium file handle the
// disk file is actually renamed (move within its directory); otherwise it just
// sets the in-memory name the next Save/download will use. Folder-backed docs use
// their own rename path elsewhere, so this guards to the single-file case.
// Commit a new display name (the bare, extension-less name the user typed inline in
// the menu header). Normalizes to a storage filename, renames the on-disk file when we
// hold a Chromium handle, and refreshes the header/title. No-op on an unchanged name or
// in folder mode (folder docs are renamed via the folder, not here). Returns nothing;
// errors flash and leave the name unchanged.
async function commitFileName(rawDisplay) {
  const trimmed = (rawDisplay || '').trim();
  if (!trimmed) return;                       // empty → keep the current name
  const next = toFileName(trimmed);
  if (next === fileName) return;              // unchanged

  if (workspaceDir) {
    if (!(hasFSA && fileBinding.folderHandle && fileBinding.folderHandle.move)) return;
    const file = fileBinding.folderHandle, dir = workspaceDir, doc = root, prevName = fileName;
    const current = () => workspaceDir === dir && fileBinding.folderHandle === file && root === doc;
    // Share the atomic-write lane: a late replacement must not recreate the old name.
    let others;
    do {
      while (_wsWriting) await _wsWriting.promise.catch(() => {});
      if (!current() || fileName !== prevName || _wsReconciling) return;
      others = (await listWorkspaceNames(dir)).filter(n => n !== prevName);
    } while (_wsWriting);
    if (!current() || fileName !== prevName || _wsReconciling) return;
    const target = uniqueWorkspaceName(others, next);
    async function moveFile() {
      await fileBinding.folderHandle.move(workspaceDir, target);
      if (workspaceDir !== dir) {
        if (!workspaceDir && fileBinding.handle === file && root === doc) {
          fileName = target;
          renderFileName(); updateTitle();
        }
        return;
      }
      openTabs = openTabs.map(n => n === prevName ? target : n);
      persistOpenTabs();
      if (!current()) { renderDocTabs(); refreshWorkspaceIndex(); return; }
      folderKey = folderKeyFor(target);
      fileName = target;  // Moving does not mean we read the disk version. Keep the old conflict anchor.
    }
    _wsSelfWriting = true;
    const promise = moveFile().finally(() => { _wsSelfWriting = false; _wsWriting = null; });
    _wsWriting = { file, doc, promise, rename: true };
    try { await promise; }
    catch (e) { flashError('Could not rename the file: ' + (e.message || e)); return; }
    if (!current() || fileName !== target) return;
    try { await rememberFolderDoc(workspaceDir, target); } catch (_) {}
    if (!current() || fileName !== target) return;
    renderFileName(); updateTitle(); renderWorkspaceAffordance(); refreshWorkspaceIndex();
    flashHint('Renamed to “' + displayName(target) + '”');
    return;
  }

  if (hasFSA && fileBinding.handle && fileBinding.handle.move) {
    try { await fileBinding.handle.move(next); } catch (e) { flashError('Could not rename the file: ' + (e.message || e)); return; }
  }
  fileName = next;
  renderFileName(); updateTitle(); markDirty();
  flashHint('Renamed to “' + displayName(fileName) + '”');
}

async function openFile() {
  // UXP-103: confirm only on a real loss risk (a stale file handle / snapshot), not for an
  // auto-saved default-mode doc.
  if (unsavedToDisk() && !await openConfirmDialog({
    title: 'Discard unsaved changes?',
    message: 'Your current document has changes not saved to its file. Opening a different one will discard them permanently.',
    confirmLabel: 'Discard', cancelLabel: 'Keep editing',
  })) return;
  // #1583: presence on purpose, unlike Save. Open has no fallback known to work where the picker is
  // refused, its refusal message names drag-and-drop (which does), and a retry is how a false
  // refusal heals.
  if (hasFSA) {
    try {
      const picked = await runPicker(() => window.showOpenFilePicker({ types:[OPML_TYPE] }));
      if (!picked.ok) {
        // #1112: refused, not cancelled -- say so and point at the picker-free path that works.
        if (picked.outcome === 'refused') flashError(pickerRefusedMessage('opening a file', 'Drag a file onto the page, or use a different browser.'));
        return;
      }
      const [newHandle] = picked.value;
      const file = await newHandle.getFile();
      const text = await file.text();
      await adoptDocWithRestorePoint(fromOpml(text), { fileName: file.name, fileHandle: newHandle });
    } catch(e) { if (e.name!=='AbortError') flashError('Could not open: '+e.message); }
  } else {
    const inp = document.createElement('input');
    inp.type='file'; inp.accept='.opml,text/x-opml,application/xml,text/xml';
    inp.onchange = async () => {
      const file = inp.files[0]; if (!file) return;
      try { await adoptDocWithRestorePoint(fromOpml(await file.text()), { fileName: file.name }); }
      catch(e) { flashError('Invalid file: '+e.message); }
    };
    inp.click();
  }
}

async function saveFile() {
  // #1583: branch on what Save can do HERE, not on whether the API exists. After a refusal an unbound
  // Save goes straight to the download the first refusal already announced, instead of reopening the
  // refused picker and repeating the error on every press.
  const route = currentSaveRoute();
  if (route === 'write') { if (await writeH(fileBinding.handle)) flashHint('Saved “' + displayName(fileName) + '”'); }
  else if (route === 'pick') await saveAsFile();
  else dlOpml();
}
async function saveAsFile() {
  const doc = root;
  if (fsaOk) {   // #1583: capability, not presence -- a refused profile downloads, as the no-API tier does
    try {
      const picked = await runPicker(() => window.showSaveFilePicker({
        suggestedName: (fileName==='unsaved' ? 'outline' : fileName.replace(/\.opml$/i,'')) + '.opml',
        types:[OPML_TYPE],
      }));
      if (doc !== root) return;
      const fallback = currentSaveRoute() === 'write'
        ? 'Downloading a copy instead. Save still writes to the original file.'
        : 'Downloading a copy instead, and Save will keep downloading until you reload.';
      // #1112: a REFUSED picker is not a cancel. Fall through to the download that already works
      // (dlOpml is the non-FSA tier's save, three lines below) and say why, instead of a silent Save.
      if (!picked.ok) {
        if (picked.outcome === 'refused') { flashError(pickerRefusedMessage('saving', fallback)); dlOpml(); }
        return;   // 'cancelled' stays silent, which is correct for a real dismissal
      }
      const wasFolderBacked = !!(fileBinding.folderHandle || pendingDir);
      if (await writeH(picked.value, { saveAs: true })) {
        flashHint(wasFolderBacked
          ? 'Saved “' + displayName(fileName) + '” as a standalone file (no longer in the folder)'
          : 'Saved “' + displayName(fileName) + '”');
      }
    } catch(e) { if (e.name!=='AbortError') flashError('Could not save: '+e.message); }
  } else dlOpml();
}
function dlOpml() {
  // try/catch mirrors writeH: a serialize failure (e.g. toOpml stack-overflow on a ~3000-deep tree)
  // must flash the error, not fail the download silently with no feedback. The localStorage autosave backstop still holds the doc, so this is a lost SAVE, not
  // lost data — but the user must be told, like the FSA path already does.
  try {
    const blob = new Blob([withFoldedActive(() => toOpml(root))],{type:'text/x-opml'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href=url; a.download=(fileName==='unsaved'?'outline':fileName.replace(/\.opml$/i,''))+'.opml';
    a.click(); URL.revokeObjectURL(url);
    if (!diskTargetOpen()) markClean();
    flashHint('Downloaded “' + a.download + '”');
  } catch (e) {
    flashError('Could not save: ' + (e && e.message ? e.message : e));
  }
}
// Serialize saves across handles, including a folder move still pending after disconnect.
let standaloneWrites = Promise.resolve();
async function writeH(h, { creating = false, saveAs = false } = {}) {
  try {
    if (!saveAs && workspaceDir && h === fileBinding.folderHandle) return await writeCurrentWorkspaceFile({ explicit: true, creating });
    const doc = root, previous = fileBinding.handle;
    const gen0 = documentEdits.generation, doc0 = root.docId, opml = withFoldedActive(() => toOpml(root));
    const folderWrite = _wsWriting?.promise;
    const write = standaloneWrites.then(async () => {
      if (folderWrite) await folderWrite.catch(() => {});
      const w = await h.createWritable(); await w.write(opml); await w.close();
    });
    standaloneWrites = write.catch(() => {});   // a failed save must not block retries
    await write;
    if (root !== doc || fileBinding.handle !== previous) return false;
    if (saveAs) {
      retireFileReopen();
      const inFolder = fileBinding.folderHandle || pendingDir;   // or in one waiting for Reconnect; read before the change
      fileBinding.standalone(h);
      fileName = h.name;
      saveLastFileHandle(h, h.name);
      folderKey = null;
      if (inFolder) await teardownWorkspace();
      if (root !== doc || fileBinding.handle !== h) return false;
      renderFileName(); updateTitle();
      if (gen0 !== documentEdits.generation) { documentEdits.missingFromFile(); updateDirtyDot(); updateSaveStatus(); }
    }
    if (writeOutcome(gen0, documentEdits.generation, doc0, root.docId) === 'clean') markClean();
    return true;
  }
  catch(e) {
    if (!saveAs && workspaceDir && (h === fileBinding.folderHandle || h === fileBinding.handle)) degradeWorkspace('Lost access to the folder. Reconnect, or use Save as to keep your work.');
    else flashError('Save failed: ' + e.message);
    return false;
  }
}

// ─── workspace folder (connect · persist · reconnect) ─────────────────────────
// A durable on-disk backing folder for the multi-doc workspace. Connecting a folder writes the current
// document into it once (reusing the existing OPML Save path) and remembers the
// folder handle in IndexedDB, so the app auto-reconnects on the next launch. Chromium-gated on showDirectoryPicker
// (the directory handle + queryPermission are a separate File System Access surface
// from hasFSA's showOpenFilePicker).
const hasWorkspace = 'showDirectoryPicker' in window;
let workspaceDir = null;   // the permission-granted FileSystemDirectoryHandle this session, or null
let pendingDir = null;     // a rehydrated stored handle awaiting a re-permission gesture (→ 'reconnect')
// Per-doc view state: switching between folder docs would otherwise drop you at root with the
// scroll lost. Collapse already
// round-trips through OPML (_collapsed), so only zoom + scroll are lost; remember them per doc,
// keyed by fileName. IN-MEMORY ONLY (session ergonomics, not file storage): a zoomed-node id
// baked into a portable OPML that syncs to another machine — where the node may not exist — is a
// hazard, not a feature. Restore is validity-guarded (the node must still exist).
const docViewState = new Map();   // fileName → { focusedId, scrollY }
function captureDocView(name) {
  if (!name) return;
  docViewState.set(name, { focusedId: zoomRoot.id, scrollY: window.scrollY || 0 });   // the outline scrolls the window (cf. ensureRowVisible)
}
let workspaceIndex = null; // CF-1: the in-memory cross-doc link/backlink index (buildWorkspaceIndex), or null when no workspace. NOT a _varsVer doc-cache — rebuilt on workspace/FS events, not per-edit.
let _wsIndexGen = 0;       // §5.1: the cross-doc generation — monotonic, bumped on every successful index (re)build; every cross-doc memo (wsDocVars, future folder reducers) keys on workspaceIndex.gen, the _varsVer twin for the folder.
let _wsWriting = null;     // The file and promise of the current version check + atomic write + re-anchor.
let _wsWarned = false;     // one lost-access warning per event — never re-nag per tick (reset on reconnect/disconnect/swap)
let _wsLostAnchor = null;  // #1786: the anchor at the moment folder access was lost, read once by the reconnect
let _wsKnownModified = 0;  // sync-safety: lastModified of the workspace file as we last READ or WROTE it. The pre-write staleness check compares disk vs this; anchored on every load (anchorWorkspaceFile) and after every successful write (post-write getFile().lastModified, NOT wall-clock, so our own writes never read as external).
let _wsKnownSize = 0;      // sync-safety #840: byte size (File.size) captured with the SAME getFile() as _wsKnownModified, everywhere the anchor is set. The second fingerprint: an external write landing in the same mtime bucket (FAT/exFAT 2s granularity, second-truncating or mtime-preserving sync tools) is caught by its size differing. 0 = never anchored (size-unknown → mtime-only verdict).
let _wsSelfWriting = false;// sync-safety: true across our own atomic write+move, so the FileSystemObserver / refocus detector ignores the change WE just made (else it'd flag our own save as external and loop).
let _wsReconciling = false;// sync-safety: a reconcile prompt is open; suppress autosave + further detection until the user decides.
let _wsPromptSnooze = 0;   // #845: epoch-ms until which a DISMISSED reconcile prompt is not re-asked. Dismissal defers the decision (writes stay paused); it never picks a side.
const WS_PROMPT_SNOOZE_MS = 2 * 60 * 1000;   // the re-ask window after Escape/backdrop on the reconcile prompt
const WORKSPACE_KEY = 'workspaceDir';
const OPEN_TABS_KEY = 'openTabs';   // IndexedDB: the persisted list of open document tabs
const LASTFILE_KEY  = 'lastFile';   // IndexedDB: the last STANDALONE (non-folder) FileSystemFileHandle + name (UXP-127)

// Names and even document ids can coincide for different files. Pair the
// remembered handle with this opening's autosave, never with the path alone.
let standaloneKey = null;
async function saveLastFileHandle(handle, name) {
  standaloneKey = uid();
  try { await idbSet(LASTFILE_KEY, { handle, name, standaloneKey }); } catch (_) {}
}
// Which folder file the document on screen came from. It travels with the autosave, so a reopen can
// tell that document's own edits from a copy in another file: a docId and a name prove neither.
let folderId = null;    // this folder's mark, stored beside its handle
let folderKey = null;   // that mark and the file name, or null when the document came from elsewhere
function folderKeyFor(name) { return (folderId ||= uid()) + '/' + name; }
function rememberFolderDoc(dir, name) {
  folderId ||= uid();
  return idbSet(WORKSPACE_KEY, { dir, name, id: folderId });
}
async function clearLastFileHandle() { try { await idbDel(LASTFILE_KEY); } catch (_) {} }

// ─── document tabs (over the workspace switcher) ───────────────────────────────
// A tab strip that surfaces the existing workspace switcher: tabs are the documents
// you've OPENED this session (editor-style, not the whole folder), one doc in memory,
// switching reuses switchWorkspaceDoc → adoptDoc (the proven swap). Chromium-workspace
// only (gated on workspaceDir, like the switcher). State is a plain list of filenames;
// the active tab is the live `fileName`. The list ops below are PURE + Node-testable;
// the DOM strip (renderDocTabs) and persistence wrap them. Same-file-twice and
// N-docs-in-memory are deliberately out of scope (identity/persistence break — see the
// tabs analysis); a tab is a distinct workspace file.
let openTabs = [];   // [filename, …] in tab order

// Add `name` to the tab list if absent (no duplicates — a file is one tab). Returns a
// NEW list (pure); callers assign + persist. Order: append (newly opened goes last).
function tabAdd(tabs, name) {
  if (!name) return tabs.slice();
  return tabs.includes(name) ? tabs.slice() : [...tabs, name];
}

// Close `name`. Returns { tabs, nextActive } where nextActive is the filename to switch
// to IF the closed tab was the active one (else null — no switch needed). Picks the
// neighbor at the same index (the tab that slid into its place), falling back to the new
// last tab, or null when the strip is now empty. Pure.
function tabClose(tabs, name, active) {
  const i = tabs.indexOf(name);
  if (i < 0) return { tabs: tabs.slice(), nextActive: null };
  const next = tabs.filter(t => t !== name);
  if (name !== active) return { tabs: next, nextActive: null };   // closed a background tab
  if (!next.length) return { tabs: next, nextActive: null };      // closed the last tab
  const pick = next[Math.min(i, next.length - 1)];                // the tab now at that slot
  return { tabs: next, nextActive: pick };
}

// #1514: which tab the STRIP's focus lands on after `name` closes -- the tab that slid into its
// slot, else the new last one, else null (nothing left to focus; the strip is gone). Same rule
// `tabClose` uses to pick `nextActive`, but applied whether or not the closed tab was the active
// one: `nextActive` answers "which document do we switch to", which is null for a background tab,
// and focus still has to go somewhere. Pure.
function tabFocusAfterClose(tabs, name) {
  const i = tabs.indexOf(name);
  if (i < 0) return null;
  const next = tabs.filter(t => t !== name);
  return next.length ? next[Math.min(i, next.length - 1)] : null;
}

// #1514 (P4): closing a tab is a state change with no visual echo for a keyboard user -- the strip
// just has one fewer chip. `display` is the displayName, not the filename. Pure.
function tabCloseSay(display, remaining) {
  const left = remaining === 1 ? '1 document open' : remaining + ' documents open';
  return 'Closed ' + display + '. ' + (remaining ? left + '.' : 'No documents open.');
}

// The filename `dir` steps away from `active` in the tab order, wrapping. dir = +1 next,
// -1 previous. Returns null when there are fewer than 2 tabs (nothing to cycle to). Pure.
function tabCycle(tabs, active, dir) {
  if (tabs.length < 2) return null;
  const i = tabs.indexOf(active);
  if (i < 0) return tabs[0];
  return tabs[(i + dir + tabs.length) % tabs.length];
}

// Pure: the File-menu affordance state machine. Precedence — the capability gate wins
// first, then a live connection (split by whether the current doc is folder-backed:
// 'connected' = Save writes here; 'connected-detached' = folder connected but this doc
// isn't in it, Finding 8), then a rehydrated-but-unpermissioned handle, else the offer
// to connect. (Node-testable; no DOM.)
function workspaceAffordance({ hasWorkspace, connected, pending, backed }) {
  if (!hasWorkspace) return 'invite';
  if (connected) return backed ? 'connected' : 'connected-detached';
  if (pending) return 'reconnect';
  return 'connect';
}

// Pure: the document's title — its first point's display text, first line, markdown
// stripped. Empty when the document has no points (or an empty first point). Used to
// name a freshly-created workspace file. (Node-testable; no DOM.)
function firstLineTitle(doc) {
  const first = doc && Array.isArray(doc.children) ? doc.children[0] : null;
  if (!first) return '';
  const line = (textForDisplay(first) || '').split('\n', 1)[0];
  return stripMd(line).trim();
}

// Pure: the .opml filename to create in the connected folder. Mirrors saveAsFile's
// suggested-name logic (keep a real current name; else derive from the title; else
// 'outline'), normalized to a single '.opml' suffix and sanitized of path separators /
// filesystem-reserved characters so getFileHandle never sees a nested path or an
// illegal name. (Node-testable; no DOM.)
function workspaceFileName(doc, currentName) {
  let base = (currentName && currentName !== 'unsaved')
    ? currentName.replace(/\.opml$/i, '')
    : (firstLineTitle(doc) || 'outline');
  base = base.replace(/[\/\\]+/g, ' ')             // path separators → space (never a nested path)
             .replace(/[\x00-\x1f<>:"|?*]+/g, '')  // control + filesystem-reserved characters
             .replace(/\s+/g, ' ')
             .trim();
  if (!base) base = 'outline';
  return base + '.opml';
}

// Pure: a collision-safe filename within the folder (brief #5b). `existing` is the set of
// names already present (array or Set); `base` is a workspaceFileName(...) result. If the
// base is free, keep it; else insert '-2', '-3', … before the '.opml' suffix until free.
// Case-insensitive compare (filesystems are often case-insensitive). (Node-testable.)
function uniqueWorkspaceName(existing, base) {
  const taken = new Set([...(existing || [])].map(n => String(n).toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  const stem = base.replace(/\.opml$/i, '');
  for (let i = 2; ; i++) {
    const cand = stem + '-' + i + '.opml';
    if (!taken.has(cand.toLowerCase())) return cand;
  }
}

// Pure (#839): is the document effectively blank — nothing a user would miss if it were
// swapped out? True when no point in the tree carries any text, note, or properties, and
// no document-level config (saved searches, templates, data packs) rides the root: the
// fresh-boot document. connectWorkspace uses this to decide that connecting a blank doc
// to a folder that already holds a file under the derived name means OPENING that
// document, never writing over it. (Node-testable; no DOM.)
// A point counts through pointHasOwnContent, the predicate every "is it empty" door shares (#1580),
// so a document holding only a query base is not blank. Document config counts the way toOpml decides to write it, so a

// calendar, units or footnotes set up before the first point are not discarded either, while mkRoot's
// empty defaults and the identity and preference fields (docId, seed, journal, rollLog) still read
// as blank. A test censuses toOpml's head so a new document field cannot go unclassified.
function docIsBlank(doc) {
  if (!doc) return true;
  if ((doc.savedSearches || []).length || (doc.templates || []).length || (doc.plugins || []).length) return false;
  const app = doc.appearance;
  if ((doc.footnotes || []).length || doc.calendar || Object.keys(doc.calendars || {}).length
    || Object.keys(doc.units || {}).length || Object.keys(doc.xhead || {}).length   // xhead: a newer build's config (#1842)
    || (app && (Object.keys(app.tags || {}).length || Object.keys(app.props || {}).length))) return false;
  const blank = n => !pointHasOwnContent(n) && (n.children || []).every(blank);
  return (doc.children || []).every(blank);
}

// Pure (#839): what should connect do about the filename it derived for the current doc?
// getFileHandle(name, {create:true}) OPENS an existing file rather than failing, and the
// first write TRUNCATES it — so a taken name must never be written blind (the blank-doc
// derived name is 'outline.opml', also the likeliest name already in a real notebook;
// the clobbered content never touched this browser, so no restore point could help).
//   - name free                     → 'create' under it (the normal first-connect flow)
//   - name taken + current doc blank → 'adopt' the existing file (connect = open the
//                                      notebook; a blank doc has nothing to lose)
//   - name taken + real content      → 'create' under a collision-safe uniqueWorkspaceName
// Case-insensitive like uniqueWorkspaceName (filesystems often are). (Node-testable.)
function connectWriteDecision({ existing, name, blank }) {
  const taken = new Set([...(existing || [])].map(n => String(n).toLowerCase()));
  if (!taken.has(String(name).toLowerCase())) return { action: 'create', name };
  if (blank) return { action: 'adopt', name };
  return { action: 'create', name: uniqueWorkspaceName(existing, name) };
}

// Pure: shape a raw directory listing into the document list — keep only '.opml' files
// (case-insensitive), de-dupe (case-insensitive, first spelling wins), and sort locale-
// aware/case-insensitive for a stable menu. (Node-testable; no DOM.)
function workspaceDocList(names) {
  const seen = new Set();
  const out = [];
  for (const n of (names || [])) {
    if (!/\.opml$/i.test(n)) continue;
    const lc = n.toLowerCase();
    if (seen.has(lc)) continue;
    seen.add(lc); out.push(n);
  }
  return out.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
}

// ── sync-safety pure cores (folder-backed write reconciliation) ───────────────
// Folder sync (Dropbox/iCloud/Drive on the workspace folder) can change a doc's
// file under a live handle. Before overwriting, the app compares the on-disk
// lastModified against the value it captured when it last read OR wrote the file
// (`_wsKnownModified`). This pure decision encodes the whole safety contract so
// the dangerous race logic is Node-testable without a filesystem:
//   - disk not newer than known        → SAFE to overwrite           → 'write'
//   - disk newer, but no unsaved edits  → lossless to take theirs     → 'reload'
//   - disk newer AND unsaved edits      → genuine divergence          → 'prompt'
// `knownModified` null/0 (never anchored, e.g. a brand-new file) is treated as
// "we own it" → 'write' (there is nothing on disk we could be clobbering).
//
// #840: mtime alone cannot distinguish an EXTERNAL write that landed in the same
// mtime bucket — FAT/exFAT's 2s granularity, sync clients truncating to whole
// seconds, sync tools that preserve the SOURCE file's mtime — from our own
// unchanged write. So the anchor carries a second fingerprint: the BYTE SIZE of
// the file as we last read/wrote it (`_wsKnownSize`, File.size — free on the same
// getFile()). At disk <= known, a DIFFERENT size proves the bytes are not our last
// write → external (prompt/reload by dirty). Sizes unknown (either side missing /
// non-finite, or knownSize 0 = never anchored) keep the mtime-only verdict, so a
// pre-#840 caller or a fresh anchor never regresses to a false prompt.
// RESIDUAL (documented, accepted): an external write with an identical mtime AND
// an identical byte size remains undetectable — mtime+size is the practical
// fingerprint short of hashing the file on every check.
function reconcileAction({ diskModified, knownModified, diskSize, knownSize, dirty, creating = false }) {
  // A newly allocated file has its own mtime, and no anchor yet. Only an empty
  // target is safe to initialize. A non-empty file won the name race; ask first.
  if (creating) return diskSize === 0 ? 'write' : 'prompt';
  const disk = Number(diskModified) || 0;
  const known = Number(knownModified) || 0;
  if (disk <= known) {
    const ds = Number(diskSize), ks = Number(knownSize);
    const sizesKnown = Number.isFinite(ds) && Number.isFinite(ks) && ks > 0;
    if (!sizesKnown || ds === ks) return 'write';   // disk is what we last saw — safe
    // same mtime bucket but different bytes → an external write we would otherwise clobber
  }
  return dirty ? 'prompt' : 'reload';    // disk changed externally
}

// #746 pure decision: at boot, is the on-disk file the authoritative copy (vs the local
// autosave)? Prefer a LIKE-FOR-LIKE filesystem-mtime comparison — the on-disk mtime against the
// mtime we recorded when we last wrote the file (knownFileMod, same clock). Only when no mtime
// was recorded (a pre-#746 autosave, or a doc that never had a folder file) fall back to the
// legacy wall-clock savedAt compare, which cross-device sync skew can invert. Testable without a
// filesystem so the clock-skew data-loss case is pinned.
function bootPrefersFile({ diskModified, knownFileMod, localSavedAt }) {
  const disk = Number(diskModified) || 0;
  const known = Number(knownFileMod) || 0;
  if (known > 0) return disk > known;              // same filesystem clock — robust
  return disk >= (Number(localSavedAt) || 0);      // legacy fallback (no recorded mtime)
}
// Pure: do two toOpml() outputs hold the same document? toOpml carries no clock, so a boot copy
// that only moved view state serializes byte-identical and never reads as unsaved.
function sameSavedOpml(a, b) {
  return String(a) === String(b);
}
// Pure (#1785): did the file win over a copy of the SAME document that holds something the file
// lacks? The browser slot records the mtime from BEFORE the folder write it triggered, so after any
// edit the file reads as newer at boot; only different content is a real divergence worth a restore
// point and an "updated elsewhere" notice.
function bootCopyDiverged({ knownFileMod, localId, fileId, localOpml, fileOpml }) {
  return Number(knownFileMod) > 0 && !!localId && localId === fileId && !sameSavedOpml(localOpml, fileOpml);
}
// Pure (#1786): the file mtime to compare against on reopen. A reconnect after lost access has the
// anchor this session last wrote, newer than a browser slot that may have stopped updating (a doc
// past the localStorage ceiling); it applies only to the same file and document it was taken from.
function reopenKnownFileMod({ lost, name, docId, slotMod }) {
  return lost && lost.mod > 0 && lost.name === name && lost.docId && lost.docId === docId ? lost.mod : slotMod;
}

// Pure: the temp filename for an atomic write. We write here, then move() over the
// real name, so a sync tool or a crash can never observe a half-written target.
// A `.pltmp` suffix (not the live `.opml`) so a stray temp is never listed as a document by
// workspaceDocList's `.opml$` filter. A per-write unique suffix: the `_wsWriting`
// coalescing lock does NOT cover switchWorkspaceDoc's pre-swap flush (it bypasses the lock and writes
// directly), so a switch racing the in-flight autosave CAN produce two concurrent writers on one
// file; a unique temp keeps them off each other's temp so neither move() throws a false save error.
// A monotonic suffix keeps each writer on its own temp; move() is still atomic over the real target.
let _wsTmpSeq = 0;
function tmpWriteName(name) {
  return '.' + String(name).replace(/\.opml$/i, '') + '.' + (_wsTmpSeq++) + '.pltmp';
}

// ── IndexedDB handle store ────────────────────────────────────────────────────
// A FileSystemDirectoryHandle is structured-cloneable but NOT JSON-serializable, so it
// can't ride localStorage like the autosave snapshot — it must live in IndexedDB. A
// minimal promise wrapper over a single 'kv' object store; the workspace handle is the
// only key for now. (Browser-only; exercised by the §6 IndexedDB round-trip, not Node.)
function idbOpen() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('pointliner', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function idbGet(k) {
  const db = await idbOpen();
  return new Promise((res, rej) => { const t = db.transaction('kv', 'readonly').objectStore('kv').get(k); t.onsuccess = () => res(t.result); t.onerror = () => rej(t.error); });
}
async function idbSet(k, v) {
  const db = await idbOpen();
  return new Promise((res, rej) => { const t = db.transaction('kv', 'readwrite').objectStore('kv').put(v, k); t.onsuccess = () => res(); t.onerror = () => rej(t.error); });
}
async function idbDel(k) {
  const db = await idbOpen();
  return new Promise((res, rej) => { const t = db.transaction('kv', 'readwrite').objectStore('kv').delete(k); t.onsuccess = () => res(); t.onerror = () => rej(t.error); });
}

// Reflect the current workspace state into the File-menu rows: a connect/reconnect/
// save-to-workspace action row, a "Switch document…" row, and a disconnect row (each
// keyboard-operable, no nested interactives). The detached state (folder connected but
// the current doc isn't in it — Finding 8) is honest about it and offers "Save to
// workspace" instead of a misleading "Save writes here". Called on every menu open and
// after any state change.
// Mode-aware File-menu copy. The same verbs mean different things by mode, so the
// labels say which: in a connected folder, New ADDS a document (non-destructive) and
// Save is continuous auto-save (so the row reads as a "✓ Saved" status, not an action
// the user must perform). ⌘S still force-flushes. Single-file mode keeps the originals.
function applyFileModeLabels(folderBacked) {
  const newLabel = document.getElementById('new-label');
  const newDesc = document.getElementById('new-desc');
  const saveLabel = document.getElementById('save-label');
  const saveDesc = document.getElementById('save-desc');
  const saveIcon = document.getElementById('save-icon');
  const saveRow = document.getElementById('btn-save');
  if (folderBacked) {
    if (newLabel) newLabel.textContent = 'New document';
    if (newDesc) newDesc.textContent = 'Add a new document to the folder';
    if (saveLabel) saveLabel.textContent = 'Saved';
    if (saveDesc) saveDesc.textContent = 'Auto-saving to the folder';
    if (saveIcon) setIcon(saveIcon, { fa: 'fa-solid fa-circle-check', fb: '✓' });
    if (saveRow) saveRow.classList.add('is-status');   // dim, reads as status not action (⌘S still flushes)
  } else {
    if (newLabel) newLabel.textContent = 'New';
    if (newDesc) newDesc.textContent = 'Start a fresh document';
    if (saveLabel) saveLabel.textContent = 'Save';
    if (saveDesc) saveDesc.textContent = 'Save to this file';
    if (saveIcon) setIcon(saveIcon, { fa: 'fa-solid fa-floppy-disk', fb: '↓' });
    if (saveRow) saveRow.classList.remove('is-status');
  }
}

function renderWorkspaceAffordance() {
  const connect = document.getElementById('btn-workspace');
  const disconnect = document.getElementById('btn-workspace-disconnect');
  const switchBtn = document.getElementById('btn-workspace-switch');
  const invite = document.getElementById('workspace-invite');
  const workspaceIcon = document.getElementById('workspace-icon');
  if (!connect || !disconnect || !switchBtn) return;
  updateDirtyDot();   // where the document is saved may have changed
  // The single chokepoint for the doc-tab strip: whenever workspace state is reflected,
  // ensure the current doc is a tab and (re)render the strip. Covers every path that
  // establishes a connected doc — connect, switch, save-to-workspace — so none can forget
  // to surface the strip. (Gated on workspaceDir, like the strip itself; a real filename,
  // backed or not, so a detached current doc still seeds a tab. tabAdd dedupes. The async
  // reconnect/startup paths additionally call restoreOpenTabs to rehydrate the saved list.)
  if (workspaceDir && fileName && fileName !== 'unsaved') {
    const before = openTabs.length;
    openTabs = tabAdd(openTabs, fileName);
    if (openTabs.length !== before) persistOpenTabs();
  }
  renderDocTabs();
  const state = workspaceAffordance({ hasWorkspace, connected: !!workspaceDir, pending: !!pendingDir, backed: !!fileBinding.folderHandle });
  const name = workspaceDir?.name || 'folder';
  const label = document.getElementById('workspace-label');
  const desc = document.getElementById('workspace-desc');
  applyFileModeLabels(state === 'connected');   // mode-aware New + Save copy
  // The “Switch document…” door is available whenever a folder is connected (either state).
  switchBtn.style.display = (state === 'connected' || state === 'connected-detached') ? '' : 'none';
  if (invite) invite.style.display = 'none';

  if (state === 'connected') {
    connect.style.display = 'none';
    disconnect.style.display = '';
    document.getElementById('workspace-dc-desc').textContent = 'Stop auto-saving. Your documents stay on disk';
    disconnect.setAttribute('aria-label', 'Disconnect folder ' + name);
    return;
  }
  if (state === 'connected-detached') {
    connect.style.display = '';
    disconnect.style.display = '';
    label.textContent = 'Add to folder';
    desc.textContent = 'This document isn’t in the folder yet. Add it to auto-save here';
    connect.setAttribute('aria-label', 'Add this document to the folder ' + name);
    connect.dataset.wsAction = 'save-to-workspace';
    if (workspaceIcon) setIcon(workspaceIcon, { fa: 'fa-solid fa-folder-plus', fb: '▣' });
    document.getElementById('workspace-dc-desc').textContent = 'Stop auto-saving. Your documents stay on disk';
    disconnect.setAttribute('aria-label', 'Disconnect folder ' + name);
    return;
  }
  disconnect.style.display = 'none';
  if (state === 'invite') {
    connect.style.display = 'none';
    if (invite) invite.style.display = '';
    return;
  }
  connect.style.display = '';
  if (state === 'reconnect') {
    label.textContent = 'Reconnect folder';
    desc.textContent = 'Grant access to “' + (pendingDir?.name || 'your folder') + '” again';
    connect.setAttribute('aria-label', 'Reconnect folder ' + (pendingDir?.name || ''));
    connect.dataset.wsAction = 'reconnect';
    if (workspaceIcon) setIcon(workspaceIcon, { fa: 'fa-solid fa-folder-plus', fb: '▣' });
  } else {
    label.textContent = 'Connect a folder…';
    desc.textContent = 'Auto-save every document, switch between them, reopen later';
    connect.setAttribute('aria-label', 'Connect a folder');
    connect.dataset.wsAction = 'connect';
    if (workspaceIcon) setIcon(workspaceIcon, { fa: 'fa-solid fa-folder-plus', fb: '▣' });
  }
}

// Persist the open-tab list so it survives a reload (alongside WORKSPACE_KEY). Best-effort.
async function persistOpenTabs() { try { await idbSet(OPEN_TABS_KEY, openTabs.slice()); } catch (_) {} }

// Restore openTabs from IndexedDB after a workspace (re)connects: drop any file that no
// longer exists in the folder (P4 — never a 404 tab), and ensure the current doc is in.
// Async (reads IDB + lists the folder), so it can't live in the sync renderWorkspaceAffordance;
// every path that (re)establishes the workspace calls this, then renders. Idempotent.
async function restoreOpenTabs(dir) {
  try {
    const saved = await idbGet(OPEN_TABS_KEY);
    const present = new Set(await listWorkspaceNames(dir));
    const base = Array.isArray(saved) ? saved.filter(n => present.has(n)) : [];
    openTabs = (fileName && fileName !== 'unsaved') ? tabAdd(base, fileName) : base;
    persistOpenTabs();
  } catch (_) { /* keep whatever we have */ }
  renderDocTabs();
}

// Render the document-tabs strip. Shown ONLY with a connected workspace (gated on
// workspaceDir, like the switcher); hidden otherwise. Editor-style: tabs are the files
// you've opened (openTabs), not the whole folder — a trailing `+` reaches the rest via
// the existing switcher. The active tab is the live `fileName`. ARIA tablist; each tab,
// its close `×`, and the `+` are keyboard-operable (added alongside pointer handlers,
// never converting to click — the caret invariant; these live outside any contenteditable).
function renderDocTabs() {
  const strip = document.getElementById('doc-tabs');
  if (!strip) return;
  if (!workspaceDir || !openTabs.length) { strip.style.display = 'none'; strip.innerHTML = ''; return; }
  strip.style.display = 'flex';   // explicit — the CSS default is display:none, so '' would re-hide it
  strip.innerHTML = '';
  openTabs.forEach(name => {
    const isCur = name === fileName;
    const tab = document.createElement('div');
    tab.className = 'doc-tab' + (isCur ? ' active' : '');
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-selected', isCur ? 'true' : 'false');
    tab.tabIndex = isCur ? 0 : -1;                       // roving tabindex (tablist pattern)
    tab.dataset.name = name;                             // #1514: so focus can find a tab by name
    tab.setAttribute('aria-label', 'Document ' + displayName(name) + (isCur ? ' (current)' : ''));
    // dot is always present; CSS shows it only on the active tab when #toolbar-row.dirty
    const dot = document.createElement('span'); dot.className = 'doc-tab-dot';
    dot.setAttribute('aria-hidden', 'true'); dot.title = 'Unsaved changes';
    tab.appendChild(dot);
    const nm = document.createElement('span'); nm.className = 'doc-tab-name'; nm.textContent = displayName(name);
    tab.appendChild(nm);
    const close = document.createElement('button');
    close.className = 'doc-tab-close close-btn'; close.type = 'button';
    setIcon(close, { fa: 'fa-solid fa-xmark', fb: '✕' });
    close.setAttribute('aria-label', 'Close ' + displayName(name));
    // NOT a Tab stop (#1514): a native <button> defaults to tabIndex 0, which would add a stop per
    // document that the roving pattern forbids. The
    // corkboard's card bullet is the precedent (`tabindex="-1"`, reached from the card, not by
    // Tab). The keyboard door for closing is Delete/Backspace on the tab itself, which announces
    // and puts focus somewhere real.
    close.setAttribute('tabindex', '-1');
    close.title = 'Close (or press Delete on the tab)';
    tab.appendChild(close);
    // activation (mousedown, so toolbar focus doesn't fight a contenteditable; keyboard alongside)
    tab.addEventListener('mousedown', e => { if (e.target === close) return; e.preventDefault(); openDocTab(name); });
    tab.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDocTab(name); }
      else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'Home' || e.key === 'End') {
        // The shared roving core (#1514), like the graph, the timeline, the calendar grid, the table
        // grid, the selection bar and the search legend. Ends CLAMP, as §3 says the tablist does. The WRAPPING sibling is
        // Ctrl/Cmd+Shift+] / [, which §3 calls a cycle and `tabCycle` still implements.
        e.preventDefault();
        const tabs = [...strip.querySelectorAll('.doc-tab')];
        const i = tabs.indexOf(tab);
        const to = roveIndex(e.key, i, tabs.length);
        if (to != null) roveTo(tab, tabs[to]);
      } else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); closeDocTab(name, { refocus: true }); }
    });
    close.addEventListener('mousedown', e => { e.preventDefault(); e.stopPropagation(); });
    close.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); closeDocTab(name); });
    strip.appendChild(tab);
  });
  // trailing "+" — open another document via the existing switcher (lists the folder + New)
  const add = document.createElement('button');
  add.className = 'doc-tab-add'; add.type = 'button'; add.textContent = '+';
  add.setAttribute('aria-label', 'Open another document'); add.title = 'Open another document';
  add.addEventListener('mousedown', e => { e.preventDefault(); openWorkspaceSwitcher(); });
  add.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openWorkspaceSwitcher(); } });
  strip.appendChild(add);
}

// Open a document into a tab. switchWorkspaceDoc does the swap AND registers the tab +
// re-renders the strip on success; a cancelled dirty-guard leaves tabs untouched.
async function openDocTab(name) {
  if (name === fileName) return;
  await switchWorkspaceDoc(name);
}

// Close a tab from the strip. If it's the active doc, switch to the neighbor first
// (dirty-guarded by switchWorkspaceDoc); a declined guard aborts the close (P4 — no
// silent drop). Closing a background tab just removes it. Closing the last tab empties
// the strip (the doc stays on disk; nothing is deleted).
async function closeDocTab(name, opts = {}) {
  const before = openTabs.slice();
  const { tabs, nextActive } = tabClose(openTabs, name, fileName);
  if (nextActive) {
    const ok = await switchWorkspaceDoc(nextActive);
    if (!ok) return;                     // user kept the dirty doc → don't close it
  }
  openTabs = tabs;
  persistOpenTabs();
  renderDocTabs();
  // #1514 (P4): the strip just loses a chip, which a keyboard user never sees. Say it on BOTH
  // doors -- the ✕ and Delete -- because a live region costs a pointer user nothing.
  announce(tabCloseSay(displayName(name), tabs.length));
  // Focus only follows the KEYBOARD door. The ✕ handler preventDefaults its mousedown precisely so
  // the caret stays in the point you were writing in; pulling focus into the strip on a click would
  // steal it (the caret invariant).
  if (opts.refocus) focusDocTab(tabFocusAfterClose(before, name));
}

// Put focus somewhere real after a keyboard close (#1514): left on <body>, the next arrow key has
// no group to move in and the row cursor silently takes over.
// `name` null (the strip is now empty) hands the caret back to the document rather than leaving it
// on a strip that no longer exists.
function focusDocTab(name) {
  const strip = document.getElementById('doc-tabs');
  const tabs = strip ? [...strip.querySelectorAll('.doc-tab')] : [];
  const el = name ? tabs.find(t => t.dataset.name === name) : null;
  if (el) {
    tabs.forEach(t => t.setAttribute('tabindex', t === el ? '0' : '-1'));
    el.focus();
    return;
  }
  const add = strip?.querySelector('.doc-tab-add');
  if (add && strip.style.display !== 'none') { add.focus(); return; }
  if (restoreChromeReturn()) return;
  const row = flatRows.find(r => !r.searchCtx);
  if (row) focusNode(row.node.id);
}

// Cycle to the next/prev open tab (Ctrl/Cmd+Shift+] / [). No-op with <2 tabs.
async function cycleDocTab(dir) {
  const target = tabCycle(openTabs, fileName, dir);
  if (target) await openDocTab(target);
}

// Jump straight to the Nth open tab, 1-based (Alt/Option+1..9). No-op if there is no such
// tab or it's already active (openDocTab guards the latter). Dirty-guarded via switchWorkspaceDoc.
async function gotoDocTab(n) {
  const name = openTabs[n - 1];
  if (name) await openDocTab(name);
}

// Connect (user gesture): pick a folder, write the doc into it once via the existing OPML
// writer, make that file THE backing handle, and remember the folder in IndexedDB.
function folderConnectionGuard() {
  const doc = root, target = fileBinding.handle, folder = workspaceDir, pending = pendingDir;
  return () => root === doc && fileBinding.handle === target && workspaceDir === folder && pendingDir === pending;
}

async function connectWorkspace() {
  const current = folderConnectionGuard();
  try {
    const pickedDir = await runPicker(() => window.showDirectoryPicker({ mode: 'readwrite' }));
    if (!current()) return;
    if (!pickedDir.ok) {
      // #1112: a folder has no download equivalent, so there is nothing to fall back TO -- but a
      // refusal must still be named rather than read as a cancel.
      if (pickedDir.outcome === 'refused') flashError(pickerRefusedMessage('choosing a folder', 'Folders need Chrome or Edge, with a profile that allows file access.'));
      return;
    }
    const dir = pickedDir.value;
    // #839: never overwrite a file already in the chosen folder. getFileHandle({create:true})
    // below OPENS an existing file, and the first write truncates it — content this browser
    // has never seen, so no restore point could bring it back. Decide first (pure core):
    // free name → create (the normal "bring my doc into the folder" flow); taken + blank
    // doc → OPEN the existing document instead (connecting a fresh profile to a notebook
    // means opening it — the first-run Examples doc counts as blank, it is not the user's);
    // taken + real content → save under a collision-safe name and say so (P4). The
    // list-then-create gap is a milliseconds-wide race we accept, like the delete path's.
    let existing = [];
    try { existing = await listWorkspaceNames(dir); } catch (_) {}
    if (!current()) return;
    const base = workspaceFileName(root, fileName);
    const decision = connectWriteDecision({ existing, name: base, blank: docIsBlank(root) || _showingExamples });
    if (decision.action === 'adopt') { await connectAdoptExisting(dir, decision.name); return; }
    const name = decision.name;
    const fh = await dir.getFileHandle(name, { create: true });
    if (!current()) return;
    if (!await writeH(fh)) return;     // first write failed (writeH already flashed) — don't claim "connected" to an unwritten file
    if (!current()) return;
    fileBinding.folder(fh); fileName = name;   // every edit auto-writes here from now on (brief #4)
    _wsWarned = false;
    workspaceDir = dir; pendingDir = null;
    folderId = uid(); folderKey = folderKeyFor(name);
    // Anchor to what we just wrote. Until then our own write reads as someone else's, so checks and autosaves wait in the lane.
    const anchored = anchorWorkspaceFile().then(() => 'edited').finally(() => { _wsWriting = null; });
    _wsWriting = { file: fh, doc: root, promise: anchored };
    await anchored;
    if (fileBinding.folderHandle !== fh || workspaceDir !== dir) return;
    if (documentEdits.dirty) scheduleAutosave();   // letters the first write missed
    startWorkspaceWatch();              // sync-safety: watch the connected file
    await rememberFolderDoc(dir, name);
    if (fileBinding.folderHandle !== fh || workspaceDir !== dir) return;
    clearLastFileHandle();             // UXP-127: the doc is folder-backed now; drop the single-file reopen memory
    renderFileName();
    updateTitle();
    renderWorkspaceAffordance();       // also registers the current doc as a tab + renders the strip
    flashHint(name === base
      ? 'Folder connected. Saved “' + displayName(name) + '”'
      : 'Folder connected. Saved “' + displayName(name) + '”; “' + displayName(base) + '” already exists and was left untouched');
    await reconcileDuplicateDocIds(dir);   // #745: repair any duplicate-docId collision before indexing
    refreshWorkspaceIndex();           // CF-1: rebuild the cross-doc index for the freshly-connected folder
  } catch (e) {
    if (e && e.name === 'AbortError') return; // user cancelled the picker — silent no-op (P4)
    flashError('Could not connect folder: ' + (e && e.message ? e.message : e));
  }
}

// #839: the connect-by-opening path — the current doc is blank and the chosen folder
// already holds a file under the derived name, so connecting means OPENING that document,
// not writing over it. Adopts the existing file as the folder-backed doc. If it will not
// read/parse, the folder still connects but the doc stays detached and the file is left
// byte-for-byte intact (the audit-#1 invariant: never make a file an auto-write target
// when its content failed to load). Throws surface to connectWorkspace's catch.
async function connectAdoptExisting(dir, name) {
  const current = folderConnectionGuard(), generation = documentEdits.generation;
  let fh = null, file = null, fileRoot = null;
  try { fh = await dir.getFileHandle(name); file = await fh.getFile(); fileRoot = fromOpml(await file.text()); }
  catch (_) { fileRoot = null; }
  // The blank document may have become real work while the existing file was read.
  if (!current() || documentEdits.generation !== generation) return;
  workspaceDir = dir; pendingDir = null; folderId = uid(); _wsWarned = false;
  if (fileRoot) {
    // No restoreFocusId: this path only runs when the current doc is blank, so there is no zoom that
    // belongs to the file being opened.
    adoptDoc(fileRoot, { fileName: name, fileHandle: fh, workspaceFile: fh });   // renders, marks clean, sets the title
    _wsKnownModified = file.lastModified || 0; _wsKnownSize = file.size || 0;   // sync-safety: anchor to the version we just read
    startWorkspaceWatch();             // sync-safety: watch the connected file
    await rememberFolderDoc(dir, name);
    if (fileBinding.folderHandle !== fh || workspaceDir !== dir) return;
    clearLastFileHandle();             // UXP-127: the doc is folder-backed now
    renderWorkspaceAffordance();       // registers the current doc as a tab + renders the strip
    flashHint('Folder connected. Opened “' + displayName(name) + '”');
  } else {
    // Unreadable/corrupt: connect the folder, leave the doc detached and the file untouched.
    // Reopen-on-load handles the stored name the same way (detach + warn), so this persists.
    await rememberFolderDoc(dir, name);
    renderWorkspaceAffordance();
    flashError('Folder connected, but “' + displayName(name) + '” could not be read and was left untouched. Use Switch document to open another.');
  }
  await reconcileDuplicateDocIds(dir);   // #745: repair any duplicate-docId collision before indexing
  refreshWorkspaceIndex();           // CF-1: rebuild the cross-doc index for the freshly-connected folder
}

// Reconnect (user gesture): a stored handle was rehydrated but lacks permission; re-request
// it. Granted → verify reachability via reopenWorkspaceDoc (requestPermission re-grants even
// a deleted folder, so the grant alone is not proof); denied/dismissed → stays pending.
async function reconnectWorkspace() {
  const dir = pendingDir;
  if (!dir) return;
  try {
    const perm = await dir.requestPermission({ mode: 'readwrite' });
    if (pendingDir !== dir) return;   // Save As let the folder go while the browser asked
    // A denied prompt must answer, or "Reconnect folder" can be clicked forever with no response
    // (#1112). Mirrors reopenPendingFile, the single-file twin.
    if (perm !== 'granted') { flashHint('Permission needed to reconnect the folder'); return; }
    if (perm === 'granted') {
      workspaceDir = dir; pendingDir = null;
      const stored = await idbGet(WORKSPACE_KEY);
      const ok = stored && await reopenWorkspaceDoc(workspaceDir, stored.name);
      if (!ok) { workspaceDir = null; flashHint('That folder is no longer available. Connect another.'); }
      else      { if (ok !== 'told') flashHint('Folder reconnected: “' + (workspaceDir?.name || 'folder') + '”'); await restoreOpenTabs(workspaceDir); }
      renderWorkspaceAffordance();
      await reconcileDuplicateDocIds(workspaceDir);   // #745: repair any duplicate-docId collision
      refreshWorkspaceIndex();           // CF-1: rebuild after a successful reconnect
    }
  } catch (_) { flashError('Could not reconnect the folder'); }   // never a bare swallow (#1112)
}

// Reopen the workspace doc from disk, honoring newer-wins, and rebind for auto-write.
// Returns true if the folder/file was reachable, false if it's gone (→ forget the workspace).
// Pure: when the folder file wins, is the copy it replaces a DIFFERENT document whose autosave we
// hold? Both identities must be known and differ, and the stored payload must be that document's
// (on first run the screen holds a blank document the autosave slot has never seen).
function otherDocumentLoses(localId, fileId, payloadId) {
  return !!(localId && fileId && localId !== fileId && payloadId === localId);
}
// The file is about to replace a copy that nothing ties to it. Returns 'same' when the file already holds
// that text, 'kept' once it is a restore point, 'failed' when it could not be kept, and 'gone' when the
// document or the folder changed during the wait.
async function keepUnprovenCopy(dir, fileRoot) {
  const doc = root;
  if (sameSavedOpml(withFoldedActive(() => toOpml(root)), toOpml(fileRoot))) return 'same';
  let generation;
  do {
    generation = documentEdits.generation;
    const kept = await stashPayloadAsPrev(capturePayloadOf(root), root.docId);
    if (root !== doc || workspaceDir !== dir) return 'gone';
    if (!kept) return 'failed';
  } while (generation !== documentEdits.generation);   // typed meanwhile: keep that too
  return 'kept';
}
// Returns 'told' instead of true when it already said what happened to the document on screen.
async function reopenWorkspaceDoc(dir, name) {
  let fh, file;
  try { fh = await dir.getFileHandle(name); file = await fh.getFile(); }
  catch (_) {                                   // file/folder gone — not reachable
    workspaceDir = null; try { await idbDel(WORKSPACE_KEY); } catch (_) {}
    return false;
  }
  const lost = _wsLostAnchor; _wsLostAnchor = null;
  // Read first: nothing may wait between judging the document on screen and binding it.
  let fileRoot;
  try { fileRoot = fromOpml(await file.text()); } catch (_) { fileRoot = null; }
  if (!fileRoot) {
    // Half-written by a sync tool, corrupt or over-depth. Never make a file an auto-write target when its
    // content failed to load: the next edit would replace it with whatever is on screen (audit #1).
    fileBinding.leaveFolder();
    flashError('Could not read “' + displayName(name) + '”. Auto-save is paused so it will not be overwritten. Reopen it, or fix the file and reload.');
    return true;   // the folder IS reachable (keep the workspace); the doc is just write-guarded
  }
  // #746: like-for-like newer-wins. Compare the on-disk mtime against the file mtime we last
  // recorded (same filesystem clock), not this browser's wall-clock savedAt — a synced folder's
  // cross-device clock skew can invert that into keeping a stale local copy over a newer file.
  // Fall back to the legacy wall-clock compare only when no mtime was recorded (a pre-#746
  // autosave, or a doc that never had a folder file), so upgrading never demotes a newer edit.
  const knownFileMod = reopenKnownFileMod({ lost, name, docId: root && root.docId, slotMod: lastAutosaveFileModified() });
  const fileIsAuthoritative = bootPrefersFile({ diskModified: file.lastModified, knownFileMod, localSavedAt: lastAutosaveSavedAt() });
  let localPayload = null; try { localPayload = localStorage.getItem(AUTOSAVE_KEY); } catch (_) {}
  const localId = root?.docId || null;   // the in-memory doc's identity, captured before any adopt
  let restoreFocusId = null, localAhead = false;
  // A provably DIFFERENT document was open here and the file won: its copy is keyed under its own
  // identity and surfaces in Restore earlier version when that document is opened again.
  const keepOtherDocument = async () => {
    const stashed = await stashPayloadAsPrev(localPayload, localId);
    flashHint(stashed
      ? 'Loaded “' + displayName(name) + '” from the folder. The document open before was kept; open it and use File menu, Restore earlier version.'
      : 'Loaded “' + displayName(name) + '” from the folder. The document open before could not be kept as a restore point; storage may be full.');
  };
  if (localPayload) {
    try {
      const lp = JSON.parse(localPayload);
      // Only restore zoom when the autosave is for THIS document — a different doc's zoom
      // would inject into the wrong tree. The docId check happens below, once we have the file's
      // docId, so stash both and gate at the adoptDoc call sites.
      restoreFocusId = { focusedId: lp.focusedId ?? null, docId: lp.root?.docId ?? null };
    } catch (_) {}
  }

  let told = false;
  const focus = restoreFocusId && fileRoot.docId && restoreFocusId.docId === fileRoot.docId ? restoreFocusId.focusedId : null;
  if (localId && localId === fileRoot.docId && folderKey !== folderKeyFor(name)) {
    // One identity, but this copy did not come from this file: another file may hold it (S12).
    const kept = await keepUnprovenCopy(dir, fileRoot);
    if (kept === 'gone') return true;
    if (kept === 'failed') {
      flashError('“' + displayName(name) + '” was not opened, because the document on screen could not be kept. Save it under another name, then use Switch document.');
      return 'told';
    }
    adoptDoc(fileRoot, { fileName: name, fileHandle: fh, workspaceFile: fh, restoreFocusId: focus });
    if (kept === 'kept') {
      _lastSnapshotAt = Date.now();   // the next autosave must not roll over this restore point
      flashHint('Loaded “' + displayName(name) + '” from the folder. The copy open before was kept: File menu, Restore earlier version.');
      told = true;
    }
  } else if (fileIsAuthoritative) {                      // the file is the newer/authoritative copy
    // Genuine divergence: the file changed under us AND our in-memory copy is the SAME document
    // (a real edit since our last write). The file wins, but stash the local edits first so the
    // loss is never silent or unrecoverable — File menu, Restore earlier version (#746/#729).
    // #845: the losing copy ALWAYS gets a flash — a failed stash (localStorage full, the likeliest
    // case on a large doc) is exactly when silence would hide an unrecoverable loss, so the
    // failure variant says so honestly instead of gating the whole hint on success.
    // #1786: stash the copy in memory, not the slot: past the localStorage ceiling the slot stopped
    // updating, and on a reconnect the edits made while the folder was unreachable live only here.
    const livePayload = capturePayloadOf(root);
    const sameDocDiverged = bootCopyDiverged({ knownFileMod, localId, fileId: fileRoot.docId,
      localOpml: root ? withFoldedActive(() => toOpml(root)) : '', fileOpml: toOpml(fileRoot) });
    adoptDoc(fileRoot, { fileName: name, fileHandle: fh, workspaceFile: fh, restoreFocusId: focus });
    if (sameDocDiverged) {
      const stashed = await stashPayloadAsPrev(livePayload || localPayload, localId);
      flashHint(stashed
        ? '“' + displayName(name) + '” was updated elsewhere, so the disk version was loaded. Your local copy: File menu, Restore earlier version.'
        : '“' + displayName(name) + '” was updated elsewhere, so the disk version was loaded. Your local copy could not be kept as a restore point; storage may be full.');
    } else if (otherDocumentLoses(localId, fileRoot.docId, restoreFocusId && restoreFocusId.docId)) {
      await keepOtherDocument();   // a restore point and a word, like its sibling below
    }
  } else {                                               // local autosave is newer than the file
    // A newer local timestamp does not prove `root` is this file's document: at boot it is the last
    // active one, which may differ from WORKSPACE_KEY's. Keep it only on a docId match (the branch above
    // already took copies from elsewhere); otherwise the file wins and is never overwritten (audit #2).
    if (root && root.docId && fileRoot.docId && root.docId === fileRoot.docId) {
      fileBinding.folder(fh); fileName = name; // same document, a real newer local edit → keep it
      localAhead = !sameSavedOpml(toOpml(root), toOpml(fileRoot));   // the file lacks it (closed inside the debounce), unless only view state moved
      if (!localAhead) markClean();   // an offline edit taken back leaves nothing to write
      renderFileName(); updateTitle();
    } else {
      // Different document, OR a file with no docId (a legacy/other-tool file that no
      // docId-aware build ever saved): the FILE wins. The risks are asymmetric — wrongly
      // keeping the local copy lets the next auto-write clobber the on-disk file (the
      // audit-#2 loss; the filesystem is the user's storage), while wrongly preferring
      // the file loses only session edits. So the file stays authoritative, but the loss is
      // never SILENT or unrecoverable (#729): the losing local payload is stashed as a
      // restore point first, and the identity-unknown case says so out loud. adoptDoc mints
      // a docId (ensureDocId) and the next auto-write persists it into the file, so a
      // legacy file takes this branch at most once.
      const unknownIdentity = !fileRoot.docId;   // localPayload/localId are hoisted above (pre-adopt)
      adoptDoc(fileRoot, { fileName: name, fileHandle: fh, workspaceFile: fh, restoreFocusId: focus });
      // Key the restore point where the user will look for it: identity-unknown means the
      // discarded edits are almost certainly THIS document's, so they go under the doc now
      // on screen (root.docId, freshly minted by the adopt; the payload is re-keyed to carry
      // that identity too, or the restore path's mis-key guard would reject it) and "Restore
      // earlier version" offers them directly. A provably DIFFERENT document's edits belong
      // to that other document — keyed under its own id, they surface when it is opened again.
      const stashed = unknownIdentity && await stashPayloadAsPrev(rekeyPayloadDocId(localPayload, root.docId), root.docId);
      // #845: a losing copy always gets a flash, honest when it could not be kept.
      if (unknownIdentity) {
        flashHint(stashed
          ? 'This file carries no identity mark, so the file\'s version was kept. Your newer local copy: File menu, Restore earlier version.'
          : 'This file carries no identity mark, so the file\'s version was kept. Your newer local copy could not be kept as a restore point; storage may be full.');
      } else if (localId) await keepOtherDocument();
    }
  }
  _wsKnownModified = file.lastModified || 0;             // sync-safety: anchor to the on-disk version
  _wsKnownSize = file.size || 0;                         // #840: size fingerprint rides the same anchor
  if (localAhead) markDirty();                           // after the anchor: the debounce writes the kept copy, checked against it
  startWorkspaceWatch();                                 // sync-safety: watch the reopened file
  _wsWarned = false;
  return told ? 'told' : true;
}

// ── workspace link index (CF-1: scan the folder into the cross-doc index) ─────
// Scan every .opml file in the connected folder into one in-memory cross-document
// link/backlink index (the pure buildWorkspaceIndex). A file without a stable _docid
// is skipped — it has no cross-file address until the app opens and stamps it (#100);
// we never write _docid back during a scan (no editing files the user didn't open).
// An unreadable / unparseable file is skipped, never thrown. The index trails the
// current doc by <= one ~0.8s autosave debounce tick: the scan reads each doc's
// on-disk copy and the current doc auto-writes continuously (#104), so its scanned
// slice is ~live; sub-tick precision (overlaying the live tree) is a CF-2 concern,
// not built here. Full re-scan each time — folders are small; incremental is later.
// #845: the scan's no-docId skip must not be a SILENT hole in the index — a file whose
// <_docid> was stripped by an external tool drops out of links, folder search and the [[
// picker while still opening fine from the switcher, which reads as inexplicable breakage.
// This pure note surfaces the count where the breakage shows (the broken-links report).
// Opening a file stamps an identity (adoptDoc → ensureDocId), so the remedy is real.
// Returns '' when there is nothing to say. (Node-tested.)
function unmarkedFilesNote(count) {
  const n = Number(count) || 0;
  if (n <= 0) return '';
  return n === 1
    ? '1 file in the folder carries no identity mark yet, so links and search skip it; open it to stamp it.'
    : n + ' files in the folder carry no identity mark yet, so links and search skip them; open one to stamp it.';
}
// §5.2 (cross-document-direction.md): which files a rescan must actually re-read + re-parse.
// A file is REUSED from the cache when its (lastModified, size) fingerprint is unchanged — the
// #840 active-file model generalized to the whole folder; everything else (new files, changed
// files, files with no cache entry) is re-parsed. The DOM parse (fromOpml) is the scan's real
// cost, so skipping it for the typically 0–2 files that changed between events turns a
// full-folder re-parse into a fingerprint check plus a couple of parses. Pure: `present` is
// [{name, lastModified, size}], `cache` a Map(name -> {lastModified, size, …}); returns the
// names to re-parse. The caller prunes the cache to `present` (a deleted file just drops out).
function scanReparseList(present, cache) {
  const out = [];
  for (const f of present || []) {
    const c = cache && cache.get(f.name);
    if (!c || c.lastModified !== f.lastModified || c.size !== f.size) out.push(f.name);
  }
  return out;
}

// §5.2 incremental rescan. Still visits every file (so additions/deletions are always caught —
// the full pass stays the correctness anchor), but re-parses only fingerprint-changed files and
// reuses the parsed roots of the rest from _wsScanCache. Each cache entry remembers its state
// ('doc' with a root+docId / 'unmarked' with no docId / 'bad' unreadable) so an unmarked or
// corrupt file is not re-read every scan either — only when its fingerprint changes. The cache
// is per-folder: a different dir handle clears it (a same-named file in another folder is a
// different file). getFile() is a metadata read (lastModified/size); only .text() reads content.
let _wsScanCache = new Map();   // name -> {lastModified, size, state, docId?, root?}
let _wsScanDir = null;
async function scanWorkspace(dir) {
  if (dir !== _wsScanDir) { _wsScanCache = new Map(); _wsScanDir = dir; }
  const present = [], fileByName = new Map();
  for (const name of await listWorkspaceNames(dir)) {
    try {
      const f = await (await dir.getFileHandle(name)).getFile();
      present.push({ name, lastModified: f.lastModified || 0, size: f.size || 0 });
      fileByName.set(name, f);
    } catch (_) { /* skip a file that vanished mid-scan */ }
  }
  const reparse = new Set(scanReparseList(present, _wsScanCache));
  const next = new Map();       // the fresh cache — exactly the present set, so deletions drop out
  for (const { name, lastModified, size } of present) {
    if (!reparse.has(name)) { next.set(name, _wsScanCache.get(name)); continue; }   // unchanged → reuse
    try {
      const r = fromOpml(await fileByName.get(name).text());
      next.set(name, r.docId ? { lastModified, size, state: 'doc', docId: r.docId, root: r }
                             : { lastModified, size, state: 'unmarked' });   // #845: parsed, no stable address
    } catch (_) { next.set(name, { lastModified, size, state: 'bad' }); }    // unreadable/unparseable — remember so we don't retry every scan
  }
  _wsScanCache = next;
  const docs = [];
  let unmarked = 0;
  for (const { name } of present) {
    const c = next.get(name);
    if (!c) continue;
    if (c.state === 'doc') docs.push({ docId: c.docId, name, root: c.root });
    else if (c.state === 'unmarked') unmarked++;   // 'bad' → skipped, matching the pre-§5.2 catch
  }
  const idx = buildWorkspaceIndex(docs);
  idx.unmarked = unmarked;
  return idx;
}

// Rebuild the index from the connected folder. Call (do NOT await — background) after any
// workspace/FS change: connect, reopen-on-load, reconnect, switch, new, delete, save-to.
// No workspace -> null; a transient scan failure leaves the prior index in place.
async function refreshWorkspaceIndex() {
  if (!workspaceDir) { workspaceIndex = null; return; }
  try { workspaceIndex = await scanWorkspace(workspaceDir); workspaceIndex.gen = ++_wsIndexGen; }
  catch (_) { /* transient FS error -> keep prior index */ }
}

// §5.4: refresh-on-save — after a successful folder write of the CURRENT doc, fold its live
// tree back into the index instead of waiting for the next workspace event, so index-driven
// surfaces (cross-doc mirrors of this doc rendered elsewhere next session, the [[ picker's
// candidates, backlink titles) stop lagging by a whole event cycle. Rebuilds from the RETAINED
// roots (no FS reads — measured 9–62 ms at notebook scale), throttled to one rebuild per 10 s
// with a trailing run so a typing burst costs one rebuild, not one per autosave flush.
let _wsOwnIdxAt = 0, _wsOwnIdxTimer = 0;
function refreshOwnDocInIndex() {
  if (!workspaceIndex?.roots || !root?.docId) return;
  const run = () => {
    _wsOwnIdxAt = Date.now(); _wsOwnIdxTimer = 0;
    if (!workspaceIndex?.roots || !root?.docId) return;
    const docs = [];
    let sawOwn = false;
    for (const [docId, r] of workspaceIndex.roots) {
      const own = docId === root.docId;
      if (own) sawOwn = true;
      docs.push({ docId, name: own ? fileName : (workspaceIndex.nameByDocId.get(docId) || ''), root: own ? root : r });
    }
    if (!sawOwn) docs.push({ docId: root.docId, name: fileName, root });
    const unmarked = workspaceIndex.unmarked;
    workspaceIndex = buildWorkspaceIndex(docs);
    workspaceIndex.unmarked = unmarked;
    workspaceIndex.gen = ++_wsIndexGen;
  };
  const since = Date.now() - _wsOwnIdxAt;
  if (since >= 10000) run();
  else if (!_wsOwnIdxTimer) _wsOwnIdxTimer = setTimeout(run, 10000 - since);
}

// ── document switcher (brief #5b: the multi-doc workspace) ────────────────────────
// The connected folder is a notebook of .opml docs; these read/switch/create/delete
// within it. switchWorkspaceDoc is a plain read (NOT reopenWorkspaceDoc — its newer-wins
// compares against THIS doc's localStorage, which is wrong for a different file). Each
// switch/create persists the new {dir,name} so reopen-on-load restores the doc you last
// had open. Chromium-gated; the pure shaping (uniqueWorkspaceName/workspaceDocList) is
// Node-tested, the FSA calls are browser-side (§8 manual-verified).

// List the connected folder's .opml documents (shaped + sorted by the pure core).
async function listWorkspaceNames(dir) {
  const out = [];
  for await (const [name, h] of dir.entries()) if (h.kind === 'file') out.push(name);
  return workspaceDocList(out);
}

const DISCARD_CONFIRM = {
  title: 'Discard unsaved changes?',
  message: 'Your current document has unsaved changes. Switching documents will discard them permanently.',
  confirmLabel: 'Discard', cancelLabel: 'Keep editing',
};

// Switch to a different doc already in the folder. Dirty-guarded like Open.
async function switchWorkspaceDoc(name) {
  if (name === fileName) return true;
  const outgoing = root, dir = workspaceDir;
  try {
    // Read the destination first so edits made during that read are included in the
    // outgoing flush. Once that flush succeeds, no I/O separates it from the swap.
    const fh = await dir.getFileHandle(name);
    const file = await fh.getFile();
    const incoming = fromOpml(await file.text());
    if (outgoing !== root || dir !== workspaceDir) return false;
    if (fileBinding.folderHandle && documentEdits.dirty) {
      try {
        if (!await writeCurrentWorkspaceFile({ explicit: true })) return false;
      } catch (_) {
        if (!await openConfirmDialog({ title: 'Could not save this document', message: 'Saving “' + fileName + '” to the folder failed, so switching would lose your recent edits. Switch anyway (and lose them), or stay to try again?', confirmLabel: 'Switch and lose edits', cancelLabel: 'Stay' })) return false;
      }
    } else if (!fileBinding.folderHandle && documentEdits.dirty && !await openConfirmDialog(DISCARD_CONFIRM)) return false;
    if (outgoing !== root || dir !== workspaceDir) return false;
    captureDocView(fileName);
    const saved = docViewState.get(name);
    adoptDoc(incoming, { fileName: name, fileHandle: fh, workspaceFile: fh, restoreFocusId: saved?.focusedId ?? null });
    // Restore the INCOMING doc's scroll after the render + height reconcile settle (the
    // outline scrolls the window; reconcile runs on a rAF, so wait one frame past it). Best-effort:
    // clamped to the document height so a shorter doc can't leave a blank scroll.
    if (saved && saved.scrollY) requestAnimationFrame(() => requestAnimationFrame(() => {
      window.scrollTo(0, Math.min(saved.scrollY, Math.max(0, document.body.scrollHeight - window.innerHeight)));
    }));
    _wsKnownModified = file.lastModified || 0;                  // sync-safety: anchor to the version we just read
    _wsKnownSize = file.size || 0;                              // #840: size fingerprint rides the same anchor
    startWorkspaceWatch();                                      // sync-safety: watch the newly-open file
    await rememberFolderDoc(workspaceDir, name);   // this is now the doc reopen-on-load restores
    _wsWarned = false; renderWorkspaceAffordance(); refreshWorkspaceIndex(); return true;  // affordance registers the tab + renders the strip
  } catch (e) {
    flashError('Could not open “' + displayName(name) + '”: ' + (e.message || e));
    // #843 self-heal: a tab whose file cannot be opened (deleted or renamed outside the
    // app) removes itself, so the strip never keeps offering a dead document.
    if (openTabs.includes(name)) { openTabs = openTabs.filter(n => n !== name); persistOpenTabs(); renderDocTabs(); }
    return false;
  }
}

// New document inside the folder (collision-safe). Reroutes File → New when a folder is
// connected, so a fresh outline lands in the notebook and auto-writes from the first edit.
async function newWorkspaceDoc() {
  const outgoing = root, dir = workspaceDir;
  // Same data-safety rule as switchWorkspaceDoc: the current doc is folder-backed and
  // auto-saves, so flush its pending edits before we replace root with the new doc — never
  // silently discard them.
  if (fileBinding.folderHandle && documentEdits.dirty) {
    try { if (!await writeCurrentWorkspaceFile({ explicit: true })) return; }
    catch (_) { if (!await openConfirmDialog({ title: 'Could not save this document', message: 'Saving the current document failed, so creating a new one would lose your recent edits. Continue anyway, or stay?', confirmLabel: 'Continue and lose edits', cancelLabel: 'Stay' })) return; }
  } else if (!fileBinding.folderHandle && documentEdits.dirty && !await openConfirmDialog(DISCARD_CONFIRM)) return;
  // Prompt for a name, as the single-file path does. A blank name keeps the "outline" default,
  // so pressing Enter stays a one-tap create.
  if (outgoing !== root || dir !== workspaceDir) return;
  const generation = documentEdits.generation;
  openInsertDialog({
    icon: { fa: 'fa-solid fa-plus', fb: '＋' },   // fa-plus is in the subset; fa-file-circle-plus is not
    title: 'New document',
    submitLabel: 'Create',
    fields: [{ key: 'name', label: 'Document name', placeholder: 'ideas', value: '' }],
    onSubmit: v => createWorkspaceDocNamed(v.name, outgoing, generation, dir),
  });
}

// The actual folder-doc creation, given a chosen (possibly blank) name. Split out of
// newWorkspaceDoc so the name prompt (6b) and any future caller share one collision-safe path.
async function createWorkspaceDocNamed(rawName, outgoing = root, generation = documentEdits.generation, dir = workspaceDir) {
  try {
    if (root !== outgoing || dir !== workspaceDir) return;
    const base = toFileName((rawName || '').trim() || 'outline');
    const name = uniqueWorkspaceName(await listWorkspaceNames(dir), base);
    const fh = await dir.getFileHandle(name, { create: true });
    if (root !== outgoing || dir !== workspaceDir) return;
    if (generation !== documentEdits.generation && (!fileBinding.folderHandle || !await writeCurrentWorkspaceFile({ explicit: true }))) return;
    adoptDoc(mkRoot(), { fileName: name, fileHandle: fh, workspaceFile: fh });
    if (!await writeH(fh, { creating: true })) return;                // materialize and anchor the new file
    startWorkspaceWatch();                              // sync-safety: watch the new file
    await rememberFolderDoc(workspaceDir, name);
    renderWorkspaceAffordance();
    refreshWorkspaceIndex();           // CF-1: a new doc joined the notebook
    flashHint('New document “' + displayName(name) + '” in the folder');
  } catch (e) { degradeWorkspace('Could not create the document. The folder may be unavailable. Reconnect, or use Save as to keep your work.'); }
}

// CF-5: create a new note (.opml) in the folder titled `title`, WITHOUT switching to it —
// the cross-doc half of link-and-create (the same-doc "+ New point" makes a stub in this
// doc; this makes a whole new note). Returns { docId, nodeId, name } for the inserted link,
// or null on failure. The new doc is NOT the active edit, so no withFoldedActive is needed.
// Freshness: a link is plain editable text in edit mode, so the inserted [[docId#nodeId|]]
// needs no caption until the point exits edit — by which time the un-awaited
// refreshWorkspaceIndex() has finished and CF-2 resolves the live title (no broken flash).
async function createWorkspaceNote(title) {
  try {
    const doc = mkRoot(); ensureDocId(doc);
    const pt = mkNode(title);
    pt.type = deriveTypeFromText(title) || 'ul';   // markdown-aware, like the stub-point path
    pt.checked = todoDoneFromText(title);
    doc.children.push(pt);
    const name = uniqueWorkspaceName(await listWorkspaceNames(workspaceDir), workspaceFileName(doc, null));
    await safeWriteOpml(workspaceDir, name, toOpml(doc));   // sync-safety: atomic create (no torn new file on crash)
    refreshWorkspaceIndex();                        // background — ready by the time the point exits edit
    return { docId: doc.docId, nodeId: pt.id, name };
  } catch (e) { flashError('Could not create document: ' + (e.message || e)); return null; }
}

// File the CURRENT (detached) document into the folder under a collision-safe name and
// folder-back it (Finding 8's "Save to workspace" action). Like newWorkspaceDoc but keeps
// the live root rather than starting blank.
async function saveToWorkspaceDoc() {
  const doc = root, dir = workspaceDir;
  if (!dir || fileBinding.folderHandle) return;
  let target = fileBinding.handle;
  const current = () => root === doc && workspaceDir === dir && fileBinding.handle === target;
  try {
    const base = workspaceFileName(root, fileName);
    const name = uniqueWorkspaceName(await listWorkspaceNames(dir), base);
    if (!current()) return;
    const fh = await dir.getFileHandle(name, { create: true });
    if (!current()) return;
    target = fh;
    fileBinding.folder(fh); fileName = name; folderKey = folderKeyFor(name); _wsWarned = false;
    if (!await writeH(fh, { creating: true })) return;     // only an empty, newly allocated file can be initialized
    startWorkspaceWatch();             // sync-safety: watch the newly folder-backed file
    await rememberFolderDoc(dir, name);
    if (!current()) return;
    renderFileName(); updateTitle();
    renderWorkspaceAffordance();
    refreshWorkspaceIndex();           // CF-1: a previously-detached doc joined the notebook
    flashHint('Added to the folder as “' + displayName(name) + '”');
  } catch (e) { if (current()) degradeWorkspace('Could not save to the folder. It may be unavailable. Reconnect, or use Save as to keep your work.'); }
}

// Delete a doc from the folder (confirmed). If it was the current doc, fall through to the
// first remaining doc, or a fresh new doc when the folder is now empty.
async function deleteWorkspaceDoc(name) {
  if (!await openConfirmDialog({
    title: 'Delete “' + displayName(name) + '”?',
    message: 'This permanently removes the document from the folder. This can’t be undone.',
    confirmLabel: 'Delete', cancelLabel: 'Cancel',
  })) return false;
  try { await workspaceDir.removeEntry(name); }
  catch (e) { flashError('Could not delete “' + displayName(name) + '”: ' + (e.message || e)); return false; }
  let stashed = false;
  if (name === fileName && fileBinding.folderHandle) {
    // #841: the file is gone, but the write machinery still points at it — and both
    // switchWorkspaceDoc and newWorkspaceDoc open with a pre-swap safety flush
    // (fileBinding.folderHandle && dirty → safeWriteOpml under the OLD fileName) that would
    // RECREATE the file we just deleted, with full content; on a synced folder the
    // zombie then propagates to every device. Neutralize the write target now —
    // strictly AFTER removeEntry succeeded (a failed delete must keep its save
    // target intact) and BEFORE the switch/new fallthrough below. A write already
    // in flight when removeEntry lands (the milliseconds-wide temp+move window)
    // can still resurrect the file once; that residual race is accepted — deleting
    // again clears it. First, cheap insurance: keep the doc as it is now as a
    // restore point under its own docId, so "deleted by accident" is never a total
    // loss (the #729 discipline: destruction is visible AND leaves a recovery trail).
    // #1843: from memory, as handleExternalChange does; the slot lags the debounce and stops updating past its ceiling
    stashed = await stashPayloadAsPrev(capturePayloadOf(root), root?.docId); // async since #846 (prev-store lock)
    cancelPendingAutosave();       // a pending debounce would flush to the deleted file
    markClean();                   // nothing left to flush; the doc is deliberately gone
    fileBinding.release();         // neither Save nor autosave may recreate the deleted file
    stopWorkspaceWatch();          // nothing to watch; drop the staleness anchor
  }
  flashHint(stashed
    ? 'Deleted “' + displayName(name) + '”. Its last copy was kept as a restore point in this browser'
    : 'Deleted “' + displayName(name) + '”');   // confirm a permanent delete (P4)
  // #843: a deleted document must leave the tab strip — a tab for a gone file could only
  // flash "Could not open". (The current-doc case re-registers the NEW active doc via
  // renderWorkspaceAffordance inside the switch/new fallthrough, as before.)
  openTabs = openTabs.filter(n => n !== name);
  persistOpenTabs();
  renderDocTabs();
  if (name === fileName) {
    const rest = await listWorkspaceNames(workspaceDir);
    if (rest.length) await switchWorkspaceDoc(rest[0]);   // switch refreshes the index
    else await newWorkspaceDoc();                          // new refreshes the index
  } else {
    refreshWorkspaceIndex();                               // CF-1: a non-current doc was removed
  }
  return true;
}

// Tear down all workspace state and stop auto-writing. Does NOT delete any file or
// folder, and keeps fileBinding.handle so manual Save still works. Shared by disconnect and
// by Save As (which detaches the current doc into a standalone file). Callers flash
// their own message.
async function teardownWorkspace() {
  workspaceDir = null; pendingDir = null;
  fileBinding.leaveFolder(); _wsWarned = false;
  folderId = folderKey = null;
  if (_warnAction === 'reconnect') { hideStorageWarn(); _warnAction = 'save'; }   // no folder left to reconnect
  stopWorkspaceWatch();                     // sync-safety: stop watching, drop the anchor
  workspaceIndex = null;                    // CF-1: no workspace -> no cross-doc index
  openTabs = [];
  try { await idbDel(WORKSPACE_KEY); } catch (_) {}
  try { await idbDel(OPEN_TABS_KEY); } catch (_) {}
  renderWorkspaceAffordance(); renderDocTabs();
}

// Disconnect: forget the connection and stop auto-writing. Does not delete the file or folder.
async function disconnectWorkspace() {
  await teardownWorkspace();
  flashHint('Folder disconnected. Auto-save is off; use Save to keep a copy.');
}

// Single degrade point: clear the folder-backed file, flip the affordance to Reconnect,
// and warn once. Called from both the auto-write path and the manual Save path so they
// behave identically on access loss.
function degradeWorkspace(msg) {
  if (fileBinding.folderHandle) _wsLostAnchor = { name: fileName, docId: root && root.docId, mod: _wsKnownModified };   // #1786: stopWorkspaceWatch zeroes it; reconnect needs it
  if (fileBinding.handle === fileBinding.folderHandle) fileBinding.release();   // Save must not retry an unreadable folder target as an unchecked standalone write.
  else fileBinding.leaveFolder();
  workspaceIndex = null;   // CF-1: lost folder access -> drop the cross-doc index
  stopWorkspaceWatch();                          // sync-safety: nothing to watch once degraded
  if (workspaceDir) { pendingDir = workspaceDir; workspaceDir = null; renderWorkspaceAffordance(); }
  showWorkspaceWarn(msg || 'Lost access to the folder. Reconnect, or use Save as to keep your work.');
}

// sync-safety: record the current workspace file's on-disk lastModified as our
// reference point. Called after every load and every successful write. Best-effort:
// a read failure leaves the prior anchor (the staleness check then errs toward 'prompt',
// which is the safe direction). Reads the LIVE handle's lastModified, so this is the
// filesystem's clock, not wall-clock — our own writes won't later read as external.
async function anchorWorkspaceFile() {
  if (!fileBinding.folderHandle) { _wsKnownModified = 0; _wsKnownSize = 0; return; }
  try {
    const wf = fileBinding.folderHandle;
    const handle = await workspaceDir.getFileHandle(fileName);
    const f = await handle.getFile();
    if (fileBinding.folderHandle !== wf) return;
    _wsKnownModified = f.lastModified || 0;
    _wsKnownSize = f.size || 0;            // #840: the same getFile() carries the byte-size fingerprint
  }
  catch (_) { /* keep the prior anchor; a real loss surfaces via degradeWorkspace on write */ }
}

// sync-safety: atomic OPML write. Write to a hidden temp sibling, then move() it over
// the target name — so a sync tool or a crash can never observe a half-written .opml.
// move() (Chrome 111+) is the atomicity guarantee; on older Chromium without it, fall
// back to a direct write (corruption-prone, but no atomic move exists there). Returns the post-write file handle's lastModified for re-anchoring,
// or throws (caller degrades). `_wsSelfWriting` brackets the whole op so our own
// directory change never trips the external-change detector.
async function safeWriteOpml(dir, name, opml) {
  _wsSelfWriting = true;
  try {
    if (typeof FileSystemFileHandle !== 'undefined' && FileSystemFileHandle.prototype.move) {
      const tmp = tmpWriteName(name);
      const th = await dir.getFileHandle(tmp, { create: true });
      const w = await th.createWritable();
      await w.write(opml); await w.close();
      try { await th.move(dir, name); }            // atomic rename over the target
      catch (e) { try { await dir.removeEntry(tmp); } catch (_) {} throw e; }  // clean the temp on move failure
    } else {
      const fh = await dir.getFileHandle(name, { create: true });
      const w = await fh.createWritable();         // ponytail: fallback path, no atomicity on pre-111 Chromium
      await w.write(opml); await w.close();
    }
  } finally {
    _wsSelfWriting = false;
  }
}

// All overwrites of the active folder document use one lane. A caller arriving
// during a write joins it; if its edits missed that snapshot, it takes the next
// turn. Foreground callers also drain edits made while their own write awaited.
async function writeCurrentWorkspaceFile({ explicit = false, creating = false, force = false } = {}) {
  while (_wsWriting?.rename) {
    const pending = _wsWriting, original = root;
    await pending.promise.catch(() => {});
    if (root !== original) return false;
  }
  const file = fileBinding.folderHandle, dir = workspaceDir, name = fileName, doc = root;
  const current = () => fileBinding.folderHandle === file && workspaceDir === dir && fileName === name && root === doc;
  while (file && current() && !_wsReconciling) {
    if (_wsWriting) {
      const active = _wsWriting;
      if (active.file !== file || active.doc !== doc) {
        try { await active.promise; } catch (_) { /* a different target owns its failure */ }
        continue;
      }
      const outcome = await active.promise;
      if (!current()) return false;
      if (outcome !== 'clean' && outcome !== 'edited') return false;
      if (!documentEdits.dirty) return true;
      continue;
    }
    // Keep the version read, write, and re-anchor together. Release the lane
    // before asking for a decision: Keep my version needs a turn of its own.
    const promise = writeVersion().finally(() => { _wsWriting = null; });
    _wsWriting = { file, doc, promise };
    const outcome = await promise;
    if (!current()) return false;
    if (outcome === 'prompt' || outcome === 'reload') {
      if (explicit) _wsPromptSnooze = 0;  // a deliberate retry can ask again immediately
      const saved = await handleExternalChange(outcome === 'reload');
      return saved === true && current() && !documentEdits.dirty;   // only an explicit Keep my version wrote it
    }
    if (outcome === 'swapped') return false;
    if (!documentEdits.dirty || !explicit) return !documentEdits.dirty;
    creating = false; force = false;     // the next snapshot must check the new anchor
  }
  return false;

  async function writeVersion() {
    if (!force) {
      // A sync client can replace the directory entry. Check the file at the
      // name the atomic move will overwrite; a retained handle may be stale.
      const handle = await dir.getFileHandle(name);
      const disk = await handle.getFile();
      if (!current() || _wsReconciling) return 'swapped';
      const action = reconcileAction({ diskModified: disk.lastModified, knownModified: _wsKnownModified,
        diskSize: disk.size, knownSize: _wsKnownSize, dirty: documentEdits.dirty, creating });
      if (action !== 'write') return action;
    }
    const gen0 = documentEdits.generation, doc0 = root.docId;
    const opml = withFoldedActive(() => toOpml(root));
    await safeWriteOpml(dir, name, opml);
    if (!current()) return 'swapped';
    const outcome = writeOutcome(gen0, documentEdits.generation, doc0, root.docId);
    if (outcome === 'clean') markClean();
    await anchorWorkspaceFile();
    if (!current()) return 'swapped';
    refreshOwnDocInIndex();
    return outcome;
  }
}

// Background writes leave edits received mid-write to their scheduled autosave.
async function flushWorkspaceFile() {
  const file = fileBinding.folderHandle;
  try { return await writeCurrentWorkspaceFile(); }
  catch (_) { if (fileBinding.folderHandle === file) degradeWorkspace(); return false; }
}

// sync-safety: the workspace file changed on disk under us (another device via folder
// sync, or another app). `canReloadLossless` true ⇔ we have no unsaved edits, so taking
// the disk version loses nothing — reload silently with a gentle notice. Otherwise the
// two have genuinely diverged: open the reconcile prompt and let the user decide. The
// _wsReconciling flag pauses autosave so we never race a write against the decision.
async function handleExternalChange(canReloadLossless) {
  if (_wsReconciling || !fileBinding.folderHandle) return;
  const wf = fileBinding.folderHandle, doc = root, dir = workspaceDir, name = fileName;
  const current = () => fileBinding.folderHandle === wf && root === doc && workspaceDir === dir && fileName === name;
  const cleanTwoTab = canReloadLossless && peerHasSameDoc();   // #847: even a clean reload would discard this tab's undo history
  const silentReload = canReloadLossless && !cleanTwoTab;
  if (!silentReload && Date.now() < _wsPromptSnooze) return;
  _wsReconciling = true;
  try {
    // Keep all three choices tied to the document that opened the dialog, even if it was deferred.
    const choice = silentReload ? 'theirs' : await withBgDialog(() => current() ? openReconcileDialog(name, cleanTwoTab) : 'stale');
    if (!current() || choice === 'stale') return;
    if (choice === 'later') {
      _wsPromptSnooze = Date.now() + WS_PROMPT_SNOOZE_MS;
      flashHint('Nothing was changed. Saving to the folder is paused; you will be asked again.');
      return;
    }
    if (choice === 'theirs' || choice === 'copy') {
      const generation = documentEdits.generation;
      let copyName = null;
      if (choice === 'copy') {
        copyName = uniqueWorkspaceName(await listWorkspaceNames(dir), name.replace(/\.opml$/i, '') + '-mine.opml');
        if (!current()) return;
        await safeWriteOpml(dir, copyName, withFoldedActive(() => toOpml(root)));
      }
      const handle = await dir.getFileHandle(name);
      const file = await handle.getFile();
      const incoming = fromOpml(await file.text());
      if (!current()) return;
      if (generation !== documentEdits.generation || (silentReload && documentEdits.dirty)) {
        flashHint('The document was edited while loading. Your edits were kept.');
        scheduleAutosave();
        return;
      }
      // #842: the losing local copy is recoverable from the copy file or a restore point.
      const localPayload = copyName ? null : capturePayloadOf(root);   // a manual Save can beat the autosave debounce
      const localId = root.docId;
      adoptDoc(incoming, { fileName: name, fileHandle: handle, workspaceFile: handle });
      _wsKnownModified = file.lastModified || 0;
      _wsKnownSize = file.size || 0;
      startWorkspaceWatch();
      if (copyName) {
        refreshWorkspaceIndex();
        flashHint('Saved your version as “' + displayName(copyName) + '” and loaded the disk version.');
      } else {
        const stashed = await stashPayloadAsPrev(localPayload, localId);
        flashHint((silentReload ? 'Reloaded “' + displayName(name) + '”. It was updated elsewhere (sync).' : 'Loaded the version from disk.')
          + (stashed ? ' Your previous copy: File menu, Restore earlier version.' : ''));
      }
      return;
    }
    if (choice !== 'mine') return;
  } catch (e) {
    flashError('Could not resolve the folder change: ' + (e.message || e));
    return;
  } finally {
    _wsReconciling = false;
  }
  // Only Keep my version reaches this point. The override belongs to this call, not the next file.
  try { return await writeCurrentWorkspaceFile({ explicit: true, force: true }); }
  catch (_) { if (current()) degradeWorkspace(); return false; }
}

// sync-safety: the 3-way reconcile prompt. Modeled on openConfirmDialog (same io-card
// harness, fully keyboard-solvable — Tab between buttons, Enter activates the focused
// one). Resolves to 'mine' | 'theirs' | 'copy' | 'later'. Escape / backdrop / being
// superseded resolve 'later' — decide later, write nothing — because dismissal is the
// least-informed gesture and must never pick the destructive option (#845: a 'mine'
// default would overwrite the disk version, i.e. another device's work, on a
// bare Escape). `cleanTwoTab` only adjusts the copy: the local doc has no unsaved
// edits, but another tab holds it so the silent reload was suppressed (#847).
function openReconcileDialog(name, cleanTwoTab) {
  return new Promise(resolve => {
    ioCard.innerHTML = '';
    ioCard.appendChild(dialogHead({ icon: { fa:'fa-solid fa-triangle-exclamation', fb:'⚠' }, title: 'This document changed on disk', tone: 'warn' }));

    const msg = document.createElement('p');
    msg.className = 'io-lede';
    msg.textContent = cleanTwoTab
      ? '“' + displayName(name) + '” was updated elsewhere, and it is also open in another tab of this browser. Choose which version to keep. Nothing is overwritten until you pick; press Escape to decide later.'
      : '“' + displayName(name) + '” was updated elsewhere (another device or sync) while you had unsaved changes here. Choose which version to keep. Nothing is overwritten until you pick; press Escape to decide later.';
    ioCard.appendChild(msg);

    // Stacked footer (io-foot-stack): three full-width choices read as "pick one"
    // and fit the 400px card where a single flex row would overflow. Danger last (§7.6).
    const foot = document.createElement('div'); foot.className = 'io-foot io-foot-stack';
    const mineBtn   = document.createElement('button'); mineBtn.className = 'io-btn danger'; mineBtn.textContent   = 'Keep my version';
    const theirsBtn = document.createElement('button'); theirsBtn.className = 'io-btn';      theirsBtn.textContent = 'Load the disk version';
    const copyBtn   = document.createElement('button'); copyBtn.className = 'io-btn';        copyBtn.textContent   = 'Save mine as a copy';
    foot.append(theirsBtn, copyBtn, mineBtn); ioCard.appendChild(foot);

    let done = false;   // #844: idempotent finish; a stale/superseded listener can never act
    function finish(result, superseded) {
      if (done) return; done = true;
      if (_ioPending && _ioPending.owner === finish) _ioPending = null;
      ioBack.removeEventListener('keydown', onKey);
      if (!superseded) closeIo();
      resolve(result);
    }
    copyBtn.addEventListener('click',   () => finish('copy'));
    theirsBtn.addEventListener('click', () => finish('theirs'));
    mineBtn.addEventListener('click',   () => finish('mine'));

    function onKey(e) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish('later'); }
      else if (e.key === 'Enter') {
        e.preventDefault(); e.stopPropagation();
        const a = document.activeElement;
        finish(a === theirsBtn ? 'theirs' : a === copyBtn ? 'copy' : a === mineBtn ? 'mine' : 'later');
      }
    }
    ioBack.addEventListener('keydown', onKey);
    registerIoPending({ owner: finish, alive: () => ioCard.contains(foot), dismiss: () => finish('later', true) });   // #844

    dialogSession.open(() => finish('later'));   // #845: Escape / backdrop → decide later, change NOTHING (never the destructive overwrite)
    ioCard.setAttribute('aria-label', 'This document changed on disk');
    theirsBtn.focus();   // a sensible neutral default; Enter here takes the disk version
  });
}

// #745: let the user resolve a duplicate-docId collision — one button per file to KEEP the shared
// identity on it; the rest are re-stamped with a fresh id. Mirrors openReconcileDialog. Resolves to
// the chosen keeper name, or null (Escape / backdrop / "Not now") to defer this group untouched.
function openDupDocIdDialog(names) {
  return new Promise(resolve => {
    ioCard.innerHTML = '';
    ioCard.appendChild(dialogHead({ icon: { fa:'fa-solid fa-fingerprint', fb:'⚠' }, title: 'Two files share one identity', tone: 'warn' }));

    const msg = document.createElement('p');
    msg.className = 'io-lede';
    msg.textContent = 'These files carry the same document identity (one was probably copied on disk), so their links and restore points collide. Keep the identity on one file; the others get a fresh one. Nothing is deleted.';
    ioCard.appendChild(msg);

    const foot = document.createElement('div'); foot.className = 'io-foot io-foot-stack';
    let done = false;   // #844: idempotent finish; a stale/superseded listener can never act
    function finish(result, superseded) {
      if (done) return; done = true;
      if (_ioPending && _ioPending.owner === finish) _ioPending = null;
      ioBack.removeEventListener('keydown', onKey);
      if (!superseded) closeIo();
      resolve(result);
    }
    let firstBtn = null;
    for (const name of names) {
      const b = document.createElement('button'); b.className = 'io-btn'; b.textContent = 'Keep the identity on “' + displayName(name) + '”';
      b.addEventListener('click', () => finish(name));
      foot.append(b); if (!firstBtn) firstBtn = b;
    }
    const later = document.createElement('button'); later.className = 'io-btn'; later.textContent = 'Not now';
    later.addEventListener('click', () => finish(null));
    foot.append(later);
    ioCard.appendChild(foot);

    function onKey(e) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(null); } }
    ioBack.addEventListener('keydown', onKey);
    registerIoPending({ owner: finish, alive: () => ioCard.contains(foot), dismiss: () => finish(null, true) });   // #844
    dialogSession.open(() => finish(null));   // Escape / backdrop → defer, change nothing (non-destructive default)
    ioCard.setAttribute('aria-label', 'Two files share one identity');
    if (firstBtn) firstBtn.focus();
  });
}

// #745: scan the folder for files sharing a docId and, per collision group, prompt the user to pick
// the keeper; every other file in the group is re-stamped with a fresh docId ON DISK. Writing a
// docId into a file the user didn't open is normally forbidden (the scan invariant), but here it is
// the user's explicit choice and the only way to repair the collision. Runs on the deliberate
// connect / reconnect / reopen paths only (never the background index refresh); re-entrancy-guarded.
let _dupReconcileRunning = false;
async function reconcileDuplicateDocIds(dir) {
  if (!dir || _dupReconcileRunning) return;
  _dupReconcileRunning = true;
  try {
    let names;
    try { names = await listWorkspaceNames(dir); } catch (_) { return; }
    const entries = [];
    for (const name of names) {
      try {
        const r = fromOpml(await (await (await dir.getFileHandle(name)).getFile()).text());
        if (r && r.docId) entries.push({ docId: r.docId, name });
      } catch (_) { /* skip unreadable / unparseable */ }
    }
    let reminted = 0;
    for (const g of dupDocIdGroups(entries)) {
      // #844: a background prompt defers while any other dialog is open, never wiping it
      const keeper = await withBgDialog(() => openDupDocIdDialog(g.names));
      if (!keeper) continue;                               // deferred this group — leave both as-is
      for (const name of g.names) {
        if (name === keeper) continue;
        try {
          if (fileBinding.folderHandle && fileName === name) {         // the OPEN doc: re-stamp in memory + flush
            root.docId = uid(); markDirty(); await flushWorkspaceFile();
          } else {                                          // an unopened file: read, re-stamp, write back
            const fh = await dir.getFileHandle(name);
            const readFile = await fh.getFile();
            const r = fromOpml(await readFile.text());
            if (!r) continue;
            r.docId = uid();
            // #848: read → mutate → write is not atomic — a folder-sync update landing on
            // this file in between would be clobbered wholesale by the write below. Re-read
            // the mtime just before writing and skip on any change; the loop already
            // tolerates skips (the next connect/reconnect scan re-offers this group). The
            // residual sub-millisecond window after this check is accepted.
            if ((await fh.getFile()).lastModified !== readFile.lastModified) continue;
            await safeWriteOpml(dir, name, toOpml(r));
          }
          reminted++;
        } catch (_) { /* leave this file; the next scan re-offers it */ }
      }
    }
    if (reminted) flashHint('Gave ' + reminted + ' file' + (reminted === 1 ? '' : 's') + ' a fresh identity so links and restore points stay separate.');
  } finally {
    _dupReconcileRunning = false;
  }
}

// sync-safety: detect an external change to the OPEN file and reconcile BEFORE the next
// autosave can clobber it. Two detectors feed the same handleExternalChange:
//  (1) FileSystemObserver (Chrome 129+) — push, fires the instant the file changes on
//      disk, even while the tab is focused and idle. Best-effort: wrapped in try/catch,
//      directory-recursive observing has rough edges; if it throws or is absent we rely on
//  (2) refocus reload — on tab focus / visibilitychange, compare disk lastModified vs the
//      anchor. Universal fallback; runs on every Chromium. Neither REPLACES the pre-write
//      staleness check in flushWorkspaceFile — that is the guaranteed last line of defense.
let _wsObserver = null;
async function checkExternalChange() {
  if (!fileBinding.folderHandle || _wsSelfWriting || _wsReconciling || _wsWriting) return;
  const wf = fileBinding.folderHandle, doc = root;
  let disk;
  try { const handle = await workspaceDir.getFileHandle(fileName); disk = await handle.getFile(); } catch (_) { return; }
  if (fileBinding.folderHandle !== wf || root !== doc || _wsWriting || _wsReconciling || _wsSelfWriting) return;
  const action = reconcileAction({ diskModified: disk.lastModified, knownModified: _wsKnownModified,
    diskSize: disk.size, knownSize: _wsKnownSize, dirty: documentEdits.dirty });
  if (action === 'reload') await handleExternalChange(true);
  else if (action === 'prompt') await handleExternalChange(false);
}
function startWorkspaceWatch() {
  // (1) FileSystemObserver — best-effort fast path
  try {
    if (_wsObserver) { try { _wsObserver.disconnect(); } catch (_) {} _wsObserver = null; }
    if (typeof FileSystemObserver !== 'undefined' && fileBinding.folderHandle) {
      _wsObserver = new FileSystemObserver(() => { checkExternalChange(); });
      _wsObserver.observe(fileBinding.folderHandle).catch(() => { _wsObserver = null; });   // observe the single open file
    }
  } catch (_) { _wsObserver = null; }
}
function stopWorkspaceWatch() {
  if (_wsObserver) { try { _wsObserver.disconnect(); } catch (_) {} _wsObserver = null; }
  _wsKnownModified = 0;
  _wsKnownSize = 0;
}
// (2) refocus reload — universal fallback, registered once
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { syncDayRollover(); checkExternalChange(); } });
window.addEventListener('focus', () => { syncDayRollover(); checkExternalChange(); });
// (3) low-frequency poll — #749. The FileSystemObserver observes a SINGLE handle and can go
// silent when a sync tool replaces the file via unlink+create (rename), and the refocus/
// visibility pull never fires while the tab stays focused and idle. A 30s poll closes that gap:
// checkExternalChange re-resolves the handle by name and reconciles, so an external change is
// still caught after the observer detaches. It no-ops when there is no workspace file, and its
// own guards skip a poll that would race an in-flight write or an open reconcile prompt.
setInterval(() => { syncDayRollover(); checkExternalChange(); }, 30000);

// ── #847: same-origin multi-tab presence (lightweight; deliberately NOT live sync) ──
// Two Pointliner tabs holding the SAME document degrade each other: each tab's flush
// looks external to the other, so they trade reconcile prompts, and the silent lossless
// reload wipes the clean tab's undo stack without a word. Full multi-tab sync is out of
// scope; this is presence only: announce which doc this tab holds on a BroadcastChannel,
// reply when a peer announces the doc we hold, show a soft notice ONCE per doc per
// session, and (in handleExternalChange above) prefer PROMPT over silent reload while a
// peer is known. Feature-detected: without BroadcastChannel everything here is inert.
// Pure cores: updatePeers / peerHoldsDoc (Node-pinned).
const PEER_TTL_MS = 90 * 1000;        // a peer counts as present while heard from inside this window
const PEER_HEARTBEAT_MS = 25 * 1000;  // < TTL/3: two missed beats still keep presence alive; a crashed tab ages out
const TAB_ID = uid();                 // this tab's session identity on the channel
let _plPeers = {};                    // { tabId: { docId, at } } — which doc each peer tab holds
let _plChannel = null;
const _plNoticed = new Set();         // docIds whose two-tab notice already showed this session

// Pure: fold one presence message into the peers map (a new map; a malformed or unknown
// message returns the map unchanged). 'open'/'here' record the peer's doc; 'close' drops it.
function updatePeers(peers, msg, now = Date.now()) {
  const base = (peers && typeof peers === 'object') ? peers : {};
  if (!msg || typeof msg !== 'object' || typeof msg.tab !== 'string' || !msg.tab) return base;
  if (msg.type === 'close') {
    if (!(msg.tab in base)) return base;
    const out = { ...base }; delete out[msg.tab]; return out;
  }
  if ((msg.type === 'open' || msg.type === 'here') && typeof msg.docId === 'string' && msg.docId) {
    return { ...base, [msg.tab]: { docId: msg.docId, at: now } };
  }
  return base;
}
// Pure: is any peer holding `docId` fresh enough to count as present?
function peerHoldsDoc(peers, docId, now = Date.now(), ttl = PEER_TTL_MS) {
  if (!docId || !peers) return false;
  return Object.values(peers).some(p => p && p.docId === docId && (now - (p.at || 0)) <= ttl);
}
function peerHasSameDoc() { return !!_plChannel && peerHoldsDoc(_plPeers, root && root.docId); }
function plAnnounce(type) {
  if (!_plChannel) return;
  const docId = root && root.docId;
  if (!docId && type !== 'close') return;          // nothing to claim yet (a docId mints on adopt/first save)
  try { _plChannel.postMessage({ type, tab: TAB_ID, docId: docId || '' }); } catch (_) {}
}
// The soft notice, once per doc per session, whenever same-doc presence is learned (P4).
function maybePeerNotice() {
  const id = root && root.docId;
  if (!id || _plNoticed.has(id) || !peerHoldsDoc(_plPeers, id)) return;
  _plNoticed.add(id);
  flashHint('This document is open in another tab. Edits in two tabs can conflict; close one to avoid repeated save prompts.');
}
(function initTabPresence() {
  if (typeof BroadcastChannel === 'undefined') return;   // rare embedding: presence off, everything else unaffected
  try { _plChannel = new BroadcastChannel('pointliner'); } catch (_) { _plChannel = null; return; }
  _plChannel.onmessage = (e) => {
    const msg = e && e.data;
    if (!msg || msg.tab === TAB_ID) return;
    _plPeers = updatePeers(_plPeers, msg);
    if (msg.type === 'open' && msg.docId && root && msg.docId === root.docId) plAnnounce('here');   // reply so the opener learns of us at once
    maybePeerNotice();
  };
  window.addEventListener('pagehide', () => plAnnounce('close'));   // best-effort; the TTL covers a crashed tab
  setInterval(() => plAnnounce('here'), PEER_HEARTBEAT_MS);         // keeps presence fresh across long sessions
  setTimeout(() => plAnnounce('open'), 0);                          // after the boot restore settles this tab's doc
})();

// ─── plain-text / markdown export ─────────────────────────────────────────────
// These are interchange formats, not the canonical store (OPML is). Artifacts are
// live in the app — a dice roll re-rolls, a math pill recomputes — but a flat text
// file can't carry that behaviour, so each [[type:key]] token is replaced with the
// frozen result it currently shows. The export is a snapshot, not a round-trip.

// UXP-137: the frozen plain-text form of ONE artifact token — the value it currently shows,
// per type. Factored out of flattenArtifacts so the whole-doc flatten AND the per-pill "Freeze to
// text" action stay in lockstep (P1). Returns '' when the sidecar record is missing.
function frozenTokenText(type, key, node, varMap, rootNode = root, proseExport = false) {
  type = type.toLowerCase();
  // A frozen pill reads as the pill does: its result, never the recipe. In a paragraph export the
  // query also drops its search text and a reference its name, as they do on screen.
  const prose = proseExport && node?.type === 'para';
  if (type === 'grammar') {
    const g = node.grammar?.find(x => x.key === key); if (!g) return '';
    return g.result;
  }
  if (type === 'est') {
    const e = node.est?.find(x => x.key === key); if (!e) return '';
    const samples = sampleUncertain(e.expr, EST_N, e.seed, node, varMap);   // SR-7: resolve declared vars in export too
    // The export must show the SAME number as the pill, format included (#1115).
    const dist = samples ? formatDist(samples, e.fmt || null) : '#ERR';
    return dist;
  }
  if (type === 'seq') {
    const sq = node.seq?.find(x => x.key === key); if (!sq) return '';
    return `${sq.name}: ${seqDefString(sq)}`;
  }
  if (type === 'dice') {
    const d = node.dice?.find(x => x.key === key); if (!d) return '';
    return diceTotalStr(d);
  }
  if (type === 'markov') {
    const mk = node.markov?.find(x => x.key === key); if (!mk) return '';
    return mk.path.join(' → ');
  }
  if (type === 'query') {
    // #530: freeze to the same snapshot the pill shows — the query text and its current
    // matches (titles, capped with "+N more"), mirroring renderQueryPill's body. A live
    // embedded search can't survive in flat text, so a snapshot is the honest export.
    const q = node.query?.find(x => x.key === key); if (!q) return '';
    const expr = (q.expr || '').trim();
    if (!expr) return '(empty query)';
    const { rows, total, truncated } = queryRows(expr, rootNode, node.id);
    if (!total) return prose ? '(no matches)' : `${expr} → (no matches)`;
    const titles = rows.map(r => r.title).join(', ');
    const tail = `${titles}${truncated ? ` (+${total - rows.length} more)` : ''}`;
    return prose ? tail : `${expr} → ${tail}`;
  }
  if (type === 'math') {
    const m = node.math?.find(x => x.key === key); if (!m) return '';
    const scope = rootNode === root ? pillScopeAt(node, key, varMap) : varMap;   // #1657: the pill's own scope
    const fresh = evalMath(expandAggExpr(m.gen ? (m.rolled || m.expr) : m.expr, node, scope), scope);   // node → subtree aggregation freezes to its computed value
    // #946: export the SHOWN value (grouping + any per-pill format), so a lossy snapshot reads like
    // the pill ("$1,200.00"), matching what was on screen. Export is one-way, so grouping is safe here.
    // a live document freezes a failing pill to what the pill shows (#ERR, UXP-34), never its stale last-good value
    return fresh !== null ? formatMathDisplay(fresh, m.expr, rollupFmt(node, m.expr, m.fmt)) : rootNode === root ? '#ERR' : m.result;
  }
  // var: "name = value" for defining pills, or just "value" for display-only
  const rec = node.vars?.find(x => x.key === key);
  if (!rec) return '';
  // A DISTRIBUTION is deliberately not in the resolved map (it is not a number), so reading
  // varMap alone would freeze it as "?" in the exports, the freeze action and every displayText
  // sink (#952). Consult the sibling lane the way renderVarPill and vpRow do, and freeze to the SAME
  // shape the est arm above produces, so the two members of the estimate family export alike.
  // The separator is '≈', not '=': the frozen text must not claim a certainty the value lacks.
  const dRec = varDistRec(varMap, rec.name);
  if (dRec) {
    const samples = varDistDraw(dRec, EST_N, varMap);
    const dist = samples ? formatDist(samples, dRec.fmt || null) : '#ERR';   // #1115: same format as the pill
    return (rec.expr && !prose) ? `${rec.name} ≈ ${dist}` : dist;
  }
  // A CONTEST is the other var sub-kind whose value is not a plain number (#1571). The generic arm
  // below would freeze an ANONYMOUS one to " = ?" and a NAMED one to its bare margin, losing both
  // totals and the verdict. Same remedy as the distribution case above: read the sidecar lane rather
  // than the resolved map, and freeze to what the PILL shows. Not export-only: "Freeze to text"
  // writes this string into the live document.

  if (rec.versus) {
    const body = versusText(rec.versus);
    return (rec.name && !prose) ? `${rec.name} = ${body}` : body;
  }
  // #1657: positional, as the pill. A reference reads the vars at its token; a declaration reads its point's map
  // (its own value resolved there, props included). A foreign doc keeps the document-wide map.
  const val = (rootNode === root ? pillVarsAt(node, rec.expr ? null : key, varMap) : varMap)[(rec.name || '').toLowerCase()];
  const valStr = val !== undefined ? formatVarValue(val) : '?';
  return (rec.expr && !prose) ? `${rec.name} = ${valStr}` : valStr;
}

function flattenArtifacts(text, node, varMap, proseExport = false) {
  const flat = (text || '').replace(/\[\[(dice|markov|math|var|grammar|seq|est|query):([a-z0-9]+)\]\]/gi,
    (_, type, key) => frozenTokenText(type, key, node, varMap, root, proseExport));   // #925f: para export → result-only
  // progress cookies freeze to their computed tally in a one-way snapshot (UXP-159: honor the depth scope)
  const cooked = flat.replace(/\[(\/|%)(self|children|subtree|\d+)?\]/g, (m, k, scope) => {
    const depth = scope === undefined ? 1 : resolveScopeDepth(scope);
    if (depth === null) return m;
    const { done, total } = progressCount(node, allSequences(), depth);
    return formatProgressCookie(k === '%' ? 'pct' : 'frac', done, total);
  });
  // progress clocks freeze to their ring + count string ("◑ 3/6"), export-safe unicode like
  // the sparkline; an out-of-bounds token stays literal (parseClock → null). #646.
  const clocked = cooked.replace(CLOCK_RE, (m, d, t) => {
    const pc = parseClock(d, t);
    if (!pc) return m;
    const done = pc.computed ? clockFillFor(node, pc.total) : pc.done;   // computed freezes to its live tally
    return formatClock(done, pc.total);
  });
  // meters freeze to their bar + count string ("██████░░ 8/12"), resolved against the node;
  // an unresolvable one freezes to the {meter?} marker like the render. #648
  const metered = clocked.replace(/\{meter\s*:\s*(?:[^{}]|\{[^{}]*\})*\}/gi, (m) => {
    const r = resolveMeter(node, parseMeter(m.slice(1, -1)));
    return r ? formatMeter(r.value, r.max) : '{meter?}';
  });
  return flattenSpoilers(metered);
}

// A one-way export can't conceal, so a spoiler line ">! text" exports as "(spoiler) text"
// (the reader is warned, the marker is gone). Pure + testable; run after pill/cookie
// flattening so any pills inside the line are already resolved. #645.
function flattenSpoilers(text) {
  return (text || '').split('\n')
    .map(l => { const m = l.match(SPOILER_RE); return m ? `(spoiler) ${m[1]}` : l; })
    .join('\n');
}

// Strip the inline markdown emphasis markers for a clean plain-text rendering.
function stripInlineMd(s) {
  return (s || '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')   // image -> alt text
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)') // link -> text (url)
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/\+\+([^+]+)\+\+/g, '$1')
    .replace(/==([^=]+)==/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/`([^`]+)`/g, '$1');
}

// #1740: a note is written as plain continuation lines, so a note line shaped like structure (a list
// item, heading, quote, fence, rule, footnote definition, or the [key: value] property line) re-imported
// as that structure. Such a line takes a CommonMark backslash escape, which also reads right in any
// renderer; a line already starting with `\` takes one too, so the unescape is the exact inverse.
const MD_NOTE_STRUCT = /^(?:[-*+]\s|\d+[.)]\s|#{1,6}\s|>|```|~~~|\[\^[^\]]+\]:\s|\[[^\]:]+: (?:[^\]\\]|\\.)*\]$|\\)/;
function mdNoteLineOut(l) {
  const t = l.trimStart();
  if (!t) return l + '\\';   // #1844: a blank line would end the point, so it is written as a lone `\` (a hard break)
  if (!MD_NOTE_STRUCT.test(t) && !HR_RE.test(t)) return l;
  const lead = l.slice(0, l.length - t.length);
  // CommonMark escapes punctuation only, so an ordered marker escapes its `.`/`)` (`1\.`), not the digit
  return lead + (/^\d/.test(t) ? t.replace(/^(\d+)/, '$1\\') : '\\' + t);
}
// Strips the escape only where mdNoteLineOut would have added it, so a foreign file's own escapes stay.
function mdNoteLineIn(l) {
  const u = l.replace(/^( *)\\/, '$1').replace(/^( *\d+)\\(?=[.)])/, '$1');
  return u !== l && mdNoteLineOut(u) === l ? u : l;
}
// #1844: leading whitespace on a point's own lines is not indentation, but Markdown reads it as such
// (or trims it after a list marker), so it is written as character references, which render as the
// spaces they stand for. A rest already opening with that shape takes a `\`, so the decode is exact.
function mdLeadOut(l) {
  const lead = l.match(/^[ \t]*/)[0], rest = l.slice(lead.length);
  return lead.replace(/ /g, '&#32;').replace(/\t/g, '&#9;') + (/^\\*&#(?:32|9);/.test(rest) ? '\\' : '') + rest;
}
function mdLeadIn(l) {
  const lead = l.match(/^(?:&#(?:32|9);)*/)[0], rest = l.slice(lead.length);
  return lead.replace(/&#32;/g, ' ').replace(/&#9;/g, '\t') + (/^\\+&#(?:32|9);/.test(rest) ? rest.slice(1) : rest);
}
// #1844: a property value holding `]`, `·` or a line break would end or split the [k: v · k: v] line,
// so those and `\` itself take a backslash escape (a line break is `\n`). mdPropsIn is the inverse.
const MD_PROP_LINE = /^\[([^\]:]+: (?:[^\]\\]|\\.)*)\]$/;
function mdPropValOut(v) { return String(v).replace(/[\\\]·]/g, '\\$&').replace(/\n/g, '\\n'); }
function mdPropsIn(line) {
  const m = MD_PROP_LINE.exec(line);
  if (!m) return null;
  const s = m[1], parts = [''];
  for (let k = 0; k < s.length; k++) {
    if (s[k] === '\\' && '\\]·n'.includes(s[k + 1] || ' ')) { parts[parts.length - 1] += s[k + 1] === 'n' ? '\n' : s[k + 1]; k++; }
    else if (s.startsWith(' · ', k)) { parts.push(''); k += 2; }
    else parts[parts.length - 1] += s[k];
  }
  return parts.map(kv => { const k = kv.indexOf(': '); return { key: kv.slice(0, k), val: kv.slice(k + 2) }; });
}

// Markdown export: a nested bullet list mirroring the outline, 2 spaces per level.
//
// BLANK LINES ARE LOAD-BEARING. Without a `\n\n` between blocks, CommonMark silently merges blocks
// that were separate on screen: para+para becomes one <p>, a footnote definition after a paragraph
// becomes a lazy continuation (so `[^1]: …` prints literally AND the reference is left undefined),
// a para after a quote is swallowed into the <blockquote>, and a
// table cannot start on a continuation line at all.
//
// The rule cannot be a uniform "blank line between blocks", because A BLANK LINE BETWEEN TWO LIST
// ITEMS MAKES THE LIST LOOSE — every <li> then gets wrapped in <p>, which changes the render of an
// ordinary outline. So the types split in two:
//   block-level (blank line before): headings, para, quote, base, and a footnote-definition run
//   list items  (never separated from each other): ul, ol, todo, code, divider
// Separating a FOLLOWING list item from a block is what `lastWasBlock` buys; testing only `isBlock`
// would leave `- item` glued to the paragraph above it.
function toMarkdown(rootNode) {
  const varMap = collectVars();
  const out = [];
  let lastWasBlock = false;
  const fnStore = (rootNode && rootNode.footnotes) || [];   // Phase A: doc-level footnote store
  const fnOrder = footnoteOrder(rootNode);                  // id -> document-order number
  const fnEmitted = new Set();                              // a reused footnote defines once, at first reference
  // #1111: markdown KEEPS the link layer. `mdLinkOut` is pure; resolving a foreign docId to its
  // file name needs workspaceIndex, so that lookup lives here, at the impure call site.
  const docFileOf = (docId) => {
    if (!docId || docId === (root.docId || '')) return '';
    const nm = workspaceIndex?.nameByDocId?.get(docId);
    return (nm ? String(nm).replace(/\.opml$/i, '') : docId) + '.md';
  };
  const mdLink = (text, docId, id) => mdLinkOut(text, id, docFileOf(docId));
  // #1698: never print an excluded point's title. From the LIVE root, not rootNode: linkText resolves
  // titles in the open document, and a selection export passes only the selected points.
  const hide = noexportIds(root);
  const lt = (str) => linkText(str, 0, mdLink, undefined, hide);
  // never a leading blank line, and never two in a row
  const sep = () => { if (out.length && out[out.length - 1] !== '') out.push(''); };
  function emit(node, depth, ordinal) {
    if (node.noexport) return;   // #954: a point flagged exclude-from-export drops it AND its subtree (scaffolding stays out of the prose snapshot)
    const indent = '  '.repeat(depth);
    // Derived, not declared: textForDisplay strips a `> ` prefix via its own deriveTypeFromText
    // fallback REGARDLESS of node.type (the #420 guard, so foreign OPML with no _type still labels
    // correctly), and mdToHtml's blockquote branch tests BQ_RE against the raw line and never reads
    // node.type either. Keying it on node.type === 'quote' would drop the `>` from every para
    // holding a blockquote, which the app draws as <blockquote class="md-bq">.
    const isQuote = node.type === 'quote' || deriveTypeFromText(node.text) === 'quote';
    const hLvlPre = { h1:1, h2:2, h3:3, h4:4, h5:5, h6:6 }[node.type];
    // UXP-235: a bare block emits no list marker, so its children have no list item to nest inside
    // and flatten up one level (verified against a real CommonMark implementation: a paragraph with
    // a bullet child renders <p> then a TOP-LEVEL <ul>, a sibling rather than a descendant).
    // Markdown's only native container is a list item, so a para or quote WITH children takes a
    // marker and becomes one. Childless prose stays bare, which is the common case and the whole
    // reason the bare branch exists.
    //
    // HEADINGS ARE DELIBERATELY EXCLUDED, and this is a decision rather than an oversight:
    // `## Section` followed by a list IS the idiomatic Markdown for a section containing a list,
    // the heading level already encodes the hierarchy, and `- ## Section` would look broken in
    // every renderer. A pin holds this so nobody re-opens it as a gap.
    const hasKids = !!(node.children || []).length;
    // A code block joins para/quote here for the same reason they are here (#1493). A fence is a
    // block, so childless it stands on its own; WITH children it takes a list marker, because a
    // list item is Markdown's only native container and its children would otherwise flatten up
    // one level.
    const bareBlock = !!hLvlPre || ((node.type === 'para' || isQuote || node.type === 'code') && !hasKids);
    // A para-with-children is a LIST ITEM now, so it must not count as a block for the blank-line
    // policy — separating it from its own children would make the list loose and wrap every
    // sibling item in <p>.
    const isBlock = bareBlock || node.type === 'base';
    if (isBlock || lastWasBlock) sep();
    if (node.type === 'base') {
      // a table node's text is already a markdown table — emit it as its own block
      // Exports resolve node links to legible text (#806): the same
      // linkText displayText already uses (label → live title → workspace-index title → bare
      // id), never the raw [[#hexid|]] token.
      const body = lt(flattenArtifacts(baseExportText(node), node, varMap));
      body.split('\n').forEach(l => out.push(indent + l));
    } else if (node.type === 'divider') {
      out.push(`${indent}- ---`);
      const dlabel = lt(textForDisplay(node));
      if (dlabel) out.push(`${indent}  ${dlabel.replace(/\n/g, ' ')}`);
    } else {
      // To-dos carry their own markdown (`- [ ]` marker / Org keyword) in node.text —
      // export it verbatim instead of synthesizing a marker from type+checked.
      const isTodo = node.type === 'todo';
      // UXP-237: strip markers for notes that were never written, AFTER the flatten/link chain
      // (markers are plain text and pass through it untouched, so this is the one uniform point).
      let body = renumberFnMarkers(stripUnwrittenFnRefs(lt(flattenArtifacts(isTodo ? node.text : textForDisplay(node), node, varMap, true)), fnStore), fnOrder); // #806: links → titles; #925f: para pills → result-only; Phase A: store + document-order numbers
      const hLvl = hLvlPre;
      // EVERY line, not just the first: a multi-line quote otherwise relies on lazy continuation to
      // stay one <blockquote>, which the blank-line policy above is specifically breaking.
      if (isQuote) body = body.split('\n').map(l => `> ${l}`).join('\n');
      // A real fenced block, keeping its line breaks and its language (#1493).
      else if (node.type === 'code') {
        // The SOURCE, deliberately bypassing the flatten/link/footnote chain above: a code block is
        // literal text, so its pills, links and markers are content rather than things to resolve.
        const cb = codeBlockSource(node);
        body = cb.fence + cb.lang + '\n' + cb.body + '\n' + cb.fence;   // #1738: the point's own fence
      }
      const lines = body.split('\n');
      if (bareBlock) {
        // headings, and CHILDLESS paragraphs and quotes, export without a list marker; headings get
        // their #'s. Bare is correct at every depth for a quote the same way it is for a para:
        // inside a list the `>` lands on the parent item's content column, which reads as a
        // blockquote nested in that item. A quote WITH children falls to the branch below and emits
        // `- > text` — a list item wrapping a blockquote, which is the only way Markdown can hold a
        // subtree under a quotation.
        // #1844: a heading's later lines follow a hard break (`\`), as a list item's do, or they import
        // as a paragraph under it; a paragraph's later lines take the note escapes, so a blank or
        // structure-shaped line stays inside it. Leading whitespace is never read as indentation.
        const prefix = hLvl ? '#'.repeat(hLvl) + ' ' : '';
        const prose = !isQuote && node.type !== 'code';
        const hb = (k) => (hLvl && k < lines.length - 1) ? '\\' : '';
        out.push(`${indent}${prefix}${prose ? mdLeadOut(lines[0]) : lines[0]}${hb(0)}`);
        for (let i = 1; i < lines.length; i++) out.push(`${indent}${!prose ? lines[i] : mdLeadOut(hLvl ? lines[i] : mdNoteLineOut(lines[i]))}${hb(i)}`);
      } else {
        const ownMarker = isTodo && isTaskFirst(body); // task form: the text IS the list item
        const marker = node.type === 'ol' ? `${ordinal}.` : '-';
        // #1701: a CommonMark hard break (`\`) ends every line but the last, so the item's own lines
        // stay distinct from its note (plain continuation lines below) and re-import as its text.
        // A quote keeps `> ` per line and a fence is literal, so neither takes one.
        const brk = (k) => (k < lines.length - 1 && !isQuote && node.type !== 'code') ? '\\' : '';
        const lo = (l) => (isQuote || node.type === 'code') ? l : mdLeadOut(l);   // #1844
        out.push(ownMarker ? `${indent}${lines[0]}${brk(0)}` : `${indent}${marker} ${lo(lines[0])}${brk(0)}`);
        for (let i = 1; i < lines.length; i++) out.push(`${indent}  ${lo(lines[i])}${brk(i)}`);
      }
    }
    // the point's note: plain continuation lines indented under the item
    // The note, the property line, the divider label and the footnote definition all take the
    // link chain too, or a link written in any of them ships as a literal [[#id]] (#1111).
    if (node.note) lt(node.note).split('\n').forEach(l => out.push(`${indent}  ${mdNoteLineOut(l)}`));   // #1740
    // per-node properties as a single continuation line
    // App-maintained timestamps stay out of the lossy exports (#813); OPML keeps them.
    const exProps = (node.props || []).filter(p => !TIMESTAMP_KEYS.has((p.key || '').trim().toLowerCase()));
    if (exProps.length) out.push(`${indent}  [${exProps.map(p => `${p.key}: ${mdPropValOut(lt(p.val))}`).join(' · ')}]`);   // #1844
    lastWasBlock = isBlock;
    // Footnote definitions in reference order, indented under the node. The run is its OWN block:
    // without the blank line it is a lazy continuation of the paragraph above, so `[^1]: …` prints
    // as literal text and the reference it defines is left undefined.
    const fnLines = [];
    getFnRefs(node.text).forEach(id => {
      if (fnEmitted.has(id)) return;   // Phase A: a reused footnote defines once (doc store), at first reference
      const fn = fnStore.find(f => f.id === id);
      if (fn && fn.text.trim()) { fnEmitted.add(id); fnLines.push(`${indent}  [^${fnOrder.get(id)}]: ${lt(fn.text.replace(/\n+/g, ' ').trim())}`); }
    });
    if (fnLines.length) { sep(); out.push(...fnLines); lastWasBlock = true; }
    let olN = 0;
    for (const c of node.children) emit(c, depth + 1, c.type === 'ol' ? ++olN : 0);
  }
  let olN = 0;
  for (const c of rootNode.children) emit(c, 0, c.type === 'ol' ? ++olN : 0);
  return out.join('\n') + '\n';
}

// Parse Markdown into an array of top-level point nodes (#1265). THE INVERSE of toMarkdown. Headings
// nest by their `#` LEVEL (sections); lists / paras / quotes nest by indentation RELATIVE to their
// section's first-content indent, so BOTH our own indented export and a flat foreign file (Obsidian,
// Logseq, plain .md) map to the same tree. Foreign extras (frontmatter, tables, wikilinks, raw HTML)
// are kept as text and never crash. Pure + Node-testable; the round-trip pin (import(export(tree))
// reproduces the tree) is the spec. Footnote definitions attach to the first point that references
// them (the doc store lifts + remaps them on insert). Returns { points, skipped } — skipped names what
// was simplified, for the import toast (the UXP-237 "do the lossy thing and SAY SO" discipline).
function markdownToPoints(md) {
  const lines = String(md ?? '').replace(/\r\n?/g, '\n').split('\n');
  const rootKids = [];
  const sections = [{ level: 0, kids: rootKids }];   // level-0 root sentinel + open headings
  const skipped = new Set();
  let base = null;      // spaces-indent of the current section's first content line
  let listStack = [];   // {rel, node} within the current section (list nesting)
  let para = null;      // the paragraph node currently accumulating consecutive lines
  const fnDefs = [];    // {key, text} footnote definitions, attached at the end
  let tail = null;      // #1701 {node, ind}: the point the last line opened, until a blank line
  const indentOf = (s) => s.length - s.replace(/^ +/, '').length;
  // #1844: drops a container's indent (a tab counts two columns) and keeps the rest verbatim, tabs included
  const dropCols = (s, n) => { let k = 0; for (let col = 0; k < s.length && col < n && (s[k] === ' ' || s[k] === '\t'); k++) col += s[k] === '\t' ? 2 : 1; return s.slice(k); };
  // #1701/#1844: a line ending in a hard break (`\`) continues on the next line, for an item and a heading alike
  const joinBreaks = (s) => { while (s.endsWith('\\') && i + 1 < lines.length && lines[i + 1].trim()) s = s.slice(0, -1) + '\n' + mdLeadIn(lines[++i].trim()); return s; };
  const newSection = () => { base = null; listStack = []; para = null; };
  const attach = (ind, node) => {
    para = null; tail = { node, ind };
    if (base === null) base = ind;
    const rel = Math.max(0, ind - base);
    while (listStack.length && listStack[listStack.length - 1].rel >= rel) listStack.pop();
    (listStack.length ? listStack[listStack.length - 1].node.children : sections[sections.length - 1].kids).push(node);
    listStack.push({ rel, node });
  };

  let i = 0;
  // a YAML frontmatter block at the very top is dropped (v1)
  if ((lines[0] || '').trim() === '---') {
    let j = 1; while (j < lines.length && lines[j].trim() !== '---') j++;
    if (j < lines.length) { skipped.add('frontmatter'); i = j + 1; }
  }

  for (; i < lines.length; i++) {
    const raw = lines[i].replace(/^[ \t]+/, m => m.replace(/\t/g, '  '));   // #1844: only indentation tabs widen
    const ind = indentOf(raw);
    const t = raw.trim();
    if (t === '') { para = null; tail = null; continue; }

    const fence = t.match(/^(`{3,}|~{3,})/);      // fenced code -> one code point holding the block
    if (fence) {
      const buf = [lines[i]];
      // #1738: only the same character, at least as long, closes it (CommonMark), so a ```` fence keeps its inner ```
      const close = new RegExp('^\\' + fence[1][0] + '{' + fence[1].length + ',}$');
      let j = i + 1;
      for (; j < lines.length; j++) { buf.push(lines[j]); if (close.test(lines[j].trim())) break; }
      i = j;
      // #1701: a fence inside a list item sits at the item's content column; that indent is the
      // container's, not the code's, so it comes off every line (fences included).
      attach(ind, mkNode(buf.map(l => dropCols(l, ind)).join('\n'), 'code'));
      continue;
    }
    const h = t.match(/^(#{1,6})\s+(.*)$/);       // ATX heading -> a section (nest by level)
    // #1701: a heading indented INSIDE an open list item belongs to that item (our export writes a
    // heading under a bullet that way), so it nests like an item instead of opening a top-level section
    // that would swallow the siblings after it. A heading at the section's own column still sections.
    if (h && base !== null && listStack.length && ind - base > listStack[0].rel) {
      attach(ind, mkNode(`${'#'.repeat(h[1].length)} ${joinBreaks(h[2].trim())}`, `h${h[1].length}`));
      continue;
    }
    if (h) {
      para = null;
      const level = h[1].length;
      while (sections.length > 1 && sections[sections.length - 1].level >= level) sections.pop();
      const node = mkNode(`${'#'.repeat(level)} ${joinBreaks(h[2].trim())}`, `h${level}`);
      sections[sections.length - 1].kids.push(node);
      sections.push({ level, kids: node.children });
      newSection();
      tail = { node, ind };
      continue;
    }
    if (HR_RE.test(t)) { attach(ind, mkNode(t, 'divider')); continue; }   // thematic break -> divider
    const fd = t.match(/^\[\^([^\]]+)\]:\s+(.*)$/);                       // footnote definition
    if (fd) { fnDefs.push({ key: fd[1], text: fd[2].trim() }); para = null; continue; }
    const li = t.match(/^([-*+]|\d+[.)])(?:\s+(.*))?$/);                 // list item (bullet/ordered/task)
    // #1739: a bare marker (the trim ate `- `) is an empty item, but (CommonMark) never interrupts a paragraph
    if (li && (li[2] !== undefined || !para)) {
      const rest = joinBreaks(mdLeadIn(li[2] ?? ''));   // #1701: hard break = the item's next line
      if (HR_RE.test(rest)) attach(ind, mkNode(rest, 'divider'));         // `- ---` is our exported divider
      else if (/^\[[ xX]\](\s|$)/.test(rest)) attach(ind, mkNode(`- ${rest}${rest.length === 3 ? ' ' : ''}`, 'todo'));   // a task keeps its box; #1739 an empty one is `- [ ] `
      else attach(ind, mkNode(rest, /^\d/.test(li[1]) ? 'ol' : 'ul'));
      continue;
    }
    const bq = t.startsWith('> ') || t === '>';
    // #1844: a `>` line straight under a quote point, on its own or its content column, continues it
    // (CommonMark reads consecutive `>` lines as one blockquote; toMarkdown writes one per line)
    if (bq && tail && tail.node.text.startsWith('>') && !tail.noted && (ind === tail.ind || ind === tail.ind + 2)) {
      tail.node.text += '\n' + t.replace(/^> ?/, ''); continue;
    }
    if (bq) { attach(ind, mkNode(t, 'quote')); continue; }   // blockquote
    // #1701: a plain line straight under a point (no blank line) on its content column is that point's
    // continuation, which toMarkdown writes for the note and, last, the [key: value · ...] property line.
    if (tail && ind >= tail.ind + 2) {
      const pm = mdPropsIn(t);   // #1844
      if (pm) { tail.node.props = pm; tail = null; }
      else { tail.node.note = (tail.noted ? tail.node.note + '\n' : '') + mdNoteLineIn(dropCols(lines[i], tail.ind + 2)); tail.noted = true; }   // #1740; #1844 an empty first line counts
      para = null;
      continue;
    }
    if (para) para.text += '\n' + mdNoteLineIn(mdLeadIn(t));            // paragraph: coalesce lines (#1844: the escapes toMarkdown wrote)
    else { const node = mkNode(mdLeadIn(t), 'para'); attach(ind, node); para = node; }
  }

  for (const def of fnDefs) {   // attach each def to EVERY point that references it, so a source cited
    const re = new RegExp('\\[\\^' + def.key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\]');   // more than once
    let found = false;          // stays written at each site (the legacy per-node shape can't reuse one
    (function walk(kids) { for (const n of kids) { if (re.test(n.text)) { (n.footnotes ||= []).push({ key: def.key, text: def.text }); found = true; } walk(n.children); } })(rootKids);   // store id across points, so it duplicates; the manager can dedupe)
    if (!found) skipped.add('footnotes');
  }
  return { points: rootKids, skipped: [...skipped] };
}

// Resolve Obsidian-style [[wikilinks]] against a name->id map (names lowercased, #1265). A plain
// [[Page]] becomes an internal link [[#id|Page]]; [[Page|alias]] -> [[#id|alias]]; an embed ![[Page]]
// -> a live mirror [[#id|]]. An unresolved name stays literal text (no target to point at). A
// [[Page#heading]] links the page; the sub-heading anchor is dropped in v1.
function resolveWikilinks(text, nameToId) {
  return String(text || '').replace(/(!?)\[\[([^\]\n]+)\]\]/g, (whole, bang, inner) => {
    let name = inner, alias = null;
    const pipe = inner.indexOf('|'); if (pipe >= 0) { name = inner.slice(0, pipe); alias = inner.slice(pipe + 1).trim(); }
    const hash = name.indexOf('#'); if (hash >= 0) name = name.slice(0, hash);
    const id = nameToId.get(name.trim().toLowerCase());
    if (!id) return whole;
    return bang ? `[[#${id}|]]` : `[[#${id}|${alias || name.trim()}]]`;
  });
}

// ─── #1296: spreadsheet paste → points with tagged number properties ───
// The data people HAVE is often a table (a budget sheet, a CSA list, a decklist), and the Markdown
// import (#1265) reads TEXT, not columns. Pasting a TSV/CSV lands each row as a
// point under a heading, with each column attached as a {prop key: value}, so the shipped + Total
// door (#1281) totals a number column on the spot — the import bridge and the property wall solved
// in one gesture. Pure + Node-testable; the DOM half is one branch in doImport.

// Normalize a decoded cell value while preserving literal quotes.
// importSplitRows already removed CSV/TSV quoting. Reduce currency, thousands, and percent formats
// to bare numbers ("$3,200.00" → "3200.00", "45%" → "45"). Other text is trimmed.
function importCellValue(v) {
  const s = unguardCsvCell(String(v == null ? '' : v).trim());
  // #1733: the shapes readNumber reads, minus a duration (1:15 stays as written, and reads as hours)
  return readNumber(s) !== null && parseDuration(s) === null ? s.replace(/[^\d.eE-]/g, '') : s;
}
// A header cell → a property key the engine can reference (evalMath idents are [a-z0-9_], and
// sum(key) must resolve). "Unit Cost" → "unit_cost", "Cost ($)" → "cost", "Café" → "cafe". Empty → ''.
// #1845: a header in another script ("Цена") keeps its letters rather than becoming colN; the
// engine cannot sum it by name, but the column keeps the name the sheet gave it.
function importKeyName(h) {
  const s = String(h == null ? '' : h).trim().toLowerCase();
  const folded = s.normalize('NFD').replace(/\p{M}+/gu, '');
  return (/^[\x00-\x7f]*$/.test(folded) ? folded : s).replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_+|_+$/g, '');
}
// #1845: undo csvCell's formula guard, so an exported cell imports as it was written. Only the exact
// shape the guard adds: a quote before = + - @ that does not read as a number.
function unguardCsvCell(s) {
  return /^'[=+\-@]/.test(s) && readNumber(s.slice(1)) === null ? s.slice(1) : s;
}
// Read delimited text into rows, RFC 4180 style (#1700). A cell that OPENS with a quote may hold the
// delimiter, a doubled quote ("" = one ") or a newline, so our own CSV export and Excel's TSV clipboard
// (both quote a multi-line cell) read back as one cell, not two points. Quotes elsewhere are literal
// (5" pipe). Blank lines are dropped. Pure.
function importSplitRows(text, delim) {
  const s = String(text == null ? '' : text).replace(/\r\n?/g, '\n');
  const rows = []; let row = [], cur = '', q = false;
  const cell = () => { row.push(cur.trim()); cur = ''; };
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) { if (ch === '"') { if (s[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"' && !cur.trim()) { cur = ''; q = true; }
    else if (ch === delim) cell();
    else if (ch === '\n') { cell(); rows.push(row); row = []; }
    else cur += ch;
  }
  cell(); rows.push(row);
  return rows.filter(r => r.length > 1 || r[0]);
}
// One delimited line (the first row of it).
// test hook: only tests/test.mjs calls it; the importer splits whole texts with importSplitRows.
function importSplitRow(line, delim) {
  return importSplitRows(line, delim)[0] || [''];
}
// Does this text look like a delimited table? Returns the delimiter ('\t' or ',') or null. Strict on
// purpose: 2+ non-blank lines, 2+ columns, and a column count the FIRST row shares with all but at
// most one other row (a real table is rectangular; prose with commas is not). Tab wins over comma
// (a paste with tabs is unambiguously a sheet). Runs only inside the Import dialog, after the OPML
// sniff and BEFORE Markdown, so a `#`/`-`/`|` Markdown doc (1 column under these delimiters) is untouched.
function sniffDelimited(text) {
  for (const delim of ['\t', ',']) {
    const rows = importSplitRows(text, delim);
    if (rows.length < 2) continue;
    // #1700: two rows of two cells is rectangular by accident for prose ("Dear Bob, thanks for lunch").
    // With one data row, a comma table must not read as sentences: no cell of 3+ words or ending . ! ?
    // A cell that opens with a quote is CSV evidence prose lacks (our own export quotes), so it waives this.
    if (delim === ',' && rows.length === 2 && !/(^|,)\s*"/m.test(String(text)) && rows.flat().some(c => /\S\s+\S+\s+\S/.test(c) || /[.!?]$/.test(c))) continue;
    const counts = rows.map(r => r.length);
    const cols = counts[0];
    if (cols >= 2 && counts.filter(c => c === cols).length >= Math.max(2, rows.length - 1)) return delim;
  }
  return null;
}
// Parse a delimited table into ONE heading subtree: row 1 is the header (its columns name the props),
// each later row becomes a child point whose text is the first column and whose other columns are
// {prop key: value} tokens (promoteLoadedShorthand turns those into real props on insert). Numeric
// columns thus become number properties a + Total / check reads. Returns { points, skipped } to match
// markdownToPoints so it rides the same appendOpmlSubtrees path. delim from sniffDelimited.
function tableToPoints(text, delim) {
  const rows = importSplitRows(text, delim);
  if (rows.length < 2) return { points: [], skipped: [] };
  const ncol = Math.max(...rows.map(r => r.length));   // #1845: a cell past the header is kept, under colN
  const used = new Set();
  const keys = Array.from({ length: ncol }, (_, i) => rows[0][i] || '').map((h, i) => {
    if (i === 0) return null;                                   // column 0 is the point text, not a prop
    let k = importKeyName(h) || ('col' + (i + 1));
    let base = k, n = 2; while (used.has(k)) k = base + '_' + n++;  // de-dupe collided keys
    used.add(k); return k;
  });
  const heading = mkNode('## Imported table', 'h2');
  for (let r = 1; r < rows.length; r++) {
    const cells = rows[r];
    let t = unguardCsvCell((cells[0] || '').trim()) || ('Row ' + r);
    const direct = [];
    for (let c = 1; c < ncol; c++) {
      const v = importCellValue(cells[c] || '');
      if (v === '') continue;
      if (DATE_KEYS.has(keys[c]) && parseDueDate(v) !== null) {
        t += ' {date ' + keys[c] + ': ' + v + '}';
        continue;
      }
      // #1700: a brace in the value would close (x}y) or unbalance the {prop} token, so write the prop
      // the token would have promoted to, through the same propDeclParts gate. A reserved key keeps the token.
      const pd = /[{}]/.test(v) && propDeclParts('prop ' + keys[c] + ': ' + v);
      if (pd) direct.push(pd); else t += ' {prop ' + keys[c] + ': ' + v + '}';
    }
    const pt = mkNode(t, 'ul');
    for (const pd of direct) setProp(pt, pd.key, pd.val);
    heading.children.push(pt);
  }
  return heading.children.length ? { points: [heading], skipped: [] } : { points: [], skipped: [] };
}

// ─── #1310: CSV export, the OUT-seam mirror of the spreadsheet paste (#1296) ───
// A section of
// rows becomes a .csv an accountant or a spreadsheet opens: columns are the properties, one row per
// point, values frozen. The exact inverse of importSplitRow, so an exported file round-trips back
// through the paste importer. Pure string builders, Node-testable.
function csvCell(v) {
  let s = String(v == null ? '' : v);
  // #1699: OWASP CSV injection guard. A cell a spreadsheet would read as a formula gets a leading ',
  // so a shared document's `=HYPERLINK(...)` title stays text. A plain number (-5, +3) is left alone.
  if (/^[=+\-@\t\r]/.test(s) && readNumber(s) === null) s = "'" + s;   // #1733: a number is one as the app reads it
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;   // quote + double-up, like sheet CSV
}
function rowsToCsv(rows) {
  return (rows || []).map(r => (r || []).map(csvCell).join(',')).join('\r\n');   // CRLF: the convention Excel expects
}
// A point's child rows → [headerRow, ...dataRows], or null when there is no table to export (fewer than
// two rows, or no properties). Columns are the UNION of every data property key (dataPropKeys) across the rows (so a row
// missing one gets an empty cell), preceded by a `name` column holding each point's title cleaned of
// pills, props and markdown markers. Row order is document order; column order is first-seen.
function sectionToCsvRows(node, states) {
  const kids = ((node && node.children) || []).filter(c => c && typeof c.text === 'string');
  if (kids.length < 2) return null;
  const keys = [], seen = new Set();
  for (const c of kids) for (const key of dataPropKeys(c)) {   // #1671: skip app bookkeeping (created/edited/check), as the row shape does
    const k = key.trim(); const lk = k.toLowerCase();
    if (k && !seen.has(lk)) { seen.add(lk); keys.push(k); }
  }
  if (!keys.length) return null;
  const rows = [['name', ...keys]];
  for (const c of kids) {
    const val = k => {
      const p = (c.props || []).find(x => (x.key || '').trim().toLowerCase() === k.toLowerCase());
      if (!p) return '';
      const ev = propFormulaValue(k, p.val, rowPropVars(c));   // #1317/#1656/#1699: freeze a formula to its value, as the chip shows it
      return ev !== null ? String(ev) : p.val;
    };
    rows.push([auditTitle(c.text), ...keys.map(val)]);
  }
  return rows;
}

// Import a set of Markdown files (a "vault") into ONE document (#1265). Each file becomes a
// top-level section (its own leading `# H1`, or a `# <filename>` wrapper), and [[wikilinks]] between
// the files resolve to internal links / mirrors, so a note wiki comes in with its cross-references
// live. Names map by BOTH filename and leading-heading text (Obsidian resolves either). Pure +
// Node-testable. files = [{ name, text }]. Returns { points, skipped }. The sections keep their fresh
// mkNode ids, so the Import door appends them with noClone (a per-clone id remap would break the
// cross-section links this just wired).
function markdownVaultToPoints(files) {
  const skipped = new Set();
  const sections = [];
  const nameToId = new Map();
  for (const f of (files || [])) {
    const base = String(f.name || '').replace(/^.*[/\\]/, '').replace(/\.(md|markdown)$/i, '');
    const parsed = markdownToPoints(String(f.text || ''));
    parsed.skipped.forEach(x => skipped.add(x));
    let section;
    if (parsed.points.length === 1 && parsed.points[0].type === 'h1') section = parsed.points[0];
    else { section = mkNode('# ' + base, 'h1'); section.children = parsed.points; }
    sections.push(section);
    if (base) nameToId.set(base.toLowerCase(), section.id);
    const htitle = /^h[1-6]$/.test(section.type) ? section.text.replace(/^#{1,6}\s+/, '').trim().toLowerCase() : '';
    if (htitle) nameToId.set(htitle, section.id);
  }
  (function walk(kids) { for (const n of kids) { if (n.text) n.text = resolveWikilinks(n.text, nameToId); walk(n.children); } })(sections);
  return { points: sections, skipped: [...skipped] };
}

// ─── #1265: BibTeX (.bib) → citations in the document footnote store ───
// Sources live in a reference manager, and citing one here should not mean retyping it. Same rule as the
// Markdown and spreadsheet bridges — import a FORMAT, never a product: one `.bib` parser serves Zotero,
// Mendeley, JabRef, EndNote and BibLaTeX alike, and there is no vendor button anywhere in the app.
// NOT a reference manager: no bibliography generation, no citation styles, no live sync. Each entry
// lands as a point carrying a [^key] marker whose footnote holds the citation, so the shipped footnote
// store, the Footnotes manager and every export already render it — no new syntax, no new surface.

// Symbol and letter accents, as COMBINING marks: `\"o` → o + U+0308, NFC-normalized to `ö` at the end
// of bibFieldText. A map beats a precomposed table because it covers every base letter for free.
const LATEX_ACCENT = { '"': '\u0308', "'": '\u0301', '`': '\u0300', '^': '\u0302', '~': '\u0303', '=': '\u0304', '.': '\u0307', c: '\u0327', v: '\u030C', u: '\u0306', H: '\u030B' };

// Translate the LaTeX a .bib file uses to SPELL a name into the characters it means. Split out from
// bibFieldText so bibDropsLatex can ask "is anything left that we can only drop?" — the toast must not
// cry "simplified" over a `\"o` we rendered exactly right.
// The letter accents (\c \v \u \H) require a brace or a space before their base letter, or `\citep{X}`
// would parse as a cedilla on `i` and eat the command name.
function bibTranslateLatex(s) {
  return String(s == null ? '' : s)
    .replace(/\\(["'`^~=.])\s*\{?([A-Za-z])\}?/g, (_, a, ch) => ch + (LATEX_ACCENT[a] || ''))
    .replace(/\\([cvuH])(?:\{([A-Za-z])\}|\s+([A-Za-z])\b)/g, (_, a, b, c) => (b || c) + (LATEX_ACCENT[a] || ''))
    .replace(/\\ss\b/g, 'ß')
    .replace(/\\([oOlL])\b/g, (_, c) => ({ o: 'ø', O: 'Ø', l: 'ł', L: 'Ł' })[c]);
}
// A field value as readable text: accents translated, escaped punctuation unescaped, any REMAINING
// command dropped (its braced argument survives — `\emph{Origins}` → `Origins`), capitalization braces
// removed, `~` (a BibTeX non-breaking space) back to a space. Escaped braces are parked on sentinels
// first so the capitalization-brace sweep cannot eat a brace the author asked for literally.
function bibFieldText(raw) {
  return bibTranslateLatex(raw)
    .replace(/\\\{/g, '\u0001').replace(/\\\}/g, '\u0002')
    .replace(/\\([&%$_#])/g, '$1')
    .replace(/\\[A-Za-z]+\s*/g, '')
    .replace(/[{}]/g, '')
    .replace(/\u0001/g, '{').replace(/\u0002/g, '}')
    .replace(/~/g, ' ')
    .replace(/\s+/g, ' ').trim().normalize('NFC');
}
// Did cleaning this value have to DROP a command, rather than translate one? Drives the "simplified"
// note, so an import that lost nothing says nothing (P4: no crying wolf).
function bibDropsLatex(raw) { return /\\[A-Za-z]+/.test(bibTranslateLatex(raw)); }

// `author`/`editor` → one name per entry. Splits on ` and ` at brace depth 0, so a braced corporate
// name ({Smith and Sons}) stays one author. Names keep their written surname-first form: reordering
// them would be a citation STYLE, which this importer deliberately does not have.
function bibAuthorNames(raw) {
  const s = String(raw == null ? '' : raw);
  const parts = []; let depth = 0, start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '{') depth++;
    else if (c === '}') depth--;
    else if (!depth && i > 0 && (c === 'a' || c === 'A') && /^\sand\s/i.test(s.slice(i - 1, i + 4))) {
      parts.push(s.slice(start, i - 1)); start = i + 4; i += 3;
    }
  }
  parts.push(s.slice(start));
  return parts.map(bibFieldText).filter(Boolean);
}
// The publication year: `year` when it is one, else the first 4-digit run in BibLaTeX's `date`.
function bibYear(fields) {
  const f = fields || {};
  const y = bibFieldText(f.year || '');
  if (/^\d{4}$/.test(y)) return y;
  const m = /\b(\d{4})\b/.exec(y) || /\b(\d{4})\b/.exec(bibFieldText(f.date || ''));
  return m ? m[1] : '';
}
// One entry → one neutral citation line. Deliberately style-free (no APA/MLA/Chicago switch): the
// pieces the entry HAS, in a fixed order, so nothing is invented and nothing is dropped.
function bibCitation(entry) {
  const f = (entry && entry.fields) || {};
  const get = (k) => bibFieldText(f[k] || '');
  const authors = bibAuthorNames(f.author || f.editor || '').join('; ');
  const title = get('title') || get('booktitle');
  const container = [get('journal'), get('journaltitle'), get('booktitle'), get('publisher'), get('school'), get('institution'), get('howpublished')].find(x => x && x !== title) || '';
  const doi = get('doi'), url = get('url');
  const bits = [];
  if (authors) bits.push(authors);
  if (title) bits.push(title);
  const tail = [container, bibYear(f)].filter(Boolean).join(', ');
  if (tail) bits.push(tail);
  if (doi) bits.push('doi:' + doi.replace(/^https?:\/\/(dx\.)?doi\.org\//i, ''));
  else if (url) bits.push(url);
  return bits.length ? bits.join('. ') + '.' : '';
}

// Does this text look like a BibTeX database? True only when the first non-blank, non-comment content
// OPENS an entry. This MUST be sniffed before sniffDelimited: a one-field-per-line .bib is rectangular
// under a comma split, so the spreadsheet sniff would claim it and land every citation as a table row.
function sniffBibtex(text) {
  const s = String(text == null ? '' : text).replace(/\r\n?/g, '\n');
  let i = 0;
  while (i < s.length) {
    if (/\s/.test(s[i])) { i++; continue; }
    if (s[i] === '%') { const nl = s.indexOf('\n', i); if (nl < 0) return false; i = nl + 1; continue; }
    break;
  }
  return /^@[A-Za-z]+\s*[{(]/.test(s.slice(i, i + 40));
}
// Parse a BibTeX/BibLaTeX database into entries. A brace-aware SCANNER, not a regex: values nest braces
// ({The {DNA} Study}), quoted values may contain braces, and `#` concatenates — none of which a regex
// can balance. Unterminated input takes the rest of the file rather than throwing. @string/@preamble
// macros and @comment blocks are recorded BY NAME in `skipped` so the toast can say what was passed
// over. Returns { entries: [{type, key, fields}], skipped }. Pure + Node-testable.
function parseBibtex(text) {
  const s = String(text == null ? '' : text).replace(/\r\n?/g, '\n');
  const entries = [], skipped = new Set();
  let i = 0;
  const ws = () => { while (i < s.length && /\s/.test(s[i])) i++; };
  // read a balanced run starting AT its opener; returns the inner text and leaves i past the closer
  const group = (open, close) => {
    let depth = 0; const start = i + 1;
    for (; i < s.length; i++) {
      const c = s[i];
      if (c === '\\') { i++; continue; }
      if (c === open) depth++;
      else if (c === close) { depth--; if (!depth) { const inner = s.slice(start, i); i++; return inner; } }
    }
    return s.slice(start);
  };
  while (i < s.length) {
    const at = s.indexOf('@', i);
    if (at < 0) break;
    i = at + 1;
    const m = /^[A-Za-z]+/.exec(s.slice(i, i + 40));
    if (!m) continue;
    const type = m[0].toLowerCase();
    i += m[0].length;
    ws();
    if (s[i] !== '{' && s[i] !== '(') continue;
    const body = group(s[i], s[i] === '{' ? '}' : ')');
    if (type === 'string' || type === 'preamble') { skipped.add('BibTeX macros'); continue; }
    if (type === 'comment') { skipped.add('comment blocks'); continue; }
    const parsed = parseBibEntryBody(body);
    if (parsed && (parsed.key || Object.keys(parsed.fields).length)) entries.push({ type, key: parsed.key, fields: parsed.fields });
  }
  return { entries, skipped: [...skipped] };
}
// One entry's inside: `key, field = value, field = value`. Split out from parseBibtex so the field
// grammar (braced / quoted / bare, `#`-concatenated) is pinnable on its own.
function parseBibEntryBody(body) {
  const s = String(body == null ? '' : body);
  let i = 0;
  const ws = () => { while (i < s.length && /\s/.test(s[i])) i++; };
  const braced = () => {
    let depth = 0; const start = i + 1;
    for (; i < s.length; i++) {
      const c = s[i];
      if (c === '\\') { i++; continue; }
      if (c === '{') depth++;
      else if (c === '}') { depth--; if (!depth) { const inner = s.slice(start, i); i++; return inner; } }
    }
    return s.slice(start);
  };
  const quoted = () => {
    let depth = 0; const start = ++i;
    for (; i < s.length; i++) {
      const c = s[i];
      if (c === '\\') { i++; continue; }
      if (c === '{') depth++;
      else if (c === '}') depth--;
      else if (c === '"' && !depth) { const inner = s.slice(start, i); i++; return inner; }
    }
    return s.slice(start);
  };
  const value = () => {
    const parts = [];
    for (;;) {
      ws();
      if (s[i] === '{') parts.push(braced());
      else if (s[i] === '"') parts.push(quoted());
      else { const bs = i; while (i < s.length && !/[,\s#]/.test(s[i])) i++; parts.push(s.slice(bs, i)); }
      ws();
      if (s[i] === '#') { i++; continue; }   // BibTeX string concatenation
      break;
    }
    return parts.join('');
  };
  ws();
  const ks = i;
  while (i < s.length && s[i] !== ',') i++;
  const key = s.slice(ks, i).trim();
  const fields = {};
  while (i < s.length) {
    ws();
    if (s[i] === ',') { i++; continue; }
    if (i >= s.length) break;
    const ns = i;
    while (i < s.length && /[A-Za-z0-9_:+-]/.test(s[i])) i++;
    const name = s.slice(ns, i).toLowerCase();
    ws();
    if (s[i] !== '=') { if (i === ns) i++; continue; }   // junk between fields: step one and resync
    i++;
    const v = value();
    if (name) fields[name] = v;
  }
  return { key, fields };
}
// A .bib file → ONE heading subtree, each entry a point whose [^key] footnote holds its citation.
// Returns { points, skipped } to match markdownToPoints and tableToPoints, so it rides the same
// appendOpmlSubtrees path — clone, promote, ONE undo, and the footnote lift that remaps every [^key]
// into this document's store. The cite key rides along as a {prop cite: …}: that is the identity that
// has to survive the trip (it is what the reference manager calls this source), and as a property it
// is also filterable, while {prop year: …} makes a reading list sortable by year.
function bibToPoints(text) {
  const parsed = parseBibtex(text);
  const skipped = new Set(parsed.skipped);
  const heading = mkNode('## Imported references', 'h2');
  const used = new Set();
  for (const e of parsed.entries) {
    const cite = bibCitation(e);
    if (!cite) continue;
    const f = e.fields || {};
    if (Object.keys(f).some(k => bibDropsLatex(f[k]))) skipped.add('LaTeX commands');
    const title = bibFieldText(f.title || '') || e.key || 'Untitled reference';
    // The marker key has to be something a marker can HOLD: getFnRefs stops at the first `]` and the
    // store lift splits on the literal `[^key]`, so anything else is remapped. The ORIGINAL cite key
    // is never touched — it goes in the property, where it stays legible and searchable.
    let mk = (e.key || 'ref').replace(/[^A-Za-z0-9_.:-]/g, '_') || 'ref';
    const stem = mk; let n = 2;
    while (used.has(mk)) mk = stem + '_' + n++;   // two entries sharing a cite key would share a footnote
    used.add(mk);
    let t = `${title} [^${mk}]`;
    if (e.key) t += ` {prop cite: ${e.key}}`;
    const yr = bibYear(f);
    if (yr) t += ` {prop year: ${yr}}`;
    const node = mkNode(t, 'ul');
    // #1244: `stable` so the lift KEEPS this key as the store id. That is what makes an imported
    // bibliography citable: the marker stays [^ives2019], so writing that on any claim resolves to
    // this citation instead of minting an empty footnote next to it.
    node.footnotes = [{ key: mk, text: cite, stable: true }];
    heading.children.push(node);
  }
  return heading.children.length ? { points: [heading], skipped: [...skipped] } : { points: [], skipped: [...skipped] };
}

// ─── #1282: read-only shareable web page ───
// A STATIC page: every pill frozen to its shown value (the flattenArtifacts the Markdown export uses),
// a check shown as its verdict, no script. Pure string builders, except readonlyThemeCss.
function checkVerdictHtml(v) {
  if (v === 'pass')  return ' <span class="ro-chk ro-pass" title="check passes">✓</span>';
  if (v === 'fail')  return ' <span class="ro-chk ro-fail" title="check fails">✗</span>';
  if (v === 'error') return ' <span class="ro-chk ro-err" title="check cannot be evaluated">⚠</span>';
  return '';
}
// Nothing on the page can be pressed: the app's markup, minus its controls and what they would say.
function readonlyStatic(html) {
  return html.replace(/<button\b[\s\S]*?<\/button>|<span class="md-task-pad"[^>]*><\/span>/g, '')
    .replace(/<[a-z][^>]*>/g, (tag) => {
      if (tag.startsWith('<span class="brace-attempt')) return '<span>';
      if (tag.includes(' role="button"')) tag = tag.replace(/ (?:role|title|aria-label|aria-expanded)="[^"]*"/g, '');
      if (tag.startsWith('<input ')) tag = tag.replace('<input ', '<input disabled ');
      if (tag.startsWith('<a href="#')) tag = tag.replace(' target="_blank" rel="noopener"', '');
      return tag.replace(/ (?:contenteditable|tabindex|data-(?!color=|agg=)[a-z0-9-]+)="[^"]*"/g, '');
    });
}
// A base as the app draws it: roles, number formats, alignment and footer. Dates stay as written,
// because "3d overdue" stops being true the day after the page is saved.
function baseReadonlyHtml(node, varMap, link) {
  const model = mtModelRead(node), tblfm = extractTblfm(node.text), last = mtLastDataRow(node, model);
  const kinds = mtColRoles(node) || [], roles = kinds.map(r => r === 'date' ? null : r);
  const cls = model.aligns.map((a, c) => ({ center: ' mt-a-center', right: ' mt-a-right' })[effectiveAlign(a, roles[c], colIsNumeric(model.rows, c, last))] || (kinds[c] === 'date' ? ' ro-date' : ''));
  const cell = (r, c) => mtCellHtml(node, link(flattenArtifacts(model.rows[r][c] || '', node, varMap)), c, roles);
  let h = '<div class="md-table-static"><div class="mt-scroll"><table class="md-table"><tr>';
  cls.forEach((k, c) => { h += `<th class="mt-cell mt-headcell${k}">${cell(0, c)}</th>`; });
  h += '</tr>';
  for (let r = 1; r < model.rows.length; r++) {
    h += r > last ? '<tr class="mt-total-row">' : '<tr>';
    cls.forEach((k, c) => {
      const agg = r > last ? aggKindLabel(mtColAggKind(tblfm, c + 1)) : '';
      h += `<td class="mt-cell${k}${agg ? ` mt-total-cell" data-agg="${escQ(agg)}` : ''}">${cell(r, c)}</td>`;
    });
    h += '</tr>';
  }
  return h + '</table></div></div>';
}
// Siblings, with each run of bullets or numbers as one real list. Numbers count past whatever interrupts them.
function readonlyPoints(nodes, varMap, hide) {
  let out = '', open = '', n = 0;
  for (const c of nodes || []) {
    if (c.noexport) continue;
    const type = deriveTypeFromText(c.text) || c.type || 'ul';
    const want = type === 'ul' || type === 'ol' ? type : '';
    if (want !== open) {
      if (open) out += `</${open}>`;
      if (want) out += want === 'ol' && n ? `<ol class="ro-list" start="${n + 1}">` : `<${want} class="ro-list">`;
      open = want;
    }
    if (want === 'ol') n++;
    out += nodeToReadonlyHtml(c, varMap, hide, want ? 'li' : 'div');
  }
  return open ? out + `</${open}>` : out;
}
function nodeToReadonlyHtml(node, varMap, hide, el = 'div') {
  if (!node || node.noexport) return '';
  const type = deriveTypeFromText(node.text) || node.type || 'ul';
  // The Markdown export's two steps (pills → values, wiki-links → [label](#id)), then mdToHtml.
  // frozenTokenText gives the result without its recipe for a `para`, so every type is viewed as one.
  const proseView = node.type === 'para' ? node : { ...node, type: 'para' };
  // Only a point that is on this page can be linked to; any other target is just its words.
  const roLink = (t, d, id) => (!d || d === (root.docId || '')) && nodeById(id) && !hide?.has(id) ? mdLinkOut(t, id, '') : t;
  const link = (t) => stripUnwrittenFnRefs(linkText(t, 0, roLink, undefined, hide), root.footnotes);
  const flat = link(flattenArtifacts(type === 'ol' ? textForDisplay(node) : node.text, proseView, varMap, true));
  // #1493: the app's own reader, so the page and the screen agree on where the code starts.
  let inner;
  if (type === 'code') {
    const cb = codeBlockSource(node);
    inner = '<pre class="ro-code"><code' + (cb.lang ? ' class="language-' + escQ(cb.lang) + '"' : '') + '>'
          + mdToHtml(cb.body, true) + '</code></pre>';
  } else if (type === 'base') inner = baseReadonlyHtml(node, varMap, link);
  else {
    const { keyword, priority, body } = parseTodo(flat);
    inner = keyword ? todoLineHtml(keyword, priority, body) : mdToHtml(flat, false);
  }
  const chk = checkExprOf(node);
  if (chk) inner = inner.replace(/(<\/h[1-6]>)?$/, checkVerdictHtml(evalCheck(node, varMap)) + '$1');   // beside a heading's words, not under them
  if (node.note) inner += '<div class="node-note">' + mdToHtml(link(node.note)) + '</div>';
  const props = (node.props || []).filter(p => { const k = (p.key || '').trim().toLowerCase(); return k !== CHECK_KEY && !TIMESTAMP_KEYS.has(k); });
  if (props.length) inner += '<div class="props-area">' + props.map(p => `<span class="prop-chip"><span class="prop-key">${escHtml(p.key)}</span><span class="prop-val">${mdInline(link(String(p.val ?? '')))}</span></span>`).join(' ') + '</div>';
  let kids = readonlyPoints(node.children, varMap, hide);
  if (kids) kids = '<div class="ro-kids">' + kids + '</div>';
  return `<${el} class="ro-pt nt-${type}" id="${escQ(node.id)}">` + readonlyStatic(inner) + kids + `</${el}>`;
}
// The markers become links to the notes under the page, and each note links back to its first marker.
function readonlyFootnotes(body, rootNode) {
  const order = footnoteOrder(rootNode), used = new Set();
  const text = body.replace(/<sup class="fn-ref">\[(\d+)\]<\/sup>/g, (_, n) => {
    const first = !used.has(n); used.add(n);
    return `<sup class="fn-ref"${first ? ` id="ref-${n}"` : ''}><a href="#note-${n}" aria-label="Footnote ${n}">${n}</a></sup>`;
  });
  let notes = '';
  for (const [id, n] of order) {
    const fn = used.has(String(n)) && (rootNode.footnotes || []).find(f => f.id === id);
    if (fn) notes += `<li id="note-${n}" value="${n}">${readonlyStatic(mdToHtml(linkText(fn.text, 0, undefined, undefined, noexportIds(root))))} <a href="#ref-${n}" aria-label="Back to the text">↩</a></li>`;
  }
  return notes ? text + '<ol class="ro-notes">' + notes + '</ol>' : text;
}
// A page title: the first heading point's cleaned text, else a neutral fallback (there is no doc-name
// primitive; the first H is what a reader sees at the top anyway). Pure.
function readonlyDocTitle(rootNode) {
  for (const n of (rootNode?.children || [])) if (/^h[1-6]$/.test(deriveTypeFromText(n.text) || '')) return auditTitle(n.text);
  return 'Shared document';
}
// Only the page's own layout. Type, colour, tables and every inline mark come from the app's
// stylesheet (readonlyThemeCss), so a restyle there reaches the page without a second copy here.
const RO_EXPORT_CSS =
  'body{margin:0;padding:0;min-height:0}' +
  '.ro-doc{max-width:720px;margin:0 auto;padding:48px 24px 24px}.ro-doc>.ro-pt:first-child{padding-top:0}' +
  '.ro-list{padding-left:var(--ind)}ul.ro-list{list-style:disc}li.ro-pt::marker{color:var(--bullet);font-variant-numeric:tabular-nums}' +
  '.ro-pt{margin:4px 0}.ro-list+.ro-pt,.ro-pt+.ro-list{margin-top:12px}.ro-pt>.md-h{margin:0 0 4px}.nt-para>.ro-kids,.nt-todo>.ro-kids,.nt-quote>.ro-kids{margin-left:var(--ind)}' +
  '.ro-code{font-family:var(--mono);font-size:var(--em-sm);line-height:1.5;margin:8px 0;padding:10px 16px;background:var(--cbg);border:1px solid var(--bdr);border-radius:var(--r-md);overflow-x:auto;white-space:pre}' +
  '.ro-code code{background:none;padding:0;font-size:inherit}' +
  '.ro-doc a[href]:hover{text-decoration:underline}.ro-doc :target{background:var(--hl)}' +
  '.md-table-static{margin:8px 0}.ro-doc .mt-total-row>*{border-top:1px solid var(--bdr-ui);border-bottom:0}' +
  '.ro-doc :is(.hashtag,.prop-chip,.todo-state,.todo-prio,.fn-ref,.md-task-check,.node-note){cursor:auto;user-select:auto}' +
  '.ro-doc :is(.node-note,.props-area){padding-inline:0}.ro-date{white-space:nowrap}' +
  '@media(max-width:560px){.ro-doc .mt-cell:first-child{min-width:132px}}' +
  '.ro-chk{font-weight:700}.ro-pass{color:var(--ok)}.ro-fail{color:var(--bad)}.ro-err{color:var(--warn)}.ro-empty{color:var(--muted)}' +
  '.ro-notes{margin-top:32px;padding:12px 0 0 var(--ind);border-top:1px solid var(--bdr);font-size:var(--em-md);color:var(--muted)}' +
  '.ro-foot{max-width:720px;margin:0 auto;padding:12px 24px 32px;color:var(--muted);font-size:var(--fs-sm)}' +
  '@page{margin:18mm 16mm}@media print{.ro-doc,.ro-foot{max-width:none;padding-inline:0}tr,blockquote,pre{break-inside:avoid}.md-h{break-after:avoid}}';
// The app's own rules, fonts and palette, cut down to what `body` uses. The dark palette is for
// screens only, so paper gets dark ink; the reader's setting picks the theme, not the author's.
function readonlyThemeCss(body) {
  const page = new DOMParser().parseFromString('<main class="ro-doc node-content">' + body + '</main>', 'text/html');
  const pick = (rules) => {
    let css = '';
    for (const r of rules) {
      if (r instanceof CSSFontFaceRule) css += r.cssText;
      else if (r instanceof CSSMediaRule) {
        const inner = /print/.test(r.conditionText) ? '' : pick(r.cssRules);
        if (inner) css += '@media ' + (/scheme/.test(r.conditionText) ? 'screen and ' : '') + r.conditionText + '{' + inner + '}';
      } else if (r instanceof CSSStyleRule) {
        // a pseudo-element is never matched, so test what it hangs from
        try { if (page.querySelector(r.selectorText.replace(/(^|[\s,>+~(])::[\w-]+/g, '$1*').replace(/::[\w-]+/g, ''))) css += r.cssText; } catch (_) { /* a selector only the live app can hold */ }
      }
    }
    return css;
  };
  const accent = ACCENT_PRESETS.find(p => p.id === accentId) || ACCENT_PRESETS[0];
  return pick(document.querySelector('style:not([id])').sheet.cssRules) +
    `:root{--acc:${accent.light}}@media screen and (prefers-color-scheme:dark){:root{--acc:${accent.dark}}}`;
}
// #1890: the shared page opens OUTSIDE the app, where the app's CSP does not reach. Its own policy
// runs no script even if an escape is ever missed, and loads web images only when the document opted in (#1325).
function readonlyExportCsp(allowWebImages) {
  return "default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data: blob:" + (allowWebImages ? ' https:' : '') + "; base-uri 'none'; form-action 'none'";
}
function docToReadonlyHtml(rootNode, themeCss = () => '') {
  const varMap = collectVars(rootNode);
  const title = escHtml(readonlyDocTitle(rootNode));
  const hide = noexportIds(root);   // #1698: a link to an excluded point never prints its title (live root, as in toMarkdown)
  const body = readonlyFootnotes(readonlyPoints(rootNode?.children, varMap, hide), rootNode);
  return '<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8">' +
    '<meta http-equiv="Content-Security-Policy" content="' + readonlyExportCsp(!!rootNode?.allowWebImages) + '">' +
    '<meta name="referrer" content="no-referrer">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<title>' + title + '</title><style>' + themeCss(body) + RO_EXPORT_CSS + '</style></head>' +
    '<body><main class="ro-doc node-content">' + (body || '<p class="ro-empty">This document has no points to share.</p>') + '</main>' +
    '<footer class="ro-foot">A read-only copy shared from Pointliner. Numbers, rolls and checks show the values they had when it was saved.</footer></body></html>';
}

// Plain-text export: tab-indented hierarchy, markdown emphasis stripped.
function toPlainText(rootNode) {
  const varMap = collectVars();
  const out = [];
  const fnStore = (rootNode && rootNode.footnotes) || [];   // Phase A: doc-level footnote store
  const fnOrder = footnoteOrder(rootNode);                  // id -> document-order number
  const fnEmitted = new Set();                              // a reused footnote defines once, at first reference
  const hide = noexportIds(root);                           // #1698: the live root, as in toMarkdown
  const lt = (str) => linkText(str, 0, undefined, undefined, hide);
  function emit(node, depth) {
    if (node.noexport) return;   // #954: exclude-from-export skips the point and its subtree
    const indent = '\t'.repeat(depth);
    if (node.type === 'base') {
      renumberFnMarkers(stripUnwrittenFnRefs(stripInlineMd(lt(flattenArtifacts(baseExportText(node), node, varMap))), fnStore), fnOrder).split('\n').forEach(l => out.push(indent + l)); // #806; UXP-237; Phase A: store + numbers
    } else if (node.type === 'divider') {
      out.push(`${indent}----------`);
      const dlabel = stripInlineMd(lt(textForDisplay(node)));
      if (dlabel) out.push(`${indent}${dlabel.replace(/\n/g, ' ')}`);
    } else {
      // To-dos: use the raw text (it carries the marker/keyword); reduce a leading
      // `- [ ]` list marker to the bare `[ ]` box, matching the old plain-text shape.
      // UXP-237: both toPlainText branches strip unwritten markers (a base point takes the branch above).
      let body = renumberFnMarkers(stripUnwrittenFnRefs(stripInlineMd(lt(flattenArtifacts(node.type === 'todo' ? node.text : textForDisplay(node), node, varMap, true))), fnStore), fnOrder); // #806: links → titles; #925f: para pills → result-only; Phase A: store + numbers
      if (node.type === 'todo') body = body.replace(TASK_KEEP_RE, '$1 ');
      const lines = body.split('\n');
      out.push(`${indent}${lines[0]}`);
      for (let i = 1; i < lines.length; i++) out.push(`${indent}\t${lines[i]}`);
    }
    // the point's note: continuation lines indented under the item
    // These four sinks take the link chain too, or a link written in a note, a property, a
    // divider label or a footnote ships as a literal [[#id]] to the reader (#1111).
    if (node.note) lt(node.note).split('\n').forEach(l => out.push(`${indent}\t${l}`));
    // per-node properties as a single continuation line
    const exProps = (node.props || []).filter(p => !TIMESTAMP_KEYS.has((p.key || '').trim().toLowerCase())); // #813
    if (exProps.length) out.push(`${indent}\t[${exProps.map(p => `${p.key}: ${lt(p.val)}`).join(' · ')}]`);
    // footnote text in reference order, indented under the node; Phase A: doc store, defined once
    getFnRefs(node.text).forEach(id => {
      if (fnEmitted.has(id)) return;
      const fn = fnStore.find(f => f.id === id);
      if (fn && fn.text.trim()) { fnEmitted.add(id); out.push(`${indent}\t[^${fnOrder.get(id)}] ${stripInlineMd(lt(fn.text)).replace(/\n+/g, ' ').trim()}`); }
    });
    for (const c of node.children) emit(c, depth + 1);
  }
  for (const c of rootNode.children) emit(c, 0);
  return out.join('\n') + '\n';
}

// `nameOverride` (without extension) lets a partial export (a point / selection) name
// the file after the content rather than the whole document. The full-document exports
// pass nothing and keep naming after the document.
function downloadText(content, ext, mime, nameOverride) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const base = nameOverride || (fileName === 'unsaved' ? 'outline' : fileName.replace(/\.opml$/i, ''));
  a.download = base + ext;
  a.click(); URL.revokeObjectURL(url);
  return a.download;
}
// P4: every export reports success, like the self-contained HTML export.
// "Exported a copy" (not "Saved") because these are one-way snapshots, not the live file.
// UXP-237: the export DROPS markers for footnotes that were never written, so it says how many.
// Removing them silently would trade one P4 failure (bracket junk in the file) for another (a
// change to your prose you were never told about). Empty string when nothing was dropped, so the
// common export flashes just the plain message.
// #1111: `flat` is set by the plain-text door, the one format that still dissolves links, so the
// sentence is only ever claimed by the export that actually does it. Markdown keeps its links
// and says nothing extra.
// `findNode` is threaded only so the mirror count is TESTABLE DOM-free (#1142) -- countMirrorRefs
// resolves a link target, and nodeById reads the live index, which does not exist in plain Node. Both
// app call sites omit it and get the real index.
function exportedNote(rootNode, flat, findNode) {
  const parts = [];
  const n = countUnwrittenFnRefs(rootNode);
  if (n) parts.push(`${n} unwritten footnote${n === 1 ? '' : 's'} dropped.`);
  const l = flat ? countExportLinks(rootNode) : 0;
  if (l) parts.push(`${l} link${l === 1 ? '' : 's'} flattened to plain words. Export Markdown or Web page to keep them.`);
  // #1142: BOTH text exports, unlike the link sentence above. A mirror flattens to its target's title
  // in markdown exactly as it does in plain text (markdown keeps the link LAYER, #1111, not the
  // transcluded rows), so this is not `flat`-gated. The Web page export is unaffected: it round-trips the token
  // and re-transcludes live, which is why that is the format named as keeping everything.
  const mr = countMirrorRefs(rootNode, findNode);
  if (mr) parts.push(`${mr} mirrored section${mr === 1 ? '' : 's'} exported as a title line, not the rows. Export Web page to keep them.`);
  // the leading period closes the file name: without it the toast runs on as
  // `Exported a copy: “notes.md” 2 unwritten footnotes dropped.`
  return parts.length ? '. ' + parts.join(' ') : '';
}
function exportMarkdown() { const n = downloadText(withFoldedActive(() => toMarkdown(root)), '.md', 'text/markdown'); flashHint('Exported a copy: “' + n + '”' + exportedNote(root)); }
function exportPlainText() { const n = downloadText(withFoldedActive(() => toPlainText(root)), '.txt', 'text/plain'); flashHint('Exported a copy: “' + n + '”' + exportedNote(root, true)); }
// #1282: the read-only shareable page. Frozen like the .md/.txt exports (values, not the live app), so
// exportedNote's frozen-copy wording applies; a client opens it in any browser with no Pointliner.
function exportReadonlyHtml() { const n = downloadText(withFoldedActive(() => docToReadonlyHtml(root, readonlyThemeCss)), '.html', 'text/html'); flashHint('Saved a read-only page anyone can open in a browser: “' + n + '”' + exportedNote(root)); }
// #1310: export a section's rows as a .csv an accountant or spreadsheet opens (the OUT mirror of paste).
function exportSectionCsv(nodeId) {
  const node = nodeById(nodeId); if (!node) return;
  const rows = sectionToCsvRows(node, knownStates(root));
  if (!rows) { flashHint('No table to export here. This point needs at least two rows that carry properties.'); return; }
  const n = downloadText(rowsToCsv(rows), '.csv', 'text/csv');
  flashHint(`Exported ${ptsLabel(rows.length - 1)} as a spreadsheet: “${n}”.`);
}

// Export a point (or a set of selected points) to Markdown. Reuses toMarkdown by wrapping
// the nodes in a throwaway root, so a point exports as itself + its subtree, and pills
// freeze to their current values exactly like the full-document .md export. The file is
// named after the first point's text (a bare, sanitized name), so a single point exports
// as e.g. "session-prep.md".
function exportNodesToMarkdown(nodes) {
  if (!nodes || !nodes.length) return;
  const md = withFoldedActive(() => toMarkdown({ children: nodes }));
  // Name the file after the first point's first line, with any leading markdown block
  // marker stripped (a heading's `#`, a to-do's `- [ ]`, a quote's `>`, an ordinal), so a
  // heading point exports as "session-prep.md", not "# Session Prep.md".
  const first = (textForDisplay(nodes[0]) || '').split('\n')[0]
    .replace(/^\s*(#{1,6}\s+|>\s+|-\s+\[[ xX]\]\s+|[-*]\s+|\d+\.\s+)/, '').trim();
  const base = first ? toFileName(first).replace(/\.opml$/i, '') : 'points';
  const n = downloadText(md, '.md', 'text/markdown', base);
  // UXP-237: scoped to the exported subtree, not the whole document — this door exports a selection
  flashHint('Exported a copy: “' + n + '”' + exportedNote({ children: nodes }));
}

// ─── self-contained HTML export (C1) ─────────────────────────────────────────
// One file that IS the document AND the app: a copy of this whole page with the
// current outline inlined as OPML in the #pl-embedded-doc data-island. Opening it
// re-runs the app and hydrates from that island (restoreEmbeddedDoc). The writer below
// is a pure string op on the data-island (regex, not DOM), so it is Node-testable and
// lives on the real export path. The READER is the browser's own HTML parser:
// restoreEmbeddedDoc takes the island's textContent, and tests/browser.mjs drives that
// round trip for real (#1584). The parser ends the island at the first `<\/script`, so the OPML
// must never hold one, and toOpml never emits it (user '<'/'>' become entities). The
// `<\/script>` escapes keep THIS script tag from closing early.
function embedOpmlIntoHtml(html, opml) {
  return html.replace(
    /(<script\b[^>]*\bid=["']pl-embedded-doc["'][^>]*>)[\s\S]*?(<\/script>)/i,
    (_m, open, close) => open + opml + close);
}
function exportSelfContainedHtml() {
  // This file is labelled "Shareable file", so it honors Exclude from export (#954)
  // like the markdown and text exports do. Only the OPML SAVE keeps everything. Pruned INSIDE withFoldedActive so it reads the same
  // folded state every other toOpml caller does.
  // Both trees are read inside ONE withFoldedActive pass, so the diff compares like with like: it
  // temporarily rewrites the active node's text, and reading the full tree outside the pass while
  // the pruned copy was taken inside it would report a spurious lost variable on the point being
  // edited. The copy captures the folded text, so toOpml runs correctly outside.
  const { pruned, impact } = withFoldedActive(() => {
    const p = pruneNoexport(root);
    return { pruned: p, impact: exportExclusionImpact(root, p) };
  });
  const opml = toOpml(pruned);
  const clone = document.documentElement.cloneNode(true);
  // Lean + boot-fresh: drop rendered/dynamic DOM (regenerated on load) and empty the
  // island in the clone so the serialized shell has a clean placeholder to inject into.
  clone.querySelector('#outline')?.replaceChildren();
  clone.querySelector('#var-panel-list')?.replaceChildren();
  const island = clone.querySelector('#pl-embedded-doc'); if (island) island.textContent = '';
  const shell = '<!DOCTYPE html>\n' + clone.outerHTML;
  downloadText(embedOpmlIntoHtml(shell, opml), '.html', 'text/html');
  // P4: name what the copy does NOT contain, so it is never quietly missing a declaration the

  // prose still reads. Both halves get said, in one toast, and only when there is something to say.
  const left = impact.excluded
    ? ` It leaves out ${impact.excluded} point${impact.excluded === 1 ? '' : 's'} marked Exclude from export.`
    : '';
  // One list, each name carrying its own word, so the sentence reads the same for one or for six.
  const names = [...impact.lostVars.map(v => 'variable ' + v), ...impact.lostRules.map(r => 'rule ' + r),
                 ...impact.lostSeqs.map(s => 'sequence ' + s)];
  const lost = names.length
    ? ` Declared only in those: ${names.join(', ')}. Any point using ${names.length === 1 ? 'it' : 'them'} will not resolve in the copy.`
    : '';
  const links = impact.newBroken
    ? ` ${impact.newBroken} link${impact.newBroken === 1 ? '' : 's'} now point${impact.newBroken === 1 ? 's' : ''} at something the copy does not contain.`
    : '';
  const fns = impact.lostFootnotes
    ? ` ${impact.lostFootnotes} footnote${impact.lostFootnotes === 1 ? '' : 's'} cited only there ${impact.lostFootnotes === 1 ? 'is' : 'are'} left out too.`
    : '';
  flashHint('Saved a self-contained copy. It opens as this app with your document inside.' + left + lost + fns + links);
}
