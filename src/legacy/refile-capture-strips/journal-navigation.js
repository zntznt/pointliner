// A filename alone is not a write target. In particular, a detached copy may
// already be on screen with today's name. Never create or switch in a new folder.
async function openJournalFile(iso) {
  const name = journalFileName(iso), dir = docLocation.directory;
  const revision = docLocation.folderRevision, outgoing = root;
  const sameFolder = () => dir === docLocation.directory && revision === docLocation.folderRevision;
  const current = () => sameFolder() && root === outgoing && root.journal?.mode === 'file';
  if (!dir) return null;
  if (name === docLocation.name) return fileBinding.folderHandle ? root.children[0] : null;
  const created = await withWorkspaceFileLock(name, async () => {
    if (!current()) return false;
    const names = await listWorkspaceNames(dir);
    if (!current() || names.includes(name)) return false;
    const doc = mkRoot(); ensureDocId(doc);
    doc.journal.mode = 'file';
    doc.children.push(mkNode(iso));
    await safeWriteOpml(dir, name, toOpml(doc));
    return true;
  });
  if (!current()) return null;
  if (created) refreshWorkspaceIndex();
  if (!await switchWorkspaceDoc(name)) return null;
  if (!sameFolder() || docLocation.name !== name || !fileBinding.folderHandle) return null;
  return root.children[0] || null;
}

async function openJournalEntry(iso = todayISO()) {
  if (root.journal?.mode === 'file') {
    if (docLocation.directory) {
      try {
        const entry = await openJournalFile(iso);
        if (!entry || entry !== root.children[0]) { flashError('Could not open the journal for ' + iso + '.'); return; }
        zoomInto(entry.id, true); focusNode(entry.id);
        flashHint('Opened journal for ' + iso);
      } catch (e) { flashError('Could not open the journal: ' + (e.message || e)); }
      return;
    }
    flashHint('Connect a folder to use file-per-day journal mode. Using in-doc mode.');
  }

  // Append mode: find/create home then dated entry.
  const home = findOrCreateJournalHome();
  const { entry, created } = findOrCreateDatedEntry(home, iso, (t, parent) => {
    const n = mkNode(t);
    n.type = 'ul';
    nodeMap.set(n.id, n);
    parentMap.set(n.id, parent);
    return n;
  });
  if (created) {
    // Un-collapse the whole path (Journal > year > month) so the new day is visible.
    for (let p = parentMap.get(entry.id); p; p = parentMap.get(p.id)) {
      if (p.collapsed) p.collapsed = false;
      if (p === home) break;
    }
    markDirty();
    render();
  }
  zoomInto(entry.id, true);
  focusNode(entry.id);
  flashHint(created ? 'Created a journal entry for ' + iso : 'Opened journal for ' + iso);
}

function cycleJournalMode() {
  const cur = root.journal?.mode || 'append';
  const next = cur === 'append' ? 'file' : 'append';
  root.journal = { mode: next, targetId: root.journal?.targetId ?? null };
  markDirty();
  if (next === 'file') {
    flashHint(docLocation.directory
      ? 'Journal mode: a file per day (in the connected folder).'
      : 'Journal mode: a file per day. Connect a folder to use it (in-doc until then).');
  } else {
    flashHint('Journal mode: in this document (a Journal point).');
  }
}
