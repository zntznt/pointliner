// Local restore and first-run adoption already initialized their roots.
// An embedded snapshot is installed directly, without either path.
if (loadedFromEmbed) initializeLoadedDocument();
ensureDocId(root);
syncVerbosityClass();
syncRollLogLabel();
render();
updateTitle();
refreshIcons();
// Show the platform shortcut before the File menu first opens.
{ const sk = document.getElementById('search-key'); if (sk) sk.textContent = fmtKey('F'); }

// No recovered browser payload grants authority to overwrite a remembered file.
const opfsReconciled = (async function reconcileOpfsOnBoot() {
  if ((!hasOPFS && !USE_DOCUMENT_REVISIONS) || loadedFromEmbed || fileBinding.folderHandle) { _opfsReconciled = true; return; }
  // First run adopts a blank root under Welcome later in this same script.
  // Capture that document after setup, before the next user event.
  await Promise.resolve();
  const initialRoot = root, initialEdit = documentEdits.generation;
  const beforeReconcile = JSON.stringify(root.children || []);
  try {
    if (USE_DOCUMENT_REVISIONS) {
      const welcome = ioCard.firstElementChild;
      await recoverInterruptedRevisions();
      const reuse = Object.create(null);
      const migration = await importRecoveryCopies(reuse);
      const inventory = reuse.inventory || await readBrowserCopies();
      // A downloaded file may have only localStorage. Missing OPFS alone
      // is not an import failure and must not suppress the next edit's feedback.
      const localOnly = location.protocol === 'file:' && onlyOpfsUnavailable(inventory.issues);
      if (!migration.ok && !(localOnly && migration.reason === 'incomplete scan')) flashError('Some browser storage could not be verified. Download a backup before leaving.');
      const recoveryChoiceRequired = !!inventory.candidates.length || inventory.issues.some(issue => typeof issue.raw === 'string') ||
        !!(await rememberedRecoveryTarget());
      if (recoveryChoiceRequired && _welcomeOpen && welcome === ioCard.firstElementChild &&
          root === initialRoot && documentEdits.generation === initialEdit && !diskTargetOpen()) {
        // A share link still asks before adding anything. Only one verified
        // destination may be resumed, detached, before showing that question.
        const query = new URLSearchParams(location.search);
        if (['append', 'title', 'url'].some(key => query.has(key)) && location.protocol !== 'file:') {
          const heads = recoveryHeads(inventory);
          if (heads.size === 1) await continueRevision([...heads][0], null);
          if (!_welcomeOpen || documentEdits.generation !== initialEdit || root !== initialRoot) return;
        }
        await openBrowserCopies(true, inventory);
      }
      return;
    }
    const opfs = await readOpfsAutosave();
    // Copies can share both id and points. Document-level edits need not touch any point.
    if (root !== initialRoot || documentEdits.generation !== initialEdit || fileBinding.handle) return;
    const localSavedAt = _restoredFromAutosave ? lastAutosaveSavedAt() : 0;
    if (opfs && opfs.text) {
      const data = decodeBootCopy(opfs.text, localSavedAt);
      if (data && JSON.stringify(root.children || []) === beforeReconcile && applyAutosaveData(data)) {
        docLocation.restoreKeys(data);
        // Only a successful restore can retire the welcome screen and its autosave gate.
        if (_showingExamples) { _showingExamples = false; hideExamplesBanner(); }
        if (_welcomeOpen) closeIo();   // #1192: nor may the first-run Welcome chooser outlive the real doc
        render(); refreshIcons();
      }
    } else if (localSavedAt > 0) {
      // No OPFS copy yet but localStorage has work → seed OPFS (first-run migration).
      const raw = localStorage.getItem(AUTOSAVE_KEY);
      if (raw && raw === _lastSlotWrite) await writeOpfsAutosave(raw);
    }
  } catch (_) { /* OPFS hiccup → localStorage copy stands; no loss */ }
  finally {
    _opfsReconciled = true;                 // autosave may now run
    if (_autosaveDeferred) { _autosaveDeferred = false; scheduleAutosave(); }
  }
})();
const bootReconciled = opfsReconciled.then(handleUrlAppend);   // #465: ?append= / share_target lands AFTER the reconcile, which may swap in the OPFS copy and would erase it

requestAnimationFrame(() => {
  // A shared snapshot (C1) opens in DISPLAY mode: the recipient should see the rendered,
  // re-rollable doc — not get dropped into edit-mode-on-point-1 (which unfolds pills to
  // raw shorthand). It is also read-into-memory, not saved-to-disk, so say so once (P4)
  // — edits-then-reload data loss is never silent.
  // The autosave twin of the embed message below. Same rule (#845: every boot losing-copy
  // path flashes, honestly), same place, so a failed restore never arrives dressed as a tour. (#1136)
  if (autosaveRestoreFailed) flashError(restoreFailMessage(autosaveRestoreFailed));
  if (embedRestoreFailed) {
    // A shared snapshot was embedded but couldn't be parsed — tell the recipient it was
    // corrupt, not empty (#449). We fall through to whatever doc did load (Examples/blank).
    flashError('This shared snapshot appears to be corrupt and could not be opened. Ask the sender to export and share it again.');
  }
  if (loadedFromEmbed) {
    flashHint('Opened a shared snapshot. Edits stay in this browser; export again to save a copy.');
    showSnapshotBanner();   // UXP-102: a persistent, dismissible banner outlasts the boot flash
    return;
  }
  // The first-run Welcome tour is the same read-first situation as a snapshot: opening it
  // in edit-mode-on-point-1 renders the masthead as raw "# Welcome to Pointliner" instead of
  // the composed H1, and unfolds its pills. Open it in DISPLAY mode; click-anywhere-to-edit
  // gives "start typing immediately" back with one click. (#402)
  if (_showingExamples) return;
  // Same rule for the Welcome chooser (#1192). The caret must not land in the document BEHIND the
  // modal: it takes focus off the overlay that owns the Escape and Tab handlers, which is what
  // makes a dismissible dialog dismissible. openStarterGallery focuses its first pick instead.
  if (_welcomeOpen) return;
  // Otherwise focus the first node so the user can start typing immediately.
  // Desktop only: on touch, focusing a contenteditable pops the soft keyboard over
  // half the screen before the user has seen the document. They tap when ready.
  // A RESTORED document is the same read-first situation as a snapshot (#827):
  // dropping into edit-mode-on-point-1 renders its first point as raw markdown and unfolds
  // its pills. Open restored docs in display mode
  // (click-anywhere-to-edit is one click away); keep the caret only when the restored doc
  // is effectively blank (one empty point — e.g. New then reload), where typing is the
  // only sensible next act. A fresh no-autosave boot (Examples failed / blank fallback)
  // still focuses, so the new-doc experience is unchanged.
  const blankDoc = flatRows.length === 1 && !(flatRows[0].node.text || '').trim() && !(flatRows[0].node.children || []).length;
  if (flatRows.length > 0 && !IS_TOUCH && (!_restoredFromAutosave || blankDoc)) focusNode(flatRows[0].node.id);
});

// Reopen on load (Phase 1, steps 3–5a): if a workspace folder was connected in a previous
// session, rehydrate it from IndexedDB and either silently reopen the doc (granted) or
// surface the 'Reconnect folder' affordance (needs a gesture). The shared snapshot (C1)
// is authoritative and skips this entirely. A moved/deleted folder is forgotten.
// Newer-wins rule: if the folder file is as new or newer than the localStorage autosave,
// the folder copy wins; otherwise the local copy (which may hold post-degrade edits) is
// kept, the write target is rebound, and when the file lacks that copy the doc is marked unsaved so
// the normal debounce writes it (a tab switch flushes it first, too).
if (hasWorkspace) (async function reopenStoredWorkspace() {
  if (loadedFromEmbed || USE_DOCUMENT_REVISIONS) return;
  let revision = docLocation.folderRevision;
  try {
    const stored = await idbGet(WORKSPACE_KEY);
    if (docLocation.folderRevision !== revision) return;
    if (!stored || !stored.dir) return;         // no stored workspace (or pre-#5a format → re-connect)
    const { dir, name } = stored;
    const id = stored.id || uid();
    if (!stored.id) await idbSet(WORKSPACE_KEY, { dir, name, id });   // connected before folders had a mark
    const perm = await dir.queryPermission({ mode: 'readwrite' });   // no gesture needed
    await opfsReconciled;   // finish restoring before either automatic or manual reconnect
    if (docLocation.folderRevision !== revision) return;
    if (perm === 'granted') {
      // The user may have started typing before the folder permission arrived.
      // Preserve a nonblank first-run canvas under the adopted document's restore key.
      const typedId = root && root.docId;
      const firstRunTyped = !_restoredFromAutosave && !docIsBlank(root) ? capturePayloadOf(root) : null;
      docLocation.connect(dir, id);
      revision = docLocation.folderRevision;
      await reopenWorkspaceDoc(dir, name);
      if (docLocation.folderRevision !== revision) return;
      if (firstRunTyped && typedId !== root.docId) {
        const rekeyed = rekeyPayloadDocId(firstRunTyped, root.docId);   // root.docId is now the folder doc's
        const stashed = rekeyed && await stashPayloadAsPrev(rekeyed, root.docId);
        flashHint(stashed
          ? 'Reopened your connected folder. The text you just started is kept: File menu, Restore earlier version.'
          : 'Reopened your connected folder. The text you just started could not be kept as a restore point; storage may be full.');
      }
      if (docLocation.folderRevision !== revision) return;
      await restoreOpenTabs(dir);    // rehydrate the saved tab list (drops vanished files, P4)
      if (docLocation.folderRevision !== revision) return;
    }
    else { docLocation.awaitPermission(dir, id); showReconnectBanner(); }   // needs a gesture: surface a one-click Reconnect banner (P4 — not silent)
  } catch (_) {
    if (docLocation.folderRevision !== revision) return;
    try { await idbDel(WORKSPACE_KEY); } catch (_) {}
    if (docLocation.folderRevision !== revision) return;
    docLocation.unavailable();
  }
  registerWorkspaceTab();
  refreshWorkspaceIndex();           // CF-1: build the index from the reopened folder (no-op when none)
  renderDocTabs();
  // After the doc is on screen (#745), repair any duplicate-docId collision (a file copied on disk),
  // then re-index. Deferred so the prompt never precedes the first render; no-ops when no dupes.
  if (docLocation.directory) reconcileDuplicateDocIds(docLocation.directory).then(() => refreshWorkspaceIndex());
})();

// UXP-127: reopen the last STANDALONE file (the single-file tier's twin of reopenStoredWorkspace).
// Only runs when no folder is being reopened and no snapshot loaded — a detached file open. If the
// stored handle's permission is still granted, rebind silently so Ctrl+S writes back; if it needs a
// gesture, surface a one-click Reopen banner (P4, not silent). A moved/renamed file is forgotten.
if (hasFSA) (async function reopenStoredFile() {
  const generation = reopenGeneration;
  const current = () => generation === reopenGeneration && !fileBinding.handle && !fileBinding.folderHandle && !docLocation.directory && !docLocation.pending;
  if (loadedFromEmbed || USE_DOCUMENT_REVISIONS || docLocation.directory || docLocation.pending) return;   // a folder tier is handling reopen
  try {
    await bootReconciled;
    if (!current()) return;
    const stored = await idbGet(LASTFILE_KEY);
    if (!stored?.handle) return;
    const matches = () => current() && docLocation.name === stored.name && docLocation.standaloneKey && docLocation.standaloneKey === stored.standaloneKey;
    if (!matches()) return;
    const perm = await stored.handle.queryPermission({ mode: 'readwrite' });
    if (!matches()) return;
    if (perm === 'granted') await bindReopenedFile(stored.handle, matches);
    else { pendingFile = stored.handle; showReopenFileBanner(stored.name); }
  } catch (_) { /* A failed lookup must not erase a newer binding in another tab. */ }
})();

// PWA: register the service worker so the HOSTED copy is installable + offline-cached.
// Strictly optional and self-disabling — the app is a self-contained index.html and never
// depends on the SW. Guards keep it inert (and silent) when it can't or shouldn't run:
//   • file:// (a downloaded index.html opened from disk) — SW can't register there anyway,
//     but we also skip so there's no console noise; the page already runs fully offline.
//   • non-secure context, or no SW support.
//   • any registration error (e.g. the companion service-worker.js isn't deployed) is
//     swallowed, so a copy hosted somewhere without these files still works untouched.
(function registerPWA() {
  try {
    if (!('serviceWorker' in navigator)) return;
    if (location.protocol === 'file:') return;           // disk copy: nothing to register
    if (!window.isSecureContext) return;                 // SW needs https (or localhost)
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./service-worker.js').catch(() => {});
    });
  } catch (_) { /* never let PWA wiring affect the app */ }
})();

// UXP-128: an in-app Install door. The manifest declares an installable standalone app, but the
// only browser door is the address-bar icon most users miss. Capture beforeinstallprompt (fires
// only on an eligible, not-yet-installed Chromium page over https), reveal the File-menu "Install"
// row, and prompt() on click. Fully inert/silent on file:// and where the event never fires (the
// row stays hidden), so the download-and-run identity is untouched. A real <button> is fine here:
// it is not tied to the contenteditable caret, and it is keyboard-operable + aria-labeled.
(function wireInstall() {
  try {
    if (location.protocol === 'file:') return;   // disk copy: no install
    let deferred = null;
    const btn = document.getElementById('btn-install');
    const show = on => { if (btn) { btn.hidden = !on; btn.style.display = on ? '' : 'none'; } };
    // never offer it once already installed / running standalone
    const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
    if (installed()) return;
    window.addEventListener('beforeinstallprompt', e => {
      e.preventDefault();       // keep the browser's mini-infobar from auto-showing; we own the door
      deferred = e; show(true);
    });
    window.addEventListener('appinstalled', () => { deferred = null; show(false); });
    if (btn) btn.addEventListener('click', async () => {
      if (!deferred) return;
      const ev = deferred; deferred = null; show(false);   // single-use: the prompt can't be reused
      try { await ev.prompt(); await ev.userChoice; } catch (_) {}
    });
  } catch (_) { /* never let install wiring affect the app */ }
})();

// One-time touch onboarding (D4): teach the press-hold menu + drag-to-nest gestures the
// first run on a touch device. Deferred so it lands after the initial render, not amid boot.
setTimeout(maybeShowTouchHint, 900);
