// Opening, reopening and restoring must never send one document's text into another document's file.
// What counts is the bytes in the files, not which file the app says it will save to. The files are real
// ones in the private storage of a throwaway browser profile, because the app keeps their handles for the
// next start and a fake could not be kept. Only the pickers and the permission answers are stand-ins.
import assert from 'node:assert/strict';

export function registerFileBindingTests({ test, skip, newContext, swOrigin, bootIn, waitFn, slotHas, settle }) {
  // Runs before the app on every load, reloads included.
  const standIns = () => {
    FileSystemHandle.prototype.queryPermission = async () => 'prompt';   // the browser asks again after a reload
    FileSystemHandle.prototype.requestPermission = async () => 'granted';
    window.__disk = async name => (await (await navigator.storage.getDirectory())
      .getDirectoryHandle('file-binding', { create: true })).getFileHandle(name, { create: true });
    window.__savePickers = 0;
    window.showOpenFilePicker = async () => [await window.__disk(window.__open)];
    window.showSaveFilePicker = async () => { window.__savePickers++; return window.__disk(window.__saveTo); };
  };
  // a.opml holds ONLY-A, b.opml holds ONLY-B, and nothing is open yet but a blank document.
  // `copy` gives b.opml the identity of the document on screen, as copying a file does.
  const start = async (t, { copy = false } = {}) => {
    const origin = swOrigin();   // private file storage needs a real address, not file://
    const url = await origin.listen();
    t.after(() => origin.close());
    const pg = await bootIn(await newContext({ serviceWorkers: 'block' }), url, standIns);
    await pg.evaluate(async copy => {
      const files = { 'a.opml': ['doc-a', 'ONLY-A'], 'b.opml': [copy ? root.docId : 'doc-b', 'ONLY-B'] };
      for (const [name, [docId, text]] of Object.entries(files)) {
        const doc = mkRoot(); doc.docId = docId; doc.children = [mkNode(text)];
        const w = await (await window.__disk(name)).createWritable();
        await w.write(toOpml(doc)); await w.close();
      }
    }, copy);
    return pg;
  };
  const read = (pg, name) => pg.evaluate(async n => (await (await window.__disk(n)).getFile()).text(), name);
  const onScreen = pg => pg.evaluate(() => root.children.map(n => n.text));
  const menu = async (pg, row) => { await pg.locator('#logo-btn').click(); await pg.locator(row).click(); };
  const open = async (pg, name, text) => {
    await pg.evaluate(n => { window.__open = n; }, name);
    await menu(pg, '#btn-open');
    await waitFn(pg, ([n, t]) => fileName === n && root.children[0]?.text === t, [name, text]);
  };
  // An edit, and the browser's own copy of it landed.
  const edit = async (pg, text) => {
    await pg.evaluate(t => { root.children = [mkNode(t)]; buildIndex(root, null); markDirty(); render(); }, text);
    await slotHas(pg, text);
  };
  const save = async (pg, { row = '#btn-save', to = 'c.opml' } = {}) => {
    await pg.evaluate(n => { window.__saveTo = n; }, to);
    await menu(pg, row);
    await waitFn(pg, () => !dirty);
  };
  const restorePoint = (pg, text) => waitFn(pg, t => earlierVersionForCurrentDoc()?.root.children[0]?.text === t, text);
  const restore = async (pg, text) => {
    await restorePoint(pg, text);
    assert.equal(await pg.evaluate(() => unsavedToDisk()), false, 'precondition: Restore has nothing to ask first');
    await menu(pg, '#btn-restore');
    await waitFn(pg, t => root.children[0]?.text === t, text);
    await waitFn(pg, () => !fileMenu.classList.contains('on'));
  };
  // Restore points are at least five minutes apart. This lets the next edit keep one.
  const fiveMinutesLater = pg => pg.evaluate(() => { _lastSnapshotAt = 0; });

  // A is open from a.opml and saved, then the page reloads and the browser wants a click before it lets the app
  // write to a.opml again: the Reopen banner.
  const reloadedWithBanner = async t => {
    const pg = await start(t);
    await open(pg, 'a.opml', 'ONLY-A');
    await edit(pg, 'ONLY-A saved');
    await save(pg);
    await waitFn(pg, async () => (await idbGet(LASTFILE_KEY))?.name === 'a.opml');
    await pg.reload();
    await waitFn(pg, () => typeof _opfsReconciled !== 'undefined' && _opfsReconciled && !!pendingFile);
    assert.deepEqual(await onScreen(pg), ['ONLY-A saved'], 'precondition: A is back on screen');
    await pg.locator('#storage-warn.on #storage-warn-save', { hasText: /^Reopen$/ }).waitFor({ state: 'visible' });
    return pg;
  };
  // Taking the banner away with the document it belonged to is a fine answer, so press it only if it is there.
  const pressReopenIfShown = async pg => {
    const button = pg.locator('#storage-warn.on #storage-warn-save', { hasText: /^Reopen$/ });
    if (await button.count()) await button.click();
    await settle(pg);
  };

  const reloadSameName = async (t, copy) => {
    const pg = await start(t);
    await open(pg, 'a.opml', 'ONLY-A');
    await edit(pg, 'ONLY-A saved');
    await save(pg);
    const before = await pg.evaluate(async copy => {
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('other', { create: true });
      const second = await dir.getFileHandle('a.opml', { create: true });
      const doc = mkRoot();
      doc.docId = copy ? root.docId : 'doc-b';
      doc.children = [mkNode('ONLY-B')];
      const w = await second.createWritable();
      await w.write(toOpml(doc)); await w.close();
      window.showOpenFilePicker = async () => [second];
      return (await second.getFile()).text();
    }, copy);
    await open(pg, 'a.opml', 'ONLY-B');
    await waitFn(pg, async () => {
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('other');
      const entry = await idbGet(LASTFILE_KEY);
      return entry?.handle.isSameEntry(await dir.getFileHandle('a.opml'));
    });
    await pg.reload();
    await waitFn(pg, () => typeof _opfsReconciled !== 'undefined' && _opfsReconciled);
    await pg.evaluate(() => idbGet(LASTFILE_KEY).then(() => true));
    await settle(pg);
    const [text] = await onScreen(pg);
    if (text !== 'ONLY-B') {
      assert.equal(text, 'ONLY-A saved');
      await pressReopenIfShown(pg);
      await edit(pg, 'ONLY-A after reload');
      await save(pg);
    }
    const after = await pg.evaluate(async () => {
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('other');
      return (await (await dir.getFileHandle('a.opml')).getFile()).text();
    });
    assert.equal(after, before, 'the other a.opml must never receive text from the original');
    if (text !== 'ONLY-B') {
      assert.match((await read(pg, 'a.opml')) + (await read(pg, 'c.opml')), /ONLY-A after reload/);
    }
    assert.deepEqual(pg.__errs, []);
  };
  test('file binding: delayed Add to folder cannot bind B to the file created for A', { skip: skip() }, async t => {
    const pg = await start(t);
    await open(pg, 'a.opml', 'ONLY-A');
    const created = await pg.evaluate(async () => {
      const dir = workspaceDir = await (await navigator.storage.getDirectory()).getDirectoryHandle('file-binding');
      const get = dir.getFileHandle.bind(dir);
      let notify, release;
      const started = new Promise(resolve => { notify = resolve; });
      const gate = new Promise(resolve => { release = resolve; });
      dir.getFileHandle = async (name, opts) => {
        const file = await get(name, opts);
        if (opts?.create) { notify(name); await gate; }
        return file;
      };
      const adding = saveToWorkspaceDoc();
      const name = await Promise.race([started, adding.then(() => { throw Error('Add never created a file'); })]);
      delete dir.getFileHandle;
      try { await switchWorkspaceDoc('b.opml'); }
      finally { release(); }
      await adding;
      return name;
    });
    assert.deepEqual(await onScreen(pg), ['ONLY-B']);
    await edit(pg, 'ONLY-B edited');
    await save(pg);
    assert.doesNotMatch(await read(pg, created), /ONLY-B/, 'the new file never received B');
    assert.match(await read(pg, 'b.opml'), /ONLY-B edited/, 'B still saves to its own file');
    assert.deepEqual(pg.__errs, []);
  });

  test('file binding: reload after opening a same-named file with a copied id', { skip: skip() }, async t => {
    await reloadSameName(t, true);
  });
  test('file binding: reload after opening a same-named file with a different id', { skip: skip() }, async t => {
    await reloadSameName(t, false);
  });

  test('file binding: a Reopen banner left from A cannot send an opened document into the file of A', { skip: skip() }, async t => {
    const pg = await reloadedWithBanner(t);
    const a = await read(pg, 'a.opml');
    await open(pg, 'b.opml', 'ONLY-B');
    await pressReopenIfShown(pg);
    await edit(pg, 'ONLY-B edited');
    await save(pg);
    assert.equal(await read(pg, 'a.opml'), a, 'the file of A is untouched');
    assert.match(await read(pg, 'b.opml'), /ONLY-B edited/, 'and the edit reached the file of B');
    assert.deepEqual(pg.__errs, []);
  });

  test('file binding: a late Reopen permission cannot unbind B or give it the file of A', { skip: skip() }, async t => {
    const pg = await reloadedWithBanner(t);
    const a = await read(pg, 'a.opml');
    await pg.evaluate(() => {
      FileSystemHandle.prototype.requestPermission = () => new Promise(resolve => { window.__grant = resolve; });
      window.__answer = reopenPendingFile();
    });
    await open(pg, 'b.opml', 'ONLY-B');
    await pg.evaluate(async () => { window.__grant('granted'); await window.__answer; });
    await edit(pg, 'ONLY-B edited');
    await save(pg);
    assert.equal(await read(pg, 'a.opml'), a);
    assert.match(await read(pg, 'b.opml'), /ONLY-B edited/);
    assert.equal(await pg.evaluate(() => window.__savePickers), 0);
    assert.deepEqual(pg.__errs, []);
  });

  test('file binding: a Reopen banner left from A cannot send a new document into the file of A', { skip: skip() }, async t => {
    const pg = await reloadedWithBanner(t);
    const a = await read(pg, 'a.opml');
    await menu(pg, '#btn-new');
    await pg.getByRole('button', { name: 'New document', exact: true }).click();
    await pg.getByRole('button', { name: 'Create', exact: true }).click();
    await waitFn(pg, () => docIsBlank(root) && !fileHandle);
    await pressReopenIfShown(pg);
    await edit(pg, 'ONLY-NEW');
    await save(pg);
    assert.equal(await read(pg, 'a.opml'), a, 'the file of A is untouched');
    assert.match(await read(pg, 'c.opml'), /ONLY-NEW/, 'and the new document went where the user chose');
    assert.deepEqual(pg.__errs, []);
  });

  // A lives only in the browser. Opening B replaces it, and Restore earlier version brings it back.
  const replacedByB = async (t, opts) => {
    const pg = await start(t, opts);
    await edit(pg, 'ONLY-A');
    await open(pg, 'b.opml', 'ONLY-B');
    return pg;
  };
  const savesTheRestoredDocumentElsewhere = async pg => {
    const b = await read(pg, 'b.opml');
    await restore(pg, 'ONLY-A');
    await save(pg);
    assert.equal(await read(pg, 'b.opml'), b, 'the file of B is untouched');
    assert.match(await read(pg, 'c.opml'), /ONLY-A/, 'and A went where the user chose');
    assert.equal(await pg.evaluate(() => window.__savePickers), 1, 'Save asked once');
    assert.deepEqual(pg.__errs, []);
  };

  test('file binding: restoring a document that Open replaced asks where to save it', { skip: skip() }, async t => {
    await savesTheRestoredDocumentElsewhere(await replacedByB(t));
  });

  test('file binding: the same when both documents carry one identity, as a copied file does', { skip: skip() }, async t => {
    await savesTheRestoredDocumentElsewhere(await replacedByB(t, { copy: true }));
  });

  test('file binding: a second restore cannot send B into the file A was saved to', { skip: skip() }, async t => {
    const pg = await replacedByB(t);
    await edit(pg, 'ONLY-B edited');
    await save(pg);
    await fiveMinutesLater(pg);
    await restore(pg, 'ONLY-A');
    await save(pg, { row: '#btn-save-as' });
    const c = await read(pg, 'c.opml');
    assert.match(c, /ONLY-A/, 'precondition: A has a file of its own');
    await restore(pg, 'ONLY-B edited');
    await save(pg, { to: 'd.opml' });
    assert.equal(await read(pg, 'c.opml'), c, 'the file of A is untouched');
    assert.deepEqual(pg.__errs, []);
  });

  // The other half of the rule: an older version of the SAME document keeps its file.
  const withOlderVersion = async t => {
    const pg = await start(t);
    await open(pg, 'b.opml', 'ONLY-B');
    await edit(pg, 'ONLY-B second');
    await fiveMinutesLater(pg);
    await edit(pg, 'ONLY-B third');
    await restorePoint(pg, 'ONLY-B second');
    await save(pg);
    assert.match(await read(pg, 'b.opml'), /ONLY-B third/, 'precondition: the newest version is in the file');
    return pg;
  };

  test('file binding: a snapshot from a different tab with the same document id cannot keep this file', { skip: skip() }, async t => {
    // Replay the exact store from a separate page. Both fixtures open doc-b, but
    // their files are independent, as with a copied OPML file in another tab.
    const other = await withOlderVersion(t);
    const snapshot = await other.evaluate(() => localStorage.getItem(AUTOSAVE_PREV_KEY));
    const pg = await start(t);
    await open(pg, 'b.opml', 'ONLY-B');
    const before = await read(pg, 'b.opml');
    await pg.evaluate(raw => localStorage.setItem(AUTOSAVE_PREV_KEY, raw), snapshot);
    await restore(pg, 'ONLY-B second');
    await save(pg);
    assert.equal(await read(pg, 'b.opml'), before);
    assert.match(await read(pg, 'c.opml'), /ONLY-B second/);
    assert.equal(await pg.evaluate(() => window.__savePickers), 1);
  });

  test('file binding: an older version of the same document still saves to its own file', { skip: skip() }, async t => {
    const pg = await withOlderVersion(t);
    await restore(pg, 'ONLY-B second');
    await save(pg);
    assert.match(await read(pg, 'b.opml'), /ONLY-B second/);
    assert.equal(await pg.evaluate(() => window.__savePickers), 0, 'nothing to ask');
    assert.deepEqual(pg.__errs, []);
  });

  test('file binding: an older version from before a rename keeps the new name', { skip: skip() }, async t => {
    const pg = await withOlderVersion(t);
    await pg.evaluate(() => commitFileName('renamed'));
    const name = await pg.evaluate(() => fileName);
    assert.match(name, /^renamed\b/, 'precondition: the rename ran');
    await save(pg);
    await restore(pg, 'ONLY-B second');
    await save(pg);
    assert.match(await read(pg, name), /ONLY-B second/, 'the renamed file has the restored version');
    assert.equal(await pg.evaluate(() => fileName), name, 'and the document is still called what the user called it');
    assert.equal(await pg.evaluate(() => window.__savePickers), 0, 'nothing to ask');
    assert.deepEqual(pg.__errs, []);
  });

  test('file binding: Save after disconnect outlasts a pending folder move, even when the move fails', { skip: skip() }, async t => {
    for (const fail of [false, true]) {
      const pg = await start(t);
      await open(pg, 'a.opml', 'ONLY-A');
      const result = await pg.evaluate(async fail => {
        workspaceDir = await (await navigator.storage.getDirectory()).getDirectoryHandle('file-binding');
        workspaceFile = fileHandle;
        await anchorWorkspaceFile();
        const proto = FileSystemFileHandle.prototype;
        const move = proto.move, create = proto.createWritable;
        let release, held, opened = false;
        const gate = new Promise(resolve => { release = resolve; });
        const moving = new Promise(resolve => { held = resolve; });
        proto.move = async function (...args) {
          held();
          await gate;
          if (fail) throw new Error('simulated failed move');
          return move.apply(this, args);
        };
        root.children[0].text = 'version one'; markDirty(); cancelPendingAutosave();
        const first = flushWorkspaceFile();
        await Promise.race([moving, first.then(() => { throw new Error('expected a pending move'); })]);
        await disconnectWorkspace();
        proto.createWritable = function (...args) { opened = true; return create.apply(this, args); };
        root.children[0].text = 'version two'; markDirty(); cancelPendingAutosave();
        const second = saveFile();
        await Promise.resolve();
        const overlapped = opened;
        if (overlapped) await second;   // let an out-of-order write finish before the old move
        release();
        await Promise.all([first, second]);
        return { overlapped, dirty };
      }, fail);
      assert.match(await read(pg, 'a.opml'), /version two/);
      assert.deepEqual(result, { overlapped: false, dirty: false });
      assert.deepEqual(pg.__errs, []);
    }
  });
}
