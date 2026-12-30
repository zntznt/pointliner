import assert from 'node:assert/strict';

export function registerFolderConflictsTests({ test, swOrigin, fresh, skip, waitFn, getPageErrors, newTestContext, bootIn }) {
  // Use real Chromium OPFS files so both the conflict fingerprint and resulting
  // bytes come from the filesystem. The only synthetic timing is when the user edits.
  async function folderConflictPage(t) {
    const origin = swOrigin();             // OPFS requires a secure origin
    const url = await origin.listen();
    t.after(() => origin.close());
    const pg = await fresh(url);
    await pg.evaluate(async () => {
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('conflicts', { create: true });
      const source = mkRoot(); source.docId = 'source'; source.children = [mkNode('original file')];
      const destination = mkRoot(); destination.docId = 'other'; destination.children = [mkNode('other document')];
      await safeWriteOpml(dir, 'notes.opml', toOpml(source));
      await safeWriteOpml(dir, 'other.opml', toOpml(destination));
      const handle = await dir.getFileHandle('notes.opml');
      adoptDoc(source, { fileName: 'notes.opml', fileHandle: handle, workspaceFile: handle });
      docLocation.resume(dir);
      await anchorWorkspaceFile();
      root.children[0].text = 'local edits'; markDirty(); clearTimeout(autosaveTimer);
      const external = mkRoot(); external.docId = 'source'; external.children = [mkNode('edited by another program')];
      window.__external = toOpml(external);
      await safeWriteOpml(dir, 'notes.opml', window.__external);
      window.__disk = async name => (await (await dir.getFileHandle(name)).getFile()).text();
      window.__writes = [];
      const write = safeWriteOpml;
      safeWriteOpml = async (...args) => { window.__writes.push(args[1]); return write(...args); };
    });
    return pg;
  }

  test('#1745 Save, Switch and New leave both versions intact on dismissal; Keep my version resumes the switch', { skip: skip() }, async t => {
    const pg = await folderConflictPage(t);
    try {
      const dialog = pg.getByRole('dialog', { name: 'This document changed on disk', exact: true });
      for (const command of ['save', 'switch', 'new']) {
        if (command === 'save') {
          await pg.locator('#logo-btn').click();
          await pg.locator('#btn-save').click();
        } else if (command === 'switch') {
          await pg.evaluate(() => { openDocTab('other.opml'); });
        } else {
          await pg.evaluate(() => { newFile(); });
        }
        await dialog.waitFor({ state: 'visible', timeout: 5000 });
        await pg.keyboard.press('Escape');
        await waitFn(pg, () => !_wsReconciling);
        assert.deepEqual(await pg.evaluate(async () => ({
          writes: window.__writes, diskIntact: await window.__disk('notes.opml') === window.__external,
          name: docLocation.name, local: root.children[0].text, dirty: documentEdits.dirty, dialog: ioCardBusy(),
        })), { writes: [], diskIntact: true, name: 'notes.opml', local: 'local edits', dirty: true, dialog: false }, command);
      }
      await pg.evaluate(() => { openDocTab('other.opml'); });
      await dialog.getByRole('button', { name: 'Keep my version' }).click();
      await waitFn(pg, () => docLocation.name === 'other.opml');
      assert.deepEqual(await pg.evaluate(async () => ({
        writes: window.__writes, saved: fromOpml(await window.__disk('notes.opml')).children[0].text,
        active: root.children[0].text, dirty: documentEdits.dirty,
      })), { writes: ['notes.opml'], saved: 'local edits', active: 'other document', dirty: false });
      assert.deepEqual(getPageErrors(), []);
    } finally { await pg.close(); }
  });

  async function checkFolderResolution(t, choice) {
    const pg = await folderConflictPage(t);
    try {
      if (choice === 'clean reload') await pg.evaluate(() => { root.children[0].text = 'original file'; markClean(); });
      await pg.evaluate(() => { window.__save = saveFile(); });
      if (choice !== 'clean reload') await pg.getByRole('button', { name: choice, exact: true }).click();
      await pg.evaluate(() => window.__save);
      assert.deepEqual(await pg.evaluate(async copy => ({
        dirty: documentEdits.dirty, active: root.children[0].text, intact: window.__external === await window.__disk('notes.opml'),
        previous: copy ? fromOpml(await window.__disk('notes-mine.opml')).children[0].text :
          USE_DOCUMENT_REVISIONS ? JSON.parse((await readBrowserCopies()).candidates.find(c =>
            c.docId === 'source' && c.sources.some(s => s.kind === 'earlier'))?.raw).root.children[0].text
            : earlierVersionForCurrentDoc()?.root.children[0].text,
        writes: window.__writes,
      }), choice === 'Save mine as a copy'), {
        dirty: false, active: 'edited by another program', intact: true,
        previous: choice === 'clean reload' ? 'original file' : 'local edits',
        writes: choice === 'Save mine as a copy' ? ['notes-mine.opml'] : [],
      });
    } finally { await pg.close(); }
  }

  test('#1745 loading the disk version keeps the pending local edit in a restore point', { skip: skip() }, t => checkFolderResolution(t, 'Load the disk version'));
  test('#1745 saving a copy leaves the disk version in the original file', { skip: skip() }, t => checkFolderResolution(t, 'Save mine as a copy'));
  test('#1745 a clean Save reloads an external change and keeps a restore point', { skip: skip() }, t => checkFolderResolution(t, 'clean reload'));

  const conflictDialog = pg => pg.getByRole('dialog', { name: 'This document changed on disk', exact: true });
  const conflictState = pg => pg.evaluate(async () => ({
    writes: window.__writes, diskIntact: await window.__disk('notes.opml') === window.__external,
    active: root.children[0].text, open: ioCardBusy(),
  }));

  test('disk conflict keyboard: the copy has focus, Tab stays inside, and Enter on Close picks nothing', { skip: skip() }, async t => {
    const pg = await folderConflictPage(t);
    try {
      const ask = async () => {
        await pg.evaluate(() => { window.__save = saveFile(); });
        await conflictDialog(pg).waitFor({ state: 'visible', timeout: 5000 });
      };
      const focused = () => pg.evaluate(() => document.activeElement.getAttribute('aria-label') || document.activeElement.textContent);
      const untouched = { writes: [], diskIntact: true, active: 'local edits', open: false };

      await ask();
      const order = [await focused()];
      for (let i = 0; i < 4; i++) { await pg.keyboard.press('Tab'); order.push(await focused()); }
      assert.deepEqual(order, ['Save mine as a copy', 'Load the disk version', 'Keep my version', 'Close', 'Save mine as a copy']);
      const described = await pg.evaluate(() => [...ioCard.querySelectorAll('.io-foot button')]
        .map(b => document.getElementById(b.getAttribute('aria-describedby'))?.textContent || ''));
      assert.equal(described.length, 3);
      for (const [i, says] of [/keeps both versions/, /restore point/, /No copy of the disk version is kept/].entries()) assert.match(described[i], says);

      for (const key of ['Enter', 'Space']) {
        if (key !== 'Enter') await ask();
        await pg.keyboard.press('Shift+Tab');
        assert.equal(await focused(), 'Close');
        await pg.keyboard.press(key);
        await pg.evaluate(() => window.__save);
        assert.deepEqual(await conflictState(pg), untouched, key + ' on Close');
      }
      await ask();
      await pg.evaluate(() => { ioCard.tabIndex = -1; ioCard.focus(); });
      await pg.keyboard.press('Enter');
      await pg.evaluate(() => window.__save);
      assert.deepEqual(await conflictState(pg), untouched, 'Enter with no choice focused');

      await ask();
      await pg.keyboard.press('Enter');
      await pg.evaluate(() => window.__save);
      assert.deepEqual(await conflictState(pg), { writes: ['notes-mine.opml'], diskIntact: true, active: 'edited by another program', open: false });
      const ids = await pg.evaluate(async () => [root.docId, fromOpml(await window.__disk('notes-mine.opml')).docId]);
      assert.equal(ids[0], 'source');
      assert.ok(ids[1] && ids[1] !== ids[0], 'the new file must not trigger duplicate identity repair');
      assert.deepEqual(getPageErrors(), []);
    } finally { await pg.close(); }
  });

  test('disk conflict with a clean document open in two tabs: each choice does what it says', { skip: skip() }, async t => {
    const loaded = { diskIntact: true, active: 'edited by another program', open: false };
    const cases = {
      'Save mine as a copy': { writes: ['notes-mine.opml'], ...loaded },
      'Load the disk version': { writes: [], ...loaded },
      'Keep my version': { writes: ['notes.opml'], diskIntact: false, active: 'original file', open: false },
      Escape: { writes: [], diskIntact: true, active: 'original file', open: false },
    };
    for (const [choice, want] of Object.entries(cases)) {
      const pg = await folderConflictPage(t);
      try {
        await pg.evaluate(() => {
          root.children[0].text = 'original file'; markClean();
          peerHasSameDoc = () => true;
          window.__save = saveFile();
        });
        const dialog = conflictDialog(pg);
        await dialog.getByText('This tab has no unsaved changes').waitFor({ timeout: 5000 });
        if (choice === 'Escape') await pg.keyboard.press('Escape');
        else await dialog.getByRole('button', { name: choice, exact: true }).click();
        await pg.evaluate(() => window.__save);
        assert.deepEqual(await conflictState(pg), want, choice);
        const kept = await pg.evaluate(async choice => choice === 'Save mine as a copy' ? fromOpml(await window.__disk('notes-mine.opml')).children[0].text
          : choice === 'Load the disk version' ? (USE_DOCUMENT_REVISIONS
            ? JSON.parse((await readBrowserCopies()).candidates.find(c => c.docId === root.docId &&
              c.sources.some(s => s.kind === 'earlier'))?.raw).root.children[0].text
            : earlierVersionForCurrentDoc()?.root.children[0].text)
          : choice === 'Keep my version' ? fromOpml(await window.__disk('notes.opml')).children[0].text : root.children[0].text, choice);
        assert.equal(kept, 'original file', choice + ': this tab’s version is where the dialog said');
      } finally { await pg.close(); }
    }
  });

  test('#1745 Keep my version completes Save and New writes a readable empty document', { skip: skip() }, async t => {
    const pg = await folderConflictPage(t);
    try {
      await pg.evaluate(() => {
        window.__hints = [];
        const hint = flashHint; flashHint = message => { window.__hints.push(message); hint(message); };
        window.__save = saveFile();
      });
      await pg.getByRole('button', { name: 'Keep my version' }).click();
      await pg.evaluate(() => window.__save);
      assert.deepEqual(await pg.evaluate(async () => [documentEdits.dirty, window.__hints, fromOpml(await window.__disk('notes.opml')).children[0].text]),
        [false, ['Saved “notes”'], 'local edits']);
      await pg.evaluate(() => { newFile(); });
      await pg.getByRole('button', { name: 'Create', exact: true }).click();
      await waitFn(pg, () => window.__hints.some(h => h.startsWith('New document')));
      assert.deepEqual(await pg.evaluate(async () => [docLocation.name, documentEdits.dirty, window.__writes, fromOpml(await window.__disk(docLocation.name)).docId === root.docId]),
        ['outline.opml', false, ['notes.opml', 'outline.opml'], true]);
    } finally { await pg.close(); }
  });

  test('#1745 a decision for a replaced document cannot overwrite its replacement', { skip: skip() }, async t => {
    const pg = await folderConflictPage(t);
    try {
      await pg.keyboard.press('Control+s');
      const keep = pg.getByRole('button', { name: 'Keep my version' });
      await keep.waitFor({ state: 'visible', timeout: 5000 });
      // Even reopening the SAME handle with the SAME docId replaces the tree the prompt belongs to.
      await pg.evaluate(() => {
        const replacement = mkRoot(); replacement.docId = root.docId; replacement.children = [mkNode('reopened tree')];
        adoptDoc(replacement, { fileName: docLocation.name, fileHandle: fileBinding.handle, workspaceFile: fileBinding.folderHandle });
        markDirty(); clearTimeout(autosaveTimer);
      });
      await keep.click();
      await waitFn(pg, () => !_wsReconciling);
      assert.deepEqual(await pg.evaluate(async () => [window.__writes, await window.__disk('notes.opml') === window.__external,
        root.children[0].text, documentEdits.dirty]), [[], true, 'reopened tree', true]);
    } finally { await pg.close(); }
  });

  test('#1745 Save joins an in-flight autosave and saves the edit that missed it', { skip: skip() }, async t => {
    const pg = await folderConflictPage(t);
    try {
      await pg.evaluate(async () => {
        await anchorWorkspaceFile();  // start this case from the recorded version on disk
        const write = safeWriteOpml;
        window.__snapshots = []; window.__writing = 0; window.__peak = 0;
        safeWriteOpml = async (...args) => {
          window.__peak = Math.max(window.__peak, ++window.__writing);
          window.__snapshots.push(fromOpml(args[2]).children[0].text);
          if (window.__snapshots.length === 1) await new Promise(resolve => { window.__release = resolve; });
          try { await write(...args); } finally { window.__writing--; }
        };
        flushWorkspaceFile();
      });
      await waitFn(pg, () => !!window.__release);
      await pg.evaluate(() => {
        root.children[0].text = 'typed during save'; markDirty(); clearTimeout(autosaveTimer);
        window.__saved = false; saveFile().then(() => { window.__saved = true; });
        window.__release();
      });
      await waitFn(pg, () => window.__saved);
      assert.deepEqual(await pg.evaluate(async () => ({
        snapshots: window.__snapshots, peak: window.__peak, dirty: documentEdits.dirty,
        final: fromOpml(await window.__disk('notes.opml')).children[0].text,
      })), { snapshots: ['local edits', 'typed during save'], peak: 1, dirty: false, final: 'typed during save' });
    } finally { await pg.close(); }
  });

  async function competingTabs(t, repair) {
    const origin = swOrigin();
    const url = await origin.listen();
    t.after(() => origin.close());
    const ctx = await newTestContext({ serviceWorkers: 'block' });
    t.after(() => ctx.close());
    const tabs = [await bootIn(ctx, url), await bootIn(ctx, url)];
    for (const [i, pg] of tabs.entries()) {
      await pg.evaluate(async ({ repair, i }) => {
        const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('shared', { create: true });
        docLocation.connect(dir);
        startWorkspaceWatch = scheduleAutosave = () => {};
        const doc = mkRoot();
        doc.docId = 'shared-id'; doc.children = [mkNode('Original')];
        if (!i) {
          await safeWriteOpml(dir, 'notes.opml', toOpml(doc));
          if (repair) await safeWriteOpml(dir, 'keeper.opml', toOpml(doc));
        }
        if (!repair || (repair === 'save' && !i)) {
          const handle = await dir.getFileHandle('notes.opml');
          adoptDoc(doc, { fileName: handle.name, fileHandle: handle, workspaceFile: handle });
          await anchorWorkspaceFile();
          root.children[0].text = i ? 'Second edit' : 'First edit';
          markDirty();
        }
        openReconcileDialog = async () => 'copy';
        openDupDocIdDialog = async () => repair === 'opposite' && i ? 'notes.opml' : 'keeper.opml';
        const write = safeWriteOpml;
        const gate = new Promise(resolve => { window.releaseMove = resolve; });
        window.targets = [];
        safeWriteOpml = async (...args) => {
          window.targets.push(args[1]);
          await gate;
          return write(...args);
        };
        window.begin = () => {
          window.operation = !repair ? handleExternalChange(false)
            : (i || repair === 'opposite') ? reconcileDuplicateDocIds(dir) : writeCurrentWorkspaceFile({ explicit: true });
        };
      }, { repair, i });
    }
    const [a, b] = tabs;
    await a.evaluate(() => begin());
    await waitFn(a, () => window.targets.length);
    await b.evaluate(() => begin());
    await waitFn(b, async () => window.targets.length ||
      (await navigator.locks.query()).pending.some(l => l.name.includes('notes') || l.name.endsWith('repair:shared-id')));
    for (const pg of tabs) {
      await pg.evaluate(async () => { releaseMove(); await window.operation; });
      assert.deepEqual(pg.__errs, []);
    }
    return b.evaluate(async () => {
      const dir = docLocation.directory, files = {};
      for (const name of await listWorkspaceNames(dir)) {
        const f = await (await dir.getFileHandle(name)).getFile();
        const doc = fromOpml(await f.text());
        files[name] = [doc.children[0].text, doc.docId];
      }
      return files;
    });
  }

  test('folder race: concurrent conflict copies retain both edits and the original', { skip: skip() }, async t => {
    const files = await competingTabs(t, false);
    assert.deepEqual(Object.fromEntries(Object.entries(files).map(([k, [text]]) => [k, text])), {
      'notes.opml': 'Original', 'notes-mine.opml': 'First edit', 'notes-mine-2.opml': 'Second edit',
    });
  });

  test('folder race: duplicate repair reads the completed save before assigning an identity', { skip: skip() }, async t => {
    const files = await competingTabs(t, 'save');
    assert.deepEqual(files['keeper.opml'], ['Original', 'shared-id']);
    assert.equal(files['notes.opml'][0], 'First edit');
    assert.ok(files['notes.opml'][1] && files['notes.opml'][1] !== 'shared-id');
  });

  test('folder race: opposite keeper choices still leave exactly one original identity', { skip: skip() }, async t => {
    const files = await competingTabs(t, 'opposite');
    assert.deepEqual(files['keeper.opml'], ['Original', 'shared-id']);
    assert.ok(files['notes.opml'][1] && files['notes.opml'][1] !== 'shared-id');
  });

  async function checkOpenRepair(t, disconnect) {
    const origin = swOrigin();
    const url = await origin.listen();
    t.after(() => origin.close());
    const pg = await fresh(url);
    try {
      const got = await pg.evaluate(async disconnect => {
        const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('repair', { create: true });
        const doc = mkRoot();
        doc.docId = 'shared-id'; doc.children = [mkNode('Before')];
        for (const name of ['notes.opml', 'keeper.opml']) await safeWriteOpml(dir, name, toOpml(doc));
        const handle = await dir.getFileHandle('notes.opml');
        docLocation.connect(dir);
        adoptDoc(doc, { fileName: handle.name, fileHandle: handle, workspaceFile: handle });
        await anchorWorkspaceFile();
        scheduleAutosave = () => {};
        root.children[0].text = 'Unsaved change'; markDirty();
        openDupDocIdDialog = async () => 'keeper.opml';
        const write = safeWriteOpml;
        safeWriteOpml = async () => { throw Error('read-only'); };
        await reconcileDuplicateDocIds(dir);
        const before = [root.docId, documentEdits.dirty];
        safeWriteOpml = async (...args) => {
          await write(...args);
          if (disconnect) await disconnectWorkspace();
        };
        await reconcileDuplicateDocIds(dir);
        if (disconnect) {
          safeWriteOpml = write;
          await saveFile();
        }
        const file = await (await dir.getFileHandle('notes.opml')).getFile();
        const saved = fromOpml(await file.text());
        return [before, saved.docId === root.docId, root.docId !== 'shared-id', documentEdits.dirty, saved.children[0].text];
      }, disconnect);
      assert.deepEqual(got, [['shared-id', true], true, true, false, 'Unsaved change']);
    } finally { await pg.close(); }
  }

  test('folder race: an open file takes its new identity only after a successful repair write', { skip: skip() }, async t => {
    await checkOpenRepair(t, false);
  });

  test('folder race: disconnect during repair keeps the new identity on manual Save', { skip: skip() }, async t => {
    await checkOpenRepair(t, true);
  });
}
