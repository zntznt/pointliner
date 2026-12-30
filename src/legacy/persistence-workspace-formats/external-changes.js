
// sync-safety: the workspace file changed on disk under us (another device via folder
// sync, or another app). `canReloadLossless` true ⇔ we have no unsaved edits, so taking
// the disk version loses nothing — reload silently with a gentle notice. Otherwise the
// two have genuinely diverged: open the reconcile prompt and let the user decide. The
// _wsReconciling flag pauses autosave so we never race a write against the decision.
async function handleExternalChange(canReloadLossless) {
  if (_wsReconciling || !fileBinding.folderHandle) return;
  const wf = fileBinding.folderHandle, doc = root, dir = docLocation.directory, name = docLocation.name;
  const current = () => fileBinding.folderHandle === wf && root === doc && docLocation.directory === dir && docLocation.name === name;
  const cleanTwoTab = canReloadLossless && peerHasSameDoc();   // #847: even a clean reload would discard this tab's undo history
  const silentReload = canReloadLossless && !cleanTwoTab;
  if (!silentReload && Date.now() < _wsPromptSnooze) return;
  let overwriteText = null;
  _wsReconciling = true;
  try {
    // Keep all three choices tied to the document that opened the dialog, even if it was deferred.
    if (!silentReload) {
      const disk = await (await dir.getFileHandle(name)).getFile();
      overwriteText = await disk.text();
      if (!current()) return;
    }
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
        const base = name.replace(/\.opml$/i, '') + '-mine.opml';
        const claim = await claimWorkspaceName(dir, base, current, async copyName => {
          await safeWriteOpml(dir, copyName, withFoldedActive(() => toOpml({ ...root, docId: uid() })));
        });
        if (!claim || !current()) return;
        copyName = claim.name;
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
      if (USE_DOCUMENT_REVISIONS && !copyName) {
        const kept = await stashPayloadAsPrev(localPayload, localId);
        if (!current() || generation !== documentEdits.generation) return;
        if (!kept) { flashError('Could not preserve your version. The disk copy was not opened.'); return; }
      }
      adoptDoc(incoming, { fileName: name, fileHandle: handle, workspaceFile: handle });
      fileVersions.observe(file);
      startWorkspaceWatch();
      if (copyName) {
        refreshWorkspaceIndex();
        flashHint('Saved your version as “' + displayName(copyName) + '” and loaded the disk version.');
      } else {
        const stashed = USE_DOCUMENT_REVISIONS || await stashPayloadAsPrev(localPayload, localId);
        flashHint((silentReload ? 'Reloaded “' + displayName(name) + '”. It was updated elsewhere (sync).' : 'Loaded the version from disk.')
          + (USE_DOCUMENT_REVISIONS ? ' Your previous copy: File → Recover browser copies.'
            : stashed ? ' Your previous copy: File menu, Restore earlier version.' : ''));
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
  try { return await writeCurrentWorkspaceFile({ explicit: true, overwriteText }); }
  catch (_) { if (current()) degradeWorkspace(); return false; }
}

// sync-safety: the 3-way reconcile prompt. Modeled on openConfirmDialog (same io-card
// harness, fully keyboard-solvable). Resolves to 'mine' | 'theirs' | 'copy' | 'later'.
// Every dismissal, and Enter anywhere but on a choice, resolves 'later' and writes
// nothing (#845). `cleanTwoTab` only adjusts the copy: the local doc has no unsaved
// edits, but another tab holds it so the silent reload was suppressed (#847).
function openReconcileDialog(name, cleanTwoTab) {
  return new Promise(resolve => {
    ioCard.innerHTML = '';
    ioCard.appendChild(dialogHead({ icon: { fa:'fa-solid fa-triangle-exclamation', fb:'⚠' }, title: 'This document changed on disk', tone: 'warn' }));

    const msg = document.createElement('p');
    msg.className = 'io-lede';
    msg.textContent = '“' + displayName(name) + '” changed on disk' + (cleanTwoTab
      ? ' and is open in another tab. This tab has no unsaved changes. Loading from disk clears its undo history.'
      : ' while you had unsaved edits here.')
      + ' Close or press Escape to decide later. Folder saving stays paused.';
    ioCard.appendChild(msg);

    // Safest first, danger last (§7.6). The consequences sit in the scrolling body: the foot is sticky.
    const foot = document.createElement('div'); foot.className = 'io-foot io-foot-stack';
    function addChoice(result, cls, label, consequence) {
      const p = document.createElement('p'); p.className = 'io-lede';
      const term = document.createElement('strong'); term.textContent = label + ': ';
      const what = document.createElement('span'); what.id = 'reconcile-' + result; what.textContent = consequence;
      p.append(term, what); ioCard.appendChild(p);
      const b = document.createElement('button'); b.className = cls; b.textContent = label;
      b.setAttribute('aria-describedby', what.id);
      b.addEventListener('click', () => finish(result));
      foot.append(b);
      return b;
    }
    const copyBtn = addChoice('copy', 'io-btn primary', 'Save mine as a copy',
      'keeps both versions. Saves yours in a new file and opens the disk version here.');
    const theirsBtn = addChoice('theirs', 'io-btn', 'Load the disk version',
      'replaces this tab’s version. A browser restore point is saved if space allows.');
    const mineBtn = addChoice('mine', 'io-btn danger', 'Keep my version',
      'overwrites the file. No copy of the disk version is kept.');
    ioCard.appendChild(foot);

    let done = false;   // #844: idempotent finish; a stale/superseded listener can never act
    function finish(result, superseded) {
      if (done) return; done = true;
      if (_ioPending && _ioPending.owner === finish) _ioPending = null;
      ioBack.removeEventListener('keydown', onKey);
      if (!superseded) closeIo();
      resolve(result);
    }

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
    copyBtn.focus();   // the one choice that keeps both versions
  });
}
