
function folderConnectionGuard() {
  const doc = root, target = fileBinding.handle, folder = docLocation.directory, pending = docLocation.pending;
  return () => root === doc && fileBinding.handle === target && docLocation.directory === folder && docLocation.pending === pending;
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
    // A blank document can adopt an existing file. Otherwise choose a free name.
    // create:true can open an existing file, so the queued writer checks it is still empty.
    const existing = await listWorkspaceNames(dir);
    if (!current()) return;
    const base = workspaceFileName(root, docLocation.name);
    const decision = connectWriteDecision({ existing, name: base, blank: docIsBlank(root) || _showingExamples });
    if (decision.action === 'adopt') { await connectAdoptExisting(dir, decision.name); return; }
    const reserved = await reserveWorkspaceFile(dir, base, current);
    if (!reserved || !current()) return;
    const { name, handle: fh } = reserved;
    if (!await writeH(fh, { creating: true })) return;
    if (!current()) return;
    fileBinding.folder(fh);
    docLocation.connect(dir);
    resetWorkspaceWarn();
    docLocation.folderFile(name);
    // Anchor to what we just wrote. Until then our own write reads as someone else's, so checks and autosaves wait in the lane.
    const anchored = anchorWorkspaceFile().then(() => 'edited').finally(() => { _wsWriting = null; });
    _wsWriting = { file: fh, doc: root, promise: anchored };
    await anchored;
    if (fileBinding.folderHandle !== fh || docLocation.directory !== dir) return;
    if (documentEdits.dirty) scheduleAutosave();   // letters the first write missed
    startWorkspaceWatch();              // sync-safety: watch the connected file
    await rememberFolderDoc(dir, name);
    if (fileBinding.folderHandle !== fh || docLocation.directory !== dir) return;
    clearLastFileHandle();             // UXP-127: the doc is folder-backed now; drop the single-file reopen memory
    renderFileName();
    updateTitle();
    registerWorkspaceTab();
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
  docLocation.connect(dir); resetWorkspaceWarn();
  if (fileRoot) {
    // No restoreFocusId: this path only runs when the current doc is blank, so there is no zoom that
    // belongs to the file being opened.
    adoptDoc(fileRoot, { fileName: name, fileHandle: fh, workspaceFile: fh });   // renders, marks clean, sets the title
    fileVersions.observe(file);   // sync-safety: anchor to the version we just read
    startWorkspaceWatch();             // sync-safety: watch the connected file
    await rememberFolderDoc(dir, name);
    if (fileBinding.folderHandle !== fh || docLocation.directory !== dir) return;
    clearLastFileHandle();             // UXP-127: the doc is folder-backed now
    registerWorkspaceTab();
    flashHint('Folder connected. Opened “' + displayName(name) + '”');
  } else {
    // Unreadable/corrupt: connect the folder, leave the doc detached and the file untouched.
    // Reopen-on-load handles the stored name the same way (detach + warn), so this persists.
    await rememberFolderDoc(dir, name);
    registerWorkspaceTab();
    flashError('Folder connected, but “' + displayName(name) + '” could not be read and was left untouched. Use Switch document to open another.');
  }
  await reconcileDuplicateDocIds(dir);   // #745: repair any duplicate-docId collision before indexing
  refreshWorkspaceIndex();           // CF-1: rebuild the cross-doc index for the freshly-connected folder
}

// Reconnect (user gesture): a stored handle was rehydrated but lacks permission; re-request
// it. Granted → verify reachability via reopenWorkspaceDoc (requestPermission re-grants even
// a deleted folder, so the grant alone is not proof); denied/dismissed → stays pending.
async function reconnectWorkspace() {
  const dir = docLocation.pending;
  if (!dir) return;
  try {
    const perm = await dir.requestPermission({ mode: 'readwrite' });
    if (docLocation.pending !== dir) return;   // Save As let the folder go while the browser asked
    // A denied prompt must answer, or "Reconnect folder" can be clicked forever with no response
    // (#1112). Mirrors reopenPendingFile, the single-file twin.
    if (perm !== 'granted') { flashHint('Permission needed to reconnect the folder'); return; }
    if (perm === 'granted') {
      docLocation.resume(dir);
      resetWorkspaceWarn();   // File can reconnect without clicking the now-obsolete banner
      const revision = docLocation.folderRevision;
      const stored = await idbGet(WORKSPACE_KEY);
      if (docLocation.folderRevision !== revision) return;
      const ok = stored && await reopenWorkspaceDoc(dir, stored.name);
      if (ok === 'superseded' || ok === 'blocked') {
        if (docLocation.folderRevision === revision) docLocation.awaitPermission(dir);
        return;
      }
      if (docLocation.folderRevision !== revision && ok) return;
      if (!ok) { docLocation.unavailable(); flashHint('That folder is no longer available. Connect another.'); }
      else {
        if (ok !== 'told') flashHint('Folder reconnected: “' + (dir.name || 'folder') + '”');
        await restoreOpenTabs(dir);
        if (docLocation.folderRevision !== revision) return;
      }
      registerWorkspaceTab();
      await reconcileDuplicateDocIds(docLocation.directory);   // #745: repair any duplicate-docId collision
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
    if (root !== doc || docLocation.directory !== dir) return 'gone';
    if (!kept) return 'failed';
  } while (generation !== documentEdits.generation);   // typed meanwhile: keep that too
  return 'kept';
}
// Returns 'told' instead of true when it already said what happened to the document on screen.
async function reopenWorkspaceDoc(dir, name) {
  const revision = docLocation.folderRevision;
  const stale = () => docLocation.folderRevision !== revision;
  let fh, file;
  try { fh = await dir.getFileHandle(name); file = await fh.getFile(); }
  catch (_) {                                   // file/folder gone — not reachable
    if (stale()) return 'superseded';
    docLocation.unavailable(); try { await idbDel(WORKSPACE_KEY); } catch (_) {}
    if (docLocation.directory || docLocation.pending) return 'superseded';
    return false;
  }
  // Read first: nothing may wait between judging the document on screen and binding it.
  let fileRoot;
  try { fileRoot = fromOpml(await file.text()); } catch (_) { fileRoot = null; }
  if (stale()) return 'superseded';
  const lost = fileVersions.takeLoss();
  if (!fileRoot) {
    // Half-written by a sync tool, corrupt or over-depth. Never make a file an auto-write target when its
    // content failed to load: the next edit would replace it with whatever is on screen (audit #1).
    fileBinding.leaveFolder();
    flashError('Could not read “' + displayName(name) + '”. Auto-save is paused so it will not be overwritten. Reopen it, or fix the file and reload.');
    return true;   // the folder IS reachable (keep the workspace); the doc is just write-guarded
  }
  if (USE_DOCUMENT_REVISIONS) {
    commitActiveEdit();
    const current = folderConnectionGuard(), generation = documentEdits.generation;
    const different = !_welcomeOpen && !_showingExamples && (documentEdits.dirty || !docIsBlank(root)) &&
      (root.docId !== fileRoot.docId || !sameSavedOpml(toOpml(root), toOpml(fileRoot)));
    // Only a live loss anchor, not a stored id, can reconnect offline edits.
    if (different && root.docId === fileRoot.docId && docLocation.folderKey === docLocation.keyFor(name) &&
        reopenKnownFileMod({ lost, name, docId: root.docId, slotMod: 0 }) === file.lastModified && file.lastModified > 0) {
      fileBinding.folder(fh);
      fileVersions.observe(file);
      markDirty();
      startWorkspaceWatch();
      resetWorkspaceWarn();
      return true;
    }
    if (different) {
      const outgoing = capturePayloadOf(root);
      const saved = outgoing && await writeDocumentRevision(outgoing);
      if (stale() || !current() || generation !== documentEdits.generation) return 'superseded';
      if (!saved) {
        fileBinding.leaveFolder();
        flashError('Could not back up your edits. Save a file before reconnecting.');
        return 'blocked';
      }
    }
    adoptDoc(fileRoot, { fileName: name, fileHandle: fh, workspaceFile: fh });
    fileVersions.observe(file);
    startWorkspaceWatch();
    resetWorkspaceWarn();
    if (different) flashHint('Loaded the folder file. Your previous edits are in Recover browser copies.');
    return different ? 'told' : true;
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
  if (localId && localId === fileRoot.docId && docLocation.folderKey !== docLocation.keyFor(name)) {
    // One identity, but this copy did not come from this file: another file may hold it (S12).
    const kept = await keepUnprovenCopy(dir, fileRoot);
    if (stale()) return 'superseded';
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
      fileBinding.folder(fh); docLocation.rename(name); // same document, a real newer local edit → keep it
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
  if (stale()) return 'superseded';
  fileVersions.observe(file);
  if (localAhead) markDirty();                           // after the anchor: the debounce writes the kept copy, checked against it
  startWorkspaceWatch();                                 // sync-safety: watch the reopened file
  resetWorkspaceWarn();
  return told ? 'told' : true;
}
