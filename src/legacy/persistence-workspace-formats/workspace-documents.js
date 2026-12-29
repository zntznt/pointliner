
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
  if (name === docLocation.name) return true;
  const outgoing = root, dir = docLocation.directory;
  try {
    // Read the destination first so edits made during that read are included in the
    // outgoing flush. Once that flush succeeds, no I/O separates it from the swap.
    const fh = await dir.getFileHandle(name);
    const file = await fh.getFile();
    const incoming = fromOpml(await file.text());
    if (outgoing !== root || dir !== docLocation.directory) return false;
    if (fileBinding.folderHandle && documentEdits.dirty) {
      try {
        if (!await writeCurrentWorkspaceFile({ explicit: true })) return false;
      } catch (_) {
        if (!await openConfirmDialog({ title: 'Could not save this document', message: 'Saving “' + docLocation.name + '” to the folder failed, so switching would lose your recent edits. Switch anyway (and lose them), or stay to try again?', confirmLabel: 'Switch and lose edits', cancelLabel: 'Stay' })) return false;
      }
    } else if (!fileBinding.folderHandle && documentEdits.dirty && !await openConfirmDialog(DISCARD_CONFIRM)) return false;
    if (outgoing !== root || dir !== docLocation.directory) return false;
    captureDocView(docLocation.name);
    const saved = docViewState.get(name);
    adoptDoc(incoming, { fileName: name, fileHandle: fh, workspaceFile: fh, restoreFocusId: saved?.focusedId ?? null });
    // Restore the INCOMING doc's scroll after the render + height reconcile settle (the
    // outline scrolls the window; reconcile runs on a rAF, so wait one frame past it). Best-effort:
    // clamped to the document height so a shorter doc can't leave a blank scroll.
    if (saved && saved.scrollY) requestAnimationFrame(() => requestAnimationFrame(() => {
      window.scrollTo(0, Math.min(saved.scrollY, Math.max(0, document.body.scrollHeight - window.innerHeight)));
    }));
    fileVersions.observe(file);
    startWorkspaceWatch();                                      // sync-safety: watch the newly-open file
    await rememberFolderDoc(docLocation.directory, name);   // this is now the doc reopen-on-load restores
    if (root !== incoming || docLocation.directory !== dir || docLocation.name !== name || fileBinding.folderHandle !== fh) return false;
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
  const outgoing = root, dir = docLocation.directory;
  // Same data-safety rule as switchWorkspaceDoc: the current doc is folder-backed and
  // auto-saves, so flush its pending edits before we replace root with the new doc — never
  // silently discard them.
  if (fileBinding.folderHandle && documentEdits.dirty) {
    try { if (!await writeCurrentWorkspaceFile({ explicit: true })) return; }
    catch (_) { if (!await openConfirmDialog({ title: 'Could not save this document', message: 'Saving the current document failed, so creating a new one would lose your recent edits. Continue anyway, or stay?', confirmLabel: 'Continue and lose edits', cancelLabel: 'Stay' })) return; }
  } else if (!fileBinding.folderHandle && documentEdits.dirty && !await openConfirmDialog(DISCARD_CONFIRM)) return;
  // Prompt for a name, as the single-file path does. A blank name keeps the "outline" default,
  // so pressing Enter stays a one-tap create.
  if (outgoing !== root || dir !== docLocation.directory) return;
  const generation = documentEdits.generation;
  openInsertDialog({
    icon: { fa: 'fa-solid fa-plus', fb: '＋' },   // fa-plus is in the subset; fa-file-circle-plus is not
    title: 'New document',
    submitLabel: 'Create',
    fields: [{ key: 'name', label: 'Document name', placeholder: 'ideas', value: '' }],
    onSubmit: v => createWorkspaceDocNamed(v.name, outgoing, generation, dir),
  });
}

// Claim only the locked name. A suffix may be another tab's first choice.
// Release before retrying, flushing edits or calling writeH (which locks again).
async function claimWorkspaceName(dir, base, current, create, source = null) {
  const revision = docLocation.folderRevision;
  const valid = () => revision === docLocation.folderRevision && current();
  let candidate = base;
  while (valid()) {
    const locked = candidate;
    const result = await withWorkspaceFileLock(locked, async () => {
      if (!valid()) return null;
      const names = await listWorkspaceNames(dir);
      candidate = uniqueWorkspaceName(names.filter(name => name !== source), base);
      if (candidate !== locked || !valid()) return null;
      const handle = await create(locked);
      return { name: locked, handle };
    }, source);
    if (candidate === locked) return revision === docLocation.folderRevision ? result : null;
  }
  return null;
}

function reserveWorkspaceFile(dir, base, current) {
  return claimWorkspaceName(dir, base, current, name => dir.getFileHandle(name, { create: true }));
}

async function createWorkspaceDocNamed(rawName, outgoing = root, generation = documentEdits.generation, dir = docLocation.directory) {
  try {
    if (root !== outgoing || dir !== docLocation.directory) return;
    const base = toFileName((rawName || '').trim() || 'outline');
    const current = () => root === outgoing && dir === docLocation.directory &&
      (generation === documentEdits.generation || !!fileBinding.folderHandle);
    const reserved = await reserveWorkspaceFile(dir, base, current);
    if (!reserved || !current()) return;
    const { name, handle: fh } = reserved;
    if (generation !== documentEdits.generation && (!fileBinding.folderHandle || !await writeCurrentWorkspaceFile({ explicit: true }))) return;
    if (!current()) return;
    adoptDoc(mkRoot(), { fileName: name, fileHandle: fh, workspaceFile: fh });
    if (!await writeH(fh, { creating: true })) return;                // materialize and anchor the new file
    startWorkspaceWatch();                              // sync-safety: watch the new file
    await rememberFolderDoc(docLocation.directory, name);
    renderWorkspaceAffordance();
    refreshWorkspaceIndex();           // CF-1: a new doc joined the notebook
    flashHint('New document “' + displayName(name) + '” in the folder');
  } catch (e) { if (dir === docLocation.directory && root === outgoing) degradeWorkspace('Could not create the document. The folder may be unavailable. Reconnect, or use Save as to keep your work.'); }
}

// Link-and-create writes a whole note without switching documents.
async function createWorkspaceNote(title) {
  const dir = docLocation.directory, outgoing = root;
  if (!dir) return null;
  const current = () => root === outgoing && docLocation.directory === dir;
  try {
    const doc = mkRoot(); ensureDocId(doc);
    const pt = mkNode(title);
    pt.type = deriveTypeFromText(title) || 'ul';   // markdown-aware, like the stub-point path
    pt.checked = todoDoneFromText(title);
    doc.children.push(pt);
    const claim = await claimWorkspaceName(dir, workspaceFileName(doc, null), current,
      name => safeWriteOpml(dir, name, toOpml(doc)));
    if (!claim || !current()) return null;
    const { name } = claim;
    refreshWorkspaceIndex();                        // background — ready by the time the point exits edit
    return { docId: doc.docId, nodeId: pt.id, name };
  } catch (e) { flashError('Could not create document: ' + (e.message || e)); return null; }
}

// File the CURRENT (detached) document into the folder under a collision-safe name and
// folder-back it (Finding 8's "Save to workspace" action). Like newWorkspaceDoc but keeps
// the live root rather than starting blank.
async function saveToWorkspaceDoc() {
  const doc = root, dir = docLocation.directory;
  if (!dir || fileBinding.folderHandle) return;
  let target = fileBinding.handle;
  const current = () => root === doc && docLocation.directory === dir && fileBinding.handle === target;
  try {
    const base = workspaceFileName(root, docLocation.name);
    const reserved = await reserveWorkspaceFile(dir, base, current);
    if (!reserved || !current()) return;
    const { name, handle: fh } = reserved;
    target = fh;
    fileBinding.folder(fh); docLocation.folderFile(name); _wsWarned = false;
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
  try { await docLocation.directory.removeEntry(name); }
  catch (e) { flashError('Could not delete “' + displayName(name) + '”: ' + (e.message || e)); return false; }
  let stashed = false;
  if (name === docLocation.name && fileBinding.folderHandle) {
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
  if (name === docLocation.name) {
    const rest = await listWorkspaceNames(docLocation.directory);
    if (rest.length) await switchWorkspaceDoc(rest[0]);   // switch refreshes the index
    else await newWorkspaceDoc();                          // new refreshes the index
  } else {
    refreshWorkspaceIndex();                               // CF-1: a non-current doc was removed
  }
  return true;
}
