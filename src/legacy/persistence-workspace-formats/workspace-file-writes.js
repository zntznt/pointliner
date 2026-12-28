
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
    try {
      if (!current()) return 'swapped';
      const outcome = writeOutcome(gen0, documentEdits.generation, doc0, root.docId);
      if (outcome === 'clean') markClean();
      await anchorWorkspaceFile();
      if (!current()) return 'swapped';
      refreshOwnDocInIndex();
      return outcome;
    } finally {
      // Disconnect during the move or anchor read keeps this version.
      if (!fileBinding.folderHandle && fileBinding.handle === file) standaloneVersions.set(file, { text: opml });
    }
  }
}

// Background writes leave edits received mid-write to their scheduled autosave.
async function flushWorkspaceFile() {
  const file = fileBinding.folderHandle;
  try { return await writeCurrentWorkspaceFile(); }
  catch (_) { if (fileBinding.folderHandle === file) degradeWorkspace(); return false; }
}
