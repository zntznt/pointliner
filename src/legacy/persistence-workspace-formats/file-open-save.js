
// Rename from the menu header. Without a movable handle this sets the next download name.
async function commitFileName(rawDisplay) {
  const trimmed = (rawDisplay || '').trim();
  if (!trimmed) return;                       // empty → keep the current name
  const next = toFileName(trimmed);
  if (next === docLocation.name) return;              // unchanged

  if (docLocation.directory) {
    if (!(hasFSA && fileBinding.folderHandle && fileBinding.folderHandle.move)) return;
    const file = fileBinding.folderHandle, dir = docLocation.directory, doc = root, prevName = docLocation.name;
    const current = () => docLocation.directory === dir && fileBinding.folderHandle === file && root === doc;
    // Share the atomic-write lane: a late replacement must not recreate the old name.
    while (_wsWriting) await _wsWriting.promise.catch(() => {});
    const ready = () => current() && docLocation.name === prevName && !_wsReconciling;
    if (!ready()) return;
    async function moveFile(target) {
      _wsSelfWriting = true;
      await fileBinding.folderHandle.move(docLocation.directory, target);
      if (docLocation.directory !== dir) {
        if (!docLocation.directory && fileBinding.handle === file && root === doc) {
          docLocation.rename(target);
          renderFileName(); updateTitle();
        }
        return;
      }
      openTabs = openTabs.map(n => n === prevName ? target : n);
      persistOpenTabs();
      if (!current()) { renderDocTabs(); refreshWorkspaceIndex(); return; }
      docLocation.folderFile(target);  // Moving does not mean we read the disk version. Keep the old conflict anchor.
    }
    const promise = claimWorkspaceName(dir, next, ready, moveFile, prevName)
      .finally(() => { _wsSelfWriting = false; _wsWriting = null; });
    _wsWriting = { file, doc, promise, rename: true };
    let claim;
    try { claim = await promise; }
    catch (e) { flashError('Could not rename the file: ' + (e.message || e)); return; }
    if (!claim) return;
    const target = claim.name;
    if (!current() || docLocation.name !== target) return;
    try { await rememberFolderDoc(docLocation.directory, target); } catch (_) {}
    if (!current() || docLocation.name !== target) return;
    renderFileName(); updateTitle(); registerWorkspaceTab(); refreshWorkspaceIndex();
    flashHint('Renamed to “' + displayName(target) + '”');
    return;
  }

  const binding = fileBinding, { handle, revision } = binding;
  const location = docLocation, folderRevision = location.folderRevision;
  const current = () => binding.revision === revision && location.folderRevision === folderRevision && !location.directory;
  if (hasFSA && handle?.move) {
    const move = standaloneWrites.then(async () => {
      if (current()) await handle.move(next);
    });
    standaloneWrites = move.catch(() => {});
    try { await move; }
    catch (e) {
      if (current()) flashError('Could not rename the file: ' + (e.message || e));
      return;
    }
    if (!current()) return;
    saveLastFileHandle(handle, next, location.standaloneKey || undefined);
  }
  location.rename(next);
  renderFileName({ keepEditing: true }); updateTitle(); markDirty();
  flashHint('Renamed to “' + displayName(location.name) + '”');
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
      fileVersions.recordText(newHandle, text);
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
  if (route === 'write') { if (await writeH(fileBinding.handle)) flashHint('Saved “' + displayName(docLocation.name) + '”'); }
  else if (route === 'pick') await saveAsFile();
  else dlOpml();
}
async function saveAsFile() {
  const doc = root;
  if (fsaOk) {   // #1583: capability, not presence -- a refused profile downloads, as the no-API tier does
    try {
      const picked = await runPicker(() => window.showSaveFilePicker({
        suggestedName: (docLocation.name==='unsaved' ? 'outline' : docLocation.name.replace(/\.opml$/i,'')) + '.opml',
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
      const wasFolderBacked = !!(fileBinding.folderHandle || docLocation.pending);
      if (await writeH(picked.value, { saveAs: true })) {
        flashHint(wasFolderBacked
          ? 'Saved “' + displayName(docLocation.name) + '” as a standalone file (no longer in the folder)'
          : 'Saved “' + displayName(docLocation.name) + '”');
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
    a.href=url; a.download=(docLocation.name==='unsaved'?'outline':docLocation.name.replace(/\.opml$/i,''))+'.opml';
    a.click(); URL.revokeObjectURL(url);
    if (!diskTargetOpen()) markClean();
    flashHint('Downloaded “' + a.download + '”');
  } catch (e) {
    flashError('Could not save: ' + (e && e.message ? e.message : e));
  }
}
// Compare the actual OPML read, not a serialization of the adopted document: migrations
// and assigned ids can change it before the first edit. A detached folder file starts
// with its workspace fingerprint until the first successful manual save.
async function checkStandaloneVersion(handle, creating = false) {
  const known = fileVersions.standalone(handle);
  try {
    const disk = await handle.getFile();
    if (creating && disk.size === 0) return;
    if (!creating && known && (known.text != null
      ? await disk.text() === known.text
      : known.modified && disk.lastModified === known.modified && disk.size === known.size)) return;
  } catch (_) {
    throw new Error('Could not check the file. Use Save As with a different name to keep your edits.');
  }
  throw new Error('The file may have changed elsewhere. Use Save As with a different name to keep your edits.');
}

// Serialize standalone moves and writes. A failed operation must not stall the next.
let standaloneWrites = Promise.resolve();
async function writeH(h, { creating = false, saveAs = false } = {}) {
  try {
    if (!saveAs && docLocation.directory && h === fileBinding.folderHandle) return await writeCurrentWorkspaceFile({ explicit: true, creating });
    const doc = root, previous = fileBinding.handle;
    const gen0 = documentEdits.generation, doc0 = root.docId, opml = withFoldedActive(() => toOpml(root));
    const folderWrite = _wsWriting?.promise;
    const write = standaloneWrites.then(async () => {
      if (folderWrite) await folderWrite.catch(() => {});
      // Check inside the queue: a preceding Save may just have committed a new version.
      // A picker can return a different handle for the same file.
      if (!saveAs) await checkStandaloneVersion(h, creating);
      else if (previous && !fileBinding.folderHandle && (h === previous || await h.isSameEntry(previous))) {
        await checkStandaloneVersion(previous);
      }
      const w = await h.createWritable(); await w.write(opml); await w.close();
      fileVersions.recordText(h, opml);
    });
    standaloneWrites = write.catch(() => {});   // a failed save must not block retries
    await write;
    if (root !== doc || fileBinding.handle !== previous) return false;
    if (saveAs) {
      retireFileReopen();
      const inFolder = fileBinding.folderHandle || docLocation.pending;   // or in one waiting for Reconnect; read before the change
      fileBinding.standalone(h);
      docLocation.rename(h.name);
      saveLastFileHandle(h, h.name);
      docLocation.leaveFolderFile();
      if (inFolder) await teardownWorkspace();
      if (root !== doc || fileBinding.handle !== h) return false;
      renderFileName(); updateTitle();
      if (gen0 !== documentEdits.generation) { documentEdits.missingFromFile(); updateDirtyDot(); updateSaveStatus(); }
    }
    if (writeOutcome(gen0, documentEdits.generation, doc0, root.docId) === 'clean') markClean();
    return true;
  }
  catch(e) {
    if (!saveAs && docLocation.directory && (h === fileBinding.folderHandle || h === fileBinding.handle)) degradeWorkspace('Lost access to the folder. Reconnect, or use Save as to keep your work.');
    else flashError('Save failed: ' + e.message);
    return false;
  }
}
