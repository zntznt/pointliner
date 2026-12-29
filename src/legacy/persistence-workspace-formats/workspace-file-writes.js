
// Use the filesystem clock, not the wall clock. A failed read keeps the prior pair.
async function anchorWorkspaceFile() {
  if (!fileBinding.folderHandle) { fileVersions.clearFolder(); return; }
  try {
    const wf = fileBinding.folderHandle;
    const handle = await docLocation.directory.getFileHandle(docLocation.name);
    const f = await handle.getFile();
    if (fileBinding.folderHandle !== wf) return;
    fileVersions.observe(f);
  }
  catch (_) { /* keep the prior anchor; a real loss surfaces via degradeWorkspace on write */ }
}

// Same-origin tabs can have different folder IDs for the same directory.
// Serialize by filename, from disk check through replacement, never across dialogs.
function withWorkspaceFileLock(name, work, source = null) {
  const target = name.toLowerCase(), from = source?.toLowerCase();
  if (!from || from === target) return withWorkspaceLock('opml:' + target, work);
  // Opposite moves take both names in the same order. A case-only move takes one.
  const [first, second] = [from, target].sort();
  return withWorkspaceLock('opml:' + first, () => withWorkspaceLock('opml:' + second, work));
}
async function withWorkspaceLock(key, work) {
  if (!navigator.locks?.request) return work();
  return navigator.locks.request('pointliner:' + key, work);
}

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
async function writeCurrentWorkspaceFile({ explicit = false, creating = false, overwriteText = null, repairId = null } = {}) {
  if (repairId && _wsWriting) return false;
  while (_wsWriting?.rename) {
    const pending = _wsWriting, original = root;
    await pending.promise.catch(() => {});
    if (root !== original) return false;
  }
  const file = fileBinding.folderHandle, dir = docLocation.directory, name = docLocation.name, doc = root;
  const current = () => fileBinding.folderHandle === file && docLocation.directory === dir && docLocation.name === name && root === doc;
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
    const promise = withWorkspaceFileLock(name, writeVersion).finally(() => { _wsWriting = null; });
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
    creating = false; overwriteText = null;     // the next snapshot must check the new anchor
  }
  return false;

  async function writeVersion() {
    if (!current() || _wsReconciling) return 'swapped';
    if (overwriteText !== null) {
      const disk = await (await dir.getFileHandle(name)).getFile();
      const unchanged = await disk.text() === overwriteText;
      if (!current() || _wsReconciling) return 'swapped';
      if (!unchanged) {
        flashError('The file changed again. Your edits are still here. Save again to review the conflict.');
        return 'swapped';
      }
    } else {
      // A sync client can replace the directory entry. Check the file at the
      // name the atomic move will overwrite; a retained handle may be stale.
      const handle = await dir.getFileHandle(name);
      const disk = await handle.getFile();
      if (!current() || _wsReconciling) return 'swapped';
      const action = reconcileAction({ diskModified: disk.lastModified, knownModified: fileVersions.folder.modified,
        diskSize: disk.size, knownSize: fileVersions.folder.size, dirty: documentEdits.dirty, creating });
      if (action !== 'write') return repairId ? 'swapped' : action;
      if (repairId) {
        if (fromOpml(await disk.text()).docId !== repairId || !current() || _wsReconciling || root.docId !== repairId) return 'swapped';
      }
    }
    const gen0 = documentEdits.generation, doc0 = root.docId;
    const nextId = repairId ? uid() : null;
    const opml = nextId ? withFoldedActive(() => toOpml({ ...root, docId: nextId })) : withFoldedActive(() => toOpml(root));
    await safeWriteOpml(dir, name, opml);
    try {
      if (!current()) return 'swapped';
      const outcome = writeOutcome(gen0, documentEdits.generation, doc0, root.docId);
      if (nextId && outcome !== 'swapped') {
        root.docId = nextId;
        markDirty();
      }
      if (outcome === 'clean') markClean();
      await anchorWorkspaceFile();
      if (!current()) return 'swapped';
      refreshOwnDocInIndex();
      return outcome;
    } finally {
      // Disconnect during the move or anchor read keeps this version.
      if (!fileBinding.folderHandle && fileBinding.handle === file) {
        fileVersions.recordText(file, opml);
        if (nextId && root === doc && root.docId === doc0) {
          root.docId = nextId;
          markDirty();
        }
      }
    }
  }
}

// Background writes leave edits received mid-write to their scheduled autosave.
async function flushWorkspaceFile() {
  const file = fileBinding.folderHandle;
  try { return await writeCurrentWorkspaceFile(); }
  catch (_) { if (fileBinding.folderHandle === file) degradeWorkspace(); return false; }
}
