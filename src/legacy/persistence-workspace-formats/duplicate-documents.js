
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

// Only an explicit keeper choice permits rewriting unopened files. Serialize
// competing choices by identity, then each repair against saves by filename.
let _dupReconcileRunning = false;
async function reconcileDuplicateDocIds(dir) {
  const revision = docLocation.folderRevision;
  const connected = () => docLocation.directory === dir && docLocation.folderRevision === revision;
  if (!dir || !connected() || _dupReconcileRunning) return;
  const read = async name => fromOpml(await (await (await dir.getFileHandle(name)).getFile()).text());
  _dupReconcileRunning = true;
  try {
    let names;
    try { names = await listWorkspaceNames(dir); } catch (_) { return; }
    const entries = [];
    for (const name of names) {
      try {
        const r = await read(name);
        if (r && r.docId) entries.push({ docId: r.docId, name });
      } catch (_) { /* skip unreadable / unparseable */ }
    }
    let reminted = 0;
    for (const g of dupDocIdGroups(entries)) {
      if (!connected()) break;
      const keeper = await withBgDialog(() => connected() ? openDupDocIdDialog(g.names) : null);
      if (!keeper || !connected()) continue;
      await withWorkspaceLock('repair:' + g.docId, async () => {
        try {
          if (!connected() || (await read(keeper)).docId !== g.docId) return;
        } catch (_) { return; }
        for (const name of g.names) {
          if (!connected()) return;
          if (name === keeper) continue;
          const active = () => fileBinding.folderHandle && docLocation.name === name;
          try {
            if (active()) {
              if (root.docId === g.docId && await writeCurrentWorkspaceFile({ repairId: g.docId })) reminted++;
              continue;
            }
            await withWorkspaceFileLock(name, async () => {
              if (!connected() || active()) return;
              const readFile = await (await dir.getFileHandle(name)).getFile();
              const r = fromOpml(await readFile.text());
              if (r.docId !== g.docId) return;
              r.docId = uid();
              const latest = await (await dir.getFileHandle(name)).getFile();
              if (latest.lastModified !== readFile.lastModified || latest.size !== readFile.size) return;
              if (!connected() || active()) return;
              await safeWriteOpml(dir, name, toOpml(r));
              reminted++;
            });
          } catch (_) { /* retry on the next scan */ }
        }
      });
    }
    if (reminted) flashHint('Gave ' + reminted + ' file' + (reminted === 1 ? '' : 's') + ' a fresh identity so links and restore points stay separate.');
  } finally {
    _dupReconcileRunning = false;
  }
}
