import assert from 'node:assert/strict';

export function registerFolderReopenTests({ test, skip, fresh, waitFn, swOrigin, settle, getPageErrors }) {
  test('folder tabs: a switch completes even when remembering the file fails', { skip: skip() }, async t => {
    const pg = await fresh();
    t.after(() => pg.close());
    const got = await pg.evaluate(async () => {
      const file = new File([toOpml(root)], 'b.opml');
      const handle = { getFile: async () => file };
      docLocation.connect({ getFileHandle: async () => handle, async *entries() {} });
      docLocation.rename('a.opml');
      openTabs = ['a.opml'];
      let failed = false;
      idbSet = async key => {
        if (key === WORKSPACE_KEY) { failed = true; throw new Error('storage full'); }
      };
      markClean();
      const ok = await switchWorkspaceDoc('b.opml');
      return [failed, ok, docLocation.name, openTabs];
    });
    assert.deepEqual(got, [true, true, 'b.opml', ['a.opml', 'b.opml']]);
  });

  test('folder tabs: switching during restore keeps saved siblings but not newly closed tabs', { skip: skip() }, async t => {
    const pg = await fresh();
    t.after(() => pg.close());
    const got = await pg.evaluate(async () => {
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      const saved = ['a.opml', 'b.opml', 'c.opml'];
      const dir = { async *entries() {
        await gate;
        for (const name of saved) yield [name, { kind: 'file' }];
      } };
      docLocation.connect(dir);
      docLocation.rename('a.opml');
      openTabs = [];
      const writes = [];
      idbGet = async () => saved.slice();
      idbSet = async (key, data) => { if (key === OPEN_TABS_KEY) writes.push(data); };
      const restoring = restoreOpenTabs(dir);
      await Promise.resolve();
      for (const name of ['b.opml', 'new.opml']) {
        docLocation.rename(name);
        registerWorkspaceTab();
      }
      await closeDocTab('b.opml');
      release();
      await restoring;
      return [openTabs, writes.at(-1)];
    });
    const expected = ['a.opml', 'c.opml', 'new.opml'];
    assert.deepEqual(got, [expected, expected]);
  });

  test('folder tabs: an old read failure cannot remove a same-named tab in a new connection', { skip: skip() }, async t => {
    const pg = await fresh();
    t.after(() => pg.close());
    const got = await pg.evaluate(async () => {
      let reject;
      const dir = { getFileHandle: () => new Promise((_, fail) => { reject = fail; }) };
      const writes = [], errors = [];
      idbSet = async (key, data) => { if (key === OPEN_TABS_KEY) writes.push(data); };
      flashError = msg => errors.push(msg);
      docLocation.connect(dir);
      const pending = switchWorkspaceDoc('shared.opml');
      docLocation.disconnect();
      docLocation.connect(dir);
      openTabs = ['shared.opml'];
      reject(new Error('old read'));
      return [await pending, openTabs, writes, errors];
    });
    assert.deepEqual(got, [false, ['shared.opml'], [], []]);
  });

  test('folder tabs: closing a background tab wins over an in-flight restore', { skip: skip() }, async t => {
    const pg = await fresh();
    t.after(() => pg.close());
    const got = await pg.evaluate(async () => {
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      const dir = { async *entries() { await gate; yield ['old.opml', { kind: 'file' }]; } };
      docLocation.connect(dir);
      docLocation.rename('active.opml');
      openTabs = ['active.opml', 'old.opml'];
      const writes = [];
      idbGet = async () => openTabs.slice();
      idbSet = async (key, data) => { if (key === OPEN_TABS_KEY) writes.push(data); };
      const restoring = restoreOpenTabs(dir);
      await closeDocTab('old.opml');
      release();
      await restoring;
      return [openTabs, writes];
    });
    assert.deepEqual(got, [['active.opml'], [['active.opml']]]);
  });

  test('folder tabs: reconnecting through File retires the prompt even for an unreadable file', { skip: skip() }, async t => {
    const pg = await fresh();
    t.after(() => pg.close());
    const got = await pg.evaluate(async () => {
      const dir = {
        name: 'Notes', requestPermission: async () => 'granted',
        getFileHandle: async () => ({ getFile: async () => ({ text: async () => { throw new Error('unreadable'); } }) }),
        async *entries() {},
      };
      docLocation.awaitPermission(dir);
      showReconnectBanner();
      idbGet = async key => key === WORKSPACE_KEY ? { name: 'bad.opml' } : [];
      idbSet = async () => {};
      await reconnectWorkspace();
      return [docLocation.pending, docLocation.directory === dir, storageWarn.classList.contains('on') && _warnAction === 'reconnect'];
    });
    assert.deepEqual(got, [null, true, false]);
  });

  test('folder tabs: opening File and repainting never register or persist tabs', { skip: skip() }, async t => {
    const pg = await fresh();
    t.after(() => pg.close());
    const result = await pg.evaluate(() => {
      docLocation.connect({ name: 'Stories' });
      docLocation.rename('active.opml');
      openTabs = ['first.opml'];
      const before = openTabs, writes = [];
      idbSet = async (key, data) => { if (key === OPEN_TABS_KEY) writes.push(data); };
      openFileMenu();
      renderWorkspaceAffordance();
      const painted = [openTabs === before, openTabs, writes.slice()];
      registerWorkspaceTab();
      registerWorkspaceTab();
      return [painted, openTabs, writes];
    });
    const active = ['first.opml', 'active.opml'];
    assert.deepEqual(result, [[true, ['first.opml'], []], active, [active]]);
  });

  test('folder tabs: delayed restores cannot overwrite a switch, disconnect or reconnect', { skip: skip() }, async t => {
    const pg = await fresh();
    t.after(() => pg.close());
    const results = await pg.evaluate(async () => {
      const results = [];
      for (const mode of ['current', 'switch', 'disconnect', 'reconnect', 'pending']) {
        let release, scans = 0, paints = 0;
        const writes = [];
        const gate = new Promise(resolve => { release = resolve; });
        const dir = { async *entries() {
          scans++;
          if (mode !== 'pending') await gate;
          yield ['old.opml', { kind: 'file' }];
        } };
        idbGet = async () => {
          if (mode === 'pending') await gate;
          return ['old.opml', 'missing.opml'];
        };
        idbSet = async (key, data) => { if (key === OPEN_TABS_KEY) writes.push(data); };
        renderDocTabs = () => { paints++; };
        docLocation.connect(dir);
        docLocation.rename('active.opml');
        openTabs = [];
        const restoring = restoreOpenTabs(dir);
        await Promise.resolve(); // allow the completed IDB read to start the directory scan
        if (mode !== 'current') {
          docLocation.disconnect();
          if (mode !== 'disconnect') docLocation.connect(mode === 'reconnect' ? dir : {});
          openTabs = mode === 'disconnect' ? [] : ['new.opml'];
        }
        release();
        await restoring;
        results.push([mode, openTabs, writes, paints, scans]);
      }
      return results;
    });
    const restored = ['old.opml', 'active.opml'];
    assert.deepEqual(results, [
      ['current', restored, [restored], 1, 1],
      ['switch', ['new.opml'], [], 0, 1],
      ['disconnect', [], [], 0, 1],
      ['reconnect', ['new.opml'], [], 0, 1],
      ['pending', ['new.opml'], [], 0, 0],
    ]);
  });

  test('folder index: a delayed OPML read cannot leak into the next folder', { skip: skip() }, async t => {
    const pg = await fresh();
    t.after(() => pg.close());
    const seen = await pg.evaluate(async () => {
      let started, release;
      const reading = new Promise(resolve => { started = resolve; });
      const gate = new Promise(resolve => { release = resolve; });
      const folder = id => {
        const text = '<opml version="2.0"><head><_docid>' + id + '</_docid></head><body>' +
          '<outline text="Note ' + id + '"/></body></opml>';
        const file = new File([text], 'same.opml', { lastModified: 1000 });
        return {
          async *entries() { yield [file.name, { kind: 'file' }]; },
          async getFileHandle() {
            return { getFile: async () => ({
              size: file.size, lastModified: file.lastModified,
              async text() {
                if (id === 'doca') { started(); await gate; }
                return file.text();
              },
            }) };
          },
        };
      };
      const snapshot = () => [...workspaceIndex.roots].map(([id, tree]) => [id, tree.children[0].text]);
      docLocation.connect(folder('doca'));
      const old = refreshWorkspaceIndex();
      await reading;
      docLocation.connect(folder('docb'));
      await refreshWorkspaceIndex();
      const current = snapshot();
      release();
      await old;
      const late = snapshot();
      await refreshWorkspaceIndex();
      return [current, late, snapshot()];
    });
    const expected = [['docb', 'Note docb']];
    assert.deepEqual(seen, [expected, expected, expected]);
  });

  // Boot kept a newer local copy of a folder document (closed inside the debounce: pagehide reached
  // localStorage, the folder write did not) and left it clean, so a tab switch skipped the pre-swap
  // flush and the file never got it. The kept copy must be unsaved; a copy equal to the file must not.
  test('a kept boot copy the file lacks is unsaved and written; one the file has is left alone', { skip: skip() }, async t => {
    const origin = swOrigin({ legacy: true }); t.after(() => origin.close());
    const pg = await fresh(await origin.listen());
    const run = async edited => {
      const after = await pg.evaluate(async edited => {
        adoptDoc(fromOpml('<?xml version="1.0"?><opml version="2.0"><head><title>N</title><_docid>doc-kept</_docid></head><body>' +
          '<outline text="on disk"/></body></opml>'));
        const fileText = toOpml(root);
        if (edited) root.children[0].text = 'on disk, then typed';
        localStorage.setItem(AUTOSAVE_KEY, JSON.stringify({ root, fileName: 'notes.opml', savedAt: Date.now(), fileModified: 1000 }));
        root = JSON.parse(localStorage.getItem(AUTOSAVE_KEY)).root; buildIndex(root, null);   // as the boot restore leaves it
        docLocation.folderFile('notes.opml');   // and this copy came from that folder file
        window.__writes = [];
        window.safeWriteOpml = async (dir, name, opml) => { window.__writes.push(opml); };
        window.anchorWorkspaceFile = async () => {};
        window.refreshOwnDocInIndex = () => {};
        const fh = { getFile: async () => ({ lastModified: 1000, size: fileText.length, text: async () => fileText }) };
        clearTimeout(autosaveTimer); documentEdits.saved();
        docLocation.resume({ name: 'nb', getFileHandle: async () => fh });
        await reopenWorkspaceDoc(docLocation.directory, 'notes.opml');
        return { dirty: documentEdits.dirty, kept: root.children[0].text, anchor: fileVersions.folder.modified, bound: fileBinding.folderHandle === fh };
      }, edited);
      await pg.evaluate(() => { clearTimeout(autosaveTimer); writeAutosavePayloadNow(); });   // the debounce the reopen scheduled, or a view tick
      await waitFn(pg, () => !_wsWriting);
      return { ...after, ...(await pg.evaluate(() => ({ writes: window.__writes.slice(), dirtyAfter: documentEdits.dirty }))) };
    };

    const kept = await run(true);
    assert.equal(kept.bound, true, 'the file handle is rebound');
    assert.equal(kept.kept, 'on disk, then typed', 'the newer local copy is kept');
    assert.equal(kept.anchor, 1000, 'anchored to the file as read');
    assert.equal(kept.dirty, true, 'the file lacks the kept copy, so it is unsaved');
    assert.equal(kept.writes.length, 1, 'and the normal debounce writes it');
    assert.ok(/on disk, then typed/.test(kept.writes[0]));
    assert.equal(kept.dirtyAfter, false, 'then it reads as saved');

    const same = await run(false);
    assert.equal(same.bound, true);
    assert.equal(same.dirty, false, 'a copy the file already holds (opened and read) is not unsaved');
    assert.equal(same.writes.length, 0, 'and rewrites nothing');
    assert.deepEqual(getPageErrors(), []);
  });

  // The folder file won over a DIFFERENT document on screen: it was replaced with no restore point and
  // no word, while the sibling branch (local copy newer) kept it. Both branches keep it now.
  test('a folder file that replaces a different document leaves that document a restore point', { skip: skip() }, async t => {
    const origin = swOrigin({ legacy: true }); t.after(() => origin.close());
    const pg = await fresh(await origin.listen());
    const r = await pg.evaluate(async () => {
      const opml = (id, text) => '<?xml version="1.0"?><opml version="2.0"><head><title>N</title><_docid>' + id + '</_docid></head><body>' +
        '<outline text="' + text + '"/></body></opml>';
      adoptDoc(fromOpml(opml('doc-other', 'only in the browser')));
      localStorage.setItem(AUTOSAVE_KEY, JSON.stringify({ root, fileName: 'other.opml', savedAt: Date.now(), fileModified: 1000 }));
      window.__hints = []; window.flashHint = m => { window.__hints.push(m); };
      window.anchorWorkspaceFile = async () => {}; window.refreshOwnDocInIndex = () => {};
      const fileText = opml('doc-file', 'from the folder');
      const fh = { getFile: async () => ({ lastModified: 2000, size: fileText.length, text: async () => fileText }) };   // newer than the 1000 on record
      clearTimeout(autosaveTimer); documentEdits.saved();
      docLocation.resume({ name: 'nb', getFileHandle: async () => fh });
        await reopenWorkspaceDoc(docLocation.directory, 'notes.opml');
      clearTimeout(autosaveTimer);
      const kept = readPrevVersions()['doc-other'];
      return { shown: root.children[0].text, kept: kept ? JSON.parse(kept.prev).root.children[0].text : null, hints: window.__hints };
    });
    assert.equal(r.shown, 'from the folder', 'the folder file is loaded');
    assert.equal(r.kept, 'only in the browser', 'the replaced document is a restore point under its own identity');
    assert.equal(r.hints.filter(h => /The document open before was kept/.test(h)).length, 1, 'and one message says so');
    assert.deepEqual(getPageErrors(), []);
  });

  // #1785: the browser slot records the folder file's mtime from BEFORE the write it triggers, so after
  // any edit a plain reload read the file as changed elsewhere: it stashed the slot over the rolling
  // restore point (the only cross-reload undo of an autosaved mistake) and flashed "updated elsewhere",
  // then flashed again that the restored document was "text you just started". Real OPFS, real reload.
  test('#1785 reloading a folder document keeps its restore point and claims no outside change', { skip: skip() }, async t => {
    const origin = swOrigin({ legacy: true });
    const url = await origin.listen();
    t.after(() => origin.close());
    const pg = await fresh(url);
    await pg.context().addInitScript(() => {
      window.__flashes = [];
      new MutationObserver(() => {
        const e = document.getElementById('flash-hint');
        if (e && e.textContent && window.__flashes[window.__flashes.length - 1] !== e.textContent) window.__flashes.push(e.textContent);
      }).observe(document, { subtree: true, childList: true, characterData: true });
    });
    const reopened = async () => {
      await waitFn(pg, () => typeof fileBinding !== 'undefined' && !!fileBinding.folderHandle && _opfsReconciled);
      await settle(pg);   // the reopen's own notices land after it rebinds
    };
    const autosave = () => pg.evaluate(async () => {
      clearTimeout(autosaveTimer); writeAutosavePayloadNow();
      while (_wsWriting || documentEdits.dirty) await new Promise(r => setTimeout(r, 20));
    });
    await pg.evaluate(async () => {
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('reload', { create: true });
      const r = mkRoot(); r.docId = 'doc-reload'; r.children.push(mkNode('v1'), mkNode('PRECIOUS subtree'));
      await safeWriteOpml(dir, 'a.opml', toOpml(r));
      await idbSet(WORKSPACE_KEY, { dir, name: 'a.opml' });
    });
    await pg.reload(); await reopened();
    await pg.evaluate(() => { if (_welcomeOpen) closeIo(); root.children.push(mkNode('edit A')); markDirty(); });
    await autosave();
    await pg.evaluate(async () => { await stashPayloadAsPrev(capturePayloadOf(root), root.docId); });   // the copy from before the mistake
    await pg.evaluate(() => { root.children.splice(1, 1); markDirty(); });                                // the mistake, autosaved
    await autosave();
    assert.equal(await pg.evaluate(() => JSON.stringify(earlierVersionForCurrentDoc()).includes('PRECIOUS')), true, 'setup: the restore point holds it');
    await pg.reload(); await reopened();
    assert.deepEqual(await pg.evaluate(() => ({
      texts: root.children.map(n => n.text),
      restorable: JSON.stringify(earlierVersionForCurrentDoc()).includes('PRECIOUS'),
      flashes: window.__flashes,
    })), { texts: ['v1', 'edit A'], restorable: true, flashes: [] });
    assert.deepEqual(getPageErrors(), []);
  });
}
