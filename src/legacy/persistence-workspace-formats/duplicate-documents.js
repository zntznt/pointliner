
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
          if (fileBinding.folderHandle && docLocation.name === name) {         // the OPEN doc: re-stamp in memory + flush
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
