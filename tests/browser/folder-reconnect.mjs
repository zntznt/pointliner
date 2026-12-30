import assert from 'node:assert/strict';

export function registerFolderReconnectTests({ test, skip, swOrigin, fresh, waitFn, getPageErrors }) {
  // #1841: a folder reopen at boot with an EMPTY browser slot (cleared site data, or a document past the
  // slot's ceiling) left the first-run Welcome chooser over the user's own document, and autosave off.
  // #1843: deleting the open folder document kept the slot as its restore point, which lags the debounce.
  test('#1841 #1843 a folder reopen with an empty slot drops the chooser; deleting keeps the live copy', { skip: skip() }, async t => {
    const origin = swOrigin({ legacy: true });
    const url = await origin.listen();
    t.after(() => origin.close());
    const pg = await fresh(url);
    await pg.evaluate(async () => {
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('empty-slot', { create: true });
      const r = mkRoot(); r.docId = 'doc-empty-slot'; r.children.push(mkNode('folder text'));
      await safeWriteOpml(dir, 'a.opml', toOpml(r));
      await safeWriteOpml(dir, 'b.opml', toOpml(mkRoot()));
      await idbSet(WORKSPACE_KEY, { dir, name: 'a.opml' });
      clearTimeout(autosaveTimer);
      localStorage.removeItem('pointliner_autosave');
      await (await navigator.storage.getDirectory()).removeEntry('autosave.json').catch(() => {});
    });
    await pg.reload();
    await waitFn(pg, () => typeof fileBinding !== 'undefined' && !!fileBinding.folderHandle && _opfsReconciled);
    assert.deepEqual(await pg.evaluate(() => ({
      welcome: _welcomeOpen, overlay: document.getElementById('io-back').classList.contains('on'),
      file: docLocation.name, texts: root.children.map(n => n.text),
    })), { welcome: false, overlay: false, file: 'a.opml', texts: ['folder text'] }, 'the reopened document, with no chooser over it');
    // autosave is on again: an edit reaches the folder file through the ordinary debounce
    await pg.evaluate(() => { root.children.push(mkNode('typed after reopen')); markDirty(); });
    await waitFn(pg, async () => (await (await docLocation.directory.getFileHandle('a.opml')).getFile()).text().then(s => s.includes('typed after reopen')));
    // #1843: an edit still inside the debounce is in the restore point the delete keeps
    const kept = await pg.evaluate(async () => {
      root.children.push(mkNode('LATEST edit')); markDirty();
      openConfirmDialog = async () => true;
      await deleteWorkspaceDoc('a.opml');
      const entry = readPrevVersions()['doc-empty-slot'];
      return entry && JSON.parse(entry.prev).root.children.map(n => n.text);
    });
    assert.deepEqual(kept, ['folder text', 'typed after reopen', 'LATEST edit'], 'the deleted document, as it was on screen');
    const route = await pg.evaluate(async () => {
      openInsertDialog = () => {};   // dismiss the replacement document prompt
      await deleteWorkspaceDoc('b.opml');
      return [fileBinding.handle, fileBinding.folderHandle, currentSaveRoute()];
    });
    assert.deepEqual(route, [null, null, 'pick'], 'Save cannot target the deleted last file');
    assert.deepEqual(getPageErrors(), []);
  });

  // #1786: a reconnect after lost access decided from the browser slot, which stops updating once a
  // document passes the localStorage ceiling, so everything written while the folder was unreachable
  // was replaced by the disk copy and no restore point held it. Unchanged disk: the live copy is kept
  // and written. Disk changed elsewhere meanwhile: the disk wins and the live copy is the restore point.
  test('#1786 reconnecting a folder keeps the work done while it was unreachable', { skip: skip() }, async t => {
    const origin = swOrigin();
    const url = await origin.listen();
    t.after(() => origin.close());
    const pg = await fresh(url);
    for (const changedElsewhere of [false, true]) {
      const r = await pg.evaluate(async changedElsewhere => {
        const settle = async () => { while (_wsWriting || documentEdits.dirty) await new Promise(r => setTimeout(r, 20)); };
        const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('reconnect-' + changedElsewhere, { create: true });
        const doc = mkRoot(); doc.docId = 'doc-reconnect-' + changedElsewhere; doc.children.push(mkNode('v1'));
        await safeWriteOpml(dir, 'a.opml', toOpml(doc));
        await idbSet(WORKSPACE_KEY, { dir, name: 'a.opml' });
        const handle = await dir.getFileHandle('a.opml');
        adoptDoc(doc, { fileName: 'a.opml', fileHandle: handle, workspaceFile: handle });
        docLocation.resume(dir); await anchorWorkspaceFile();
        root.children.push(mkNode('edit A')); markDirty(); clearTimeout(autosaveTimer); writeAutosavePayloadNow(); await settle();
        autosaveDisabled = true;   // past the localStorage ceiling: the state QuotaExceededError leaves
        root.children.push(mkNode('edit B')); markDirty(); clearTimeout(autosaveTimer); writeAutosavePayloadNow(); await settle();
        degradeWorkspace();
        root.children.push(mkNode('while unreachable')); markDirty(); clearTimeout(autosaveTimer); writeAutosavePayloadNow();
        if (changedElsewhere) {
          await new Promise(r => setTimeout(r, 50));   // a later mtime than our last write
          const other = mkRoot(); other.docId = root.docId; other.children.push(mkNode('from another device'));
          await safeWriteOpml(dir, 'a.opml', toOpml(other));
        }
        window.__hints = []; const hint = flashHint; flashHint = m => { window.__hints.push(m); hint(m); };
        await reconnectWorkspace();
        flashHint = hint;
        // Read before the next autosave: this test doc is small, so that write rolls the old slot into
        // the restore store, a roll a document truly past the ceiling never takes.
        const earlier = USE_DOCUMENT_REVISIONS && changedElsewhere
          ? JSON.parse((await readBrowserCopies()).candidates.find(c => c.raw.includes('while unreachable'))?.raw)
          : earlierVersionForCurrentDoc();
        clearTimeout(autosaveTimer); writeAutosavePayloadNow(); await settle();
        const disk = fromOpml(await (await (await dir.getFileHandle('a.opml')).getFile()).text());
        return {
          shown: root.children.map(n => n.text), disk: disk.children.map(n => n.text),
          restore: earlier ? earlier.root.children.map(n => n.text) : null, hints: window.__hints,
        };
      }, changedElsewhere);
      if (!changedElsewhere) {
        assert.deepEqual(r.shown, ['v1', 'edit A', 'edit B', 'while unreachable'], 'the live copy stays on screen');
        assert.deepEqual(r.disk, r.shown, 'and reaches the file');
        assert.deepEqual(r.hints, ['Folder reconnected: “reconnect-false”'], 'with no claim of an outside change');
      } else {
        assert.deepEqual(r.shown, ['from another device'], 'a real outside change still wins');
        assert.deepEqual(r.restore, ['v1', 'edit A', 'edit B', 'while unreachable'], 'and the restore point is the live copy, not the frozen slot');
        assert.equal(r.hints.filter(h => /Recover browser copies/.test(h)).length, 1);
      }
    }
    assert.deepEqual(getPageErrors(), []);
  });
}
