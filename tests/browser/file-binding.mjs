// Opening, reopening and restoring must never send one document's text into another document's file.
// What counts is the bytes in the files, not which file the app says it will save to. The files are real
// ones in the private storage of a throwaway browser profile, because the app keeps their handles for the
// next start and a fake could not be kept. Only the pickers and the permission answers are stand-ins.
import assert from 'node:assert/strict';

export function registerFileBindingTests({ test, skip, newContext, swOrigin, bootIn, waitFn, slotHas, settle }) {
  // Runs before the app on every load, reloads included.
  const standIns = () => {
    // The browser asks again after a reload, unless the test says the user allowed it for good.
    FileSystemHandle.prototype.queryPermission = async () => sessionStorage.getItem('__allowed') || 'prompt';
    FileSystemHandle.prototype.requestPermission = async () => 'granted';
    window.__disk = async name => (await (await navigator.storage.getDirectory())
      .getDirectoryHandle('file-binding', { create: true })).getFileHandle(name, { create: true });
    window.__savePickers = 0;
    window.showOpenFilePicker = async () => [await window.__disk(window.__open)];
    window.showSaveFilePicker = async () => { window.__savePickers++; return window.__disk(window.__saveTo); };
  };
  // a.opml holds ONLY-A, b.opml holds ONLY-B, and nothing is open yet but a blank document.
  // `copy` gives b.opml the identity of the document on screen, as copying a file does.
  // Legacy fixtures exercise the old automatic rebind, pendingFile banner and shared restore slot.
  const start = async (t, { copy = false, legacy = false } = {}) => {
    const origin = swOrigin({ legacy });   // private file storage needs a real address, not file://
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
    await waitFn(pg, ([n, t]) => docLocation.name === n && root.children[0]?.text === t, [name, text]);
  };
  // An edit, and the browser's own copy of it landed.
  const edit = async (pg, text) => {
    await pg.evaluate(t => { root.children = [mkNode(t)]; buildIndex(root, null); markDirty(); render(); }, text);
    await slotHas(pg, text);
  };
  const save = async (pg, { row = '#btn-save', to = 'c.opml' } = {}) => {
    await pg.evaluate(n => { window.__saveTo = n; }, to);
    await menu(pg, row);
    await waitFn(pg, () => !documentEdits.dirty);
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

  test('#2083 standalone rename survives reload and Save writes the moved file', { skip: skip() }, async t => {
    const pg = await start(t, { legacy: true });
    await open(pg, 'a.opml', 'ONLY-A');
    const other = await read(pg, 'b.opml');
    await pg.evaluate(async () => {
      sessionStorage.setItem('__allowed', 'granted');
      await commitFileName('renamed');
    });
    await edit(pg, 'moved to new name');
    await save(pg);
    assert.match(await read(pg, 'renamed.opml'), /moved to new name/);
    await pg.reload();
    await waitFn(pg, () => fileBinding.handle?.name === 'renamed.opml');
    await edit(pg, 'after reload');
    await save(pg);
    assert.match(await read(pg, 'renamed.opml'), /after reload/);
    assert.equal(await read(pg, 'b.opml'), other);
    assert.deepEqual(pg.__errs, []);
  });

  test('#2083 a physical move finishing after a switch cannot divert the next Save', { skip: skip() }, async t => {
    const pg = await start(t);
    await open(pg, 'a.opml', 'ONLY-A');
    const original = await read(pg, 'a.opml');
    await pg.evaluate(async () => {
      const move = FileSystemFileHandle.prototype.move;
      let start;
      const started = new Promise(r => { start = r; }), gate = new Promise(r => { window.releaseMove = r; });
      FileSystemFileHandle.prototype.move = async function(name) {
        start(); await gate;
        return move.call(this, name);
      };
      window.moving = commitFileName('renamed');
      await started;
    });
    await open(pg, 'b.opml', 'ONLY-B');
    await pg.evaluate(() => { window.releaseMove(); return window.moving; });
    assert.equal(await pg.evaluate(() => docLocation.name), 'b.opml');
    await edit(pg, 'edited B');
    await save(pg);
    assert.equal(await read(pg, 'renamed.opml'), original);
    assert.match(await read(pg, 'b.opml'), /edited B/);
    assert.deepEqual(pg.__errs, []);
  });

  test('file binding: standalone Save protects external edits and Save As starts a fresh anchor', { skip: skip() }, async t => {
    const pg = await start(t);
    await open(pg, 'a.opml', 'ONLY-A');
    await edit(pg, 'local edit');
    // Same length and document id; the external change is in the text alone.
    const changed = (await read(pg, 'a.opml')).replace('ONLY-A', 'REMOTE');
    await pg.evaluate(async bytes => {
      const w = await (await window.__disk('a.opml')).createWritable();
      await w.write(bytes); await w.close();
      await saveFile();
    }, changed);
    assert.equal(await read(pg, 'a.opml'), changed);
    assert.deepEqual(await onScreen(pg), ['local edit']);
    assert.equal(await pg.evaluate(() => unsavedToDisk()), true);
    assert.match(await pg.locator('#flash-hint').textContent(), /changed elsewhere.*Save As/);
    await pg.evaluate(async () => { window.__saveTo = 'a.opml'; await saveAsFile(); });
    assert.equal(await read(pg, 'a.opml'), changed, 'a second handle cannot bypass the guard');
    await save(pg, { row: '#btn-save-as' });
    assert.match(await read(pg, 'c.opml'), /local edit/);
    await edit(pg, 'next edit');
    await save(pg);
    assert.match(await read(pg, 'c.opml'), /next edit/);
    assert.equal(await read(pg, 'a.opml'), changed);
    assert.deepEqual(pg.__errs, []);
  });

  // Pause exactly one OPFS move: the write's final replacement or the user's rename.
  const holdMove = async (t, destination) => {
    const pg = await start(t);
    await pg.evaluate(async target => {
      docLocation.resume(await (await navigator.storage.getDirectory()).getDirectoryHandle('file-binding'));
      markClean();
      if (!await switchWorkspaceDoc('a.opml')) throw Error('could not open A');
      const move = FileSystemFileHandle.prototype.move;
      let signal;
      window.__held = new Promise(resolve => { signal = resolve; });
      const gate = new Promise(resolve => { window.__release = resolve; });
      FileSystemFileHandle.prototype.move = async function(dir, name) {
        if (name === target) { signal(); await gate; }
        return move.call(this, dir, name);
      };
    }, destination);
    return pg;
  };

  test('file binding: rename after Later still protects external edits', { skip: skip() }, async t => {
    const pg = await holdMove(t, 'unused.opml');
    const result = await pg.evaluate(async () => {
      let prompts = 0;
      openReconcileDialog = async () => { prompts++; return 'later'; };
      root.children[0].text = 'local edits'; markDirty(); cancelPendingAutosave();
      const w = await fileBinding.folderHandle.createWritable();
      await w.write('external edits'); await w.close();
      await saveFile();
      await commitFileName('renamed');
      await saveFile();
      return { prompts, dirty: documentEdits.dirty };
    });
    assert.equal(await read(pg, 'renamed.opml'), 'external edits');
    assert.deepEqual(result, { prompts: 2, dirty: true });
    assert.deepEqual(pg.__errs, []);
  });

  test('file binding: folder rename race with a pending write leaves only the new name', { skip: skip() }, async t => {
    const pg = await holdMove(t, 'a.opml');
    const names = await pg.evaluate(async () => {
      const list = await listWorkspaceNames(docLocation.directory);
      root.children[0].text = 'ONLY-A latest'; markDirty();
      const writing = writeCurrentWorkspaceFile({ explicit: true });
      await Promise.race([window.__held, writing.then(() => { throw Error('no write to A'); })]);
      // Deliver the directory listing immediately so an unguarded rename starts before release.
      const scan = listWorkspaceNames;
      listWorkspaceNames = async () => list;
      const renaming = commitFileName('renamed');
      await Promise.resolve();
      window.__release();
      await Promise.all([writing, renaming]);
      listWorkspaceNames = scan;
      return (await scan(docLocation.directory)).sort();
    });
    assert.deepEqual(names, ['b.opml', 'renamed.opml']);
    assert.match(await read(pg, 'renamed.opml'), /ONLY-A latest/);
    assert.deepEqual(pg.__errs, []);
  });

  test('file binding: folder rename race with a later save targets the new name', { skip: skip() }, async t => {
    const pg = await holdMove(t, 'renamed.opml');
    await pg.evaluate(async () => {
      const renaming = commitFileName('renamed');
      await Promise.race([window.__held, renaming.then(() => { throw Error('no rename of A'); })]);
      root.children[0].text = 'ONLY-A new'; markDirty();
      const saving = writeCurrentWorkspaceFile({ explicit: true });
      window.__release();
      await Promise.all([renaming, saving]);
    });
    assert.match(await read(pg, 'renamed.opml'), /ONLY-A new/);
    assert.deepEqual(pg.__errs, []);
  });

  test('file binding: folder rename race with disconnect keeps the moved manual save target', { skip: skip() }, async t => {
    const pg = await holdMove(t, 'renamed.opml');
    await pg.evaluate(async () => {
      const renaming = commitFileName('renamed');
      await Promise.race([window.__held, renaming.then(() => { throw Error('no rename of A'); })]);
      await disconnectWorkspace();
      window.__release();
      await renaming;
      root.children[0].text = 'ONLY-A detached'; markDirty();
      await saveFile();
    });
    assert.match(await read(pg, 'renamed.opml'), /ONLY-A detached/);
    assert.deepEqual(await pg.evaluate(async () => [docLocation.name, !!await idbGet(WORKSPACE_KEY)]), ['renamed.opml', false]);
    assert.deepEqual(pg.__errs, []);
  });

  test('file binding: folder rename race with switching to B keeps each file separate', { skip: skip() }, async t => {
    const pg = await holdMove(t, 'renamed.opml');
    await pg.evaluate(async () => {
      const renaming = commitFileName('renamed');
      await Promise.race([window.__held, renaming.then(() => { throw Error('no rename of A'); })]);
      if (!await switchWorkspaceDoc('b.opml')) throw Error('could not open B');
      window.__release();
      await renaming;
      root.children[0].text = 'ONLY-B edited'; markDirty();
      openReconcileDialog = async () => 'later';
      await writeCurrentWorkspaceFile({ explicit: true });
    });
    assert.doesNotMatch(await read(pg, 'renamed.opml'), /ONLY-B/);
    assert.match(await read(pg, 'renamed.opml'), /ONLY-A/);
    assert.match(await read(pg, 'b.opml'), /ONLY-B edited/);
    assert.equal(await pg.evaluate(async () => (await idbGet(WORKSPACE_KEY)).name), 'b.opml');
    assert.deepEqual(pg.__errs, []);
  });

  test('a refused Save As cannot download a different document opened while the picker waited', { skip: skip() }, async t => {
    const pg = await start(t);
    await open(pg, 'a.opml', 'ONLY-A');
    const result = await pg.evaluate(async () => {
      let refuse, copies = 0;
      window.showSaveFilePicker = () => new Promise((_, reject) => { refuse = reject; });
      dlOpml = () => { copies++; };
      const saving = saveAsFile();
      const b = await window.__disk('b.opml');
      adoptDoc(fromOpml(await (await b.getFile()).text()), { fileName: b.name, fileHandle: b });
      refuse(new DOMException('Refused', 'NotAllowedError'));
      await saving;
      return [root.children[0].text, copies];
    });
    assert.deepEqual(result, ['ONLY-B', 0]);
  });

  test('a refused Save As download leaves the folder file due for autosave', { skip: skip() }, async t => {
    const pg = await start(t);
    await pg.evaluate(async () => {
      docLocation.resume(await (await navigator.storage.getDirectory()).getDirectoryHandle('file-binding'));
      markClean();   // discard the blank starter without a confirmation
      await switchWorkspaceDoc('a.opml');
      window.showSaveFilePicker = async () => { throw new DOMException('Refused', 'NotAllowedError'); };
      root.children[0].text = 'EDIT-A'; markDirty(); render();
      cancelPendingAutosave();   // Save As lands inside the debounce, even on a slow runner
    });
    assert.equal(await pg.evaluate(() => unsavedToDisk()), true);
    const [copy] = await Promise.all([pg.waitForEvent('download'), menu(pg, '#btn-save-as')]);
    assert.equal(await copy.failure(), null);
    assert.match(await pg.locator('#flash-hint').textContent(), /Save still writes to the original file/);
    assert.doesNotMatch(await read(pg, 'a.opml'), /EDIT-A/);
    assert.equal(await pg.evaluate(() => unsavedToDisk()), true, 'the copy did not save the original');
    await pg.evaluate(() => scheduleAutosave());
    await waitFn(pg, () => !documentEdits.dirty);
    assert.match(await read(pg, 'a.opml'), /EDIT-A/);
    assert.match(await read(pg, 'b.opml'), /ONLY-B/);
  });

  // A is open from a.opml and saved, then the page reloads and the browser wants a click before it lets the app
  // write to a.opml again: the Reopen banner.
  const reloadedWithBanner = async (t, race = null) => {
    const pg = await start(t, { legacy: !race });
    await open(pg, 'a.opml', 'ONLY-A');
    await edit(pg, 'ONLY-A saved');
    await save(pg);
    await waitFn(pg, async () => (await idbGet(LASTFILE_KEY))?.name === 'a.opml');
    await pg.reload();
    if (race && await pg.evaluate(() => USE_DOCUMENT_REVISIONS)) {
      await waitFn(pg, () => _opfsReconciled);
      pg.__beforeReopen = await read(pg, 'a.opml');
      const button = pg.getByRole('button', { name: 'Reopen file: a.opml' });
      await button.evaluate((el, race) => {
        window.__reopenButton = el;
        const get = FileSystemFileHandle.prototype.getFile;
        FileSystemFileHandle.prototype.getFile = function () {
          if (this.name !== 'a.opml') return get.call(this);
          if (race === 'permission') { window.__readOld = true; return get.call(this); }
          FileSystemFileHandle.prototype.getFile = get;
          return new Promise(resolve => { window.__finishRead = () => resolve(get.call(this)); });
        };
        if (race === 'permission') FileSystemHandle.prototype.requestPermission = function () {
          if (this.name !== 'a.opml') return Promise.resolve('granted');
          return new Promise(resolve => { window.__grant = resolve; });
        };
      }, race);
      await button.click();
      await waitFn(pg, () => !!(window.__finishRead || window.__grant));
      await pg.evaluate(() => dismissWelcome());
      return pg;
    }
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

  const reopenStatus = async (t, granted, changed) => {
    const pg = await start(t, { legacy: true });
    await open(pg, 'a.opml', 'ONLY-A');
    await edit(pg, 'on disk');
    await save(pg);
    const disk = await read(pg, 'a.opml');
    assert.match(disk, /on disk/);
    if (changed) await edit(pg, 'in browser only');
    if (granted) await pg.evaluate(() => sessionStorage.setItem('__allowed', 'granted'));
    await pg.reload();
    if (!granted) {
      await waitFn(pg, () => !!pendingFile);
      await pressReopenIfShown(pg);
    }
    await waitFn(pg, () => !!fileBinding.handle);
    assert.deepEqual(await onScreen(pg), [changed ? 'in browser only' : 'on disk']);
    assert.equal(await read(pg, 'a.opml'), disk, 'reopening never writes');
    await pg.locator('#logo-btn').click();
    const status = await pg.locator('#fm-status').textContent();
    assert.match(status, changed ? /Unsaved changes/ : /All changes saved/);
    assert.equal(await pg.locator('#save-status').getAttribute('data-kind'), changed ? 'unsaved' : 'saved');
    await pg.keyboard.press('Escape');
    if (changed) {
      await save(pg);
      assert.match(await read(pg, 'a.opml'), /in browser only/);
      assert.equal(await pg.locator('#save-status').getAttribute('data-kind'), 'saved');
    }
    assert.deepEqual(pg.__errs, []);
  };
  test('file binding: standalone status after silent reopen distinguishes browser-only edits', { skip: skip() }, async t => {
    await reopenStatus(t, true, true);
  });
  test('file binding: standalone status after Reopen permission distinguishes browser-only edits', { skip: skip() }, async t => {
    await reopenStatus(t, false, true);
  });
  test('file binding: standalone status after reopening a matching copy stays saved', { skip: skip() }, async t => {
    await reopenStatus(t, true, false);
  });

  test('file binding: Reopen must not bind a replacement document at the old path', { skip: skip() }, async t => {
    const pg = await reloadedWithBanner(t);
    const other = await read(pg, 'b.opml');
    await pg.evaluate(async bytes => {
      const w = await (await window.__disk('a.opml')).createWritable();
      await w.write(bytes); await w.close();
      lastAutosaveSavedAt = () => Date.now() + 60000;   // a newer browser clock cannot prove identity
      await reopenPendingFile();
    }, other);
    assert.deepEqual(await onScreen(pg), ['ONLY-A saved']);
    assert.equal(await pg.evaluate(() => currentSaveRoute()), 'pick');
    await save(pg);
    assert.equal(await read(pg, 'a.opml'), other);
    assert.match(await read(pg, 'c.opml'), /ONLY-A saved/);
    assert.deepEqual(pg.__errs, []);
  });

  test('file binding: Reopen leaves newer changes to the same document untouched', { skip: skip() }, async t => {
    const pg = await reloadedWithBanner(t);
    const changed = (await read(pg, 'a.opml')).replace('ONLY-A saved', 'external edit');
    assert.match(changed, /external edit/);
    await pg.evaluate(async bytes => {
      const w = await (await window.__disk('a.opml')).createWritable();
      await w.write(bytes); await w.close();
      await reopenPendingFile();
    }, changed);
    assert.deepEqual(await onScreen(pg), ['ONLY-A saved']);
    assert.equal(await pg.evaluate(() => currentSaveRoute()), 'pick');
    await save(pg);
    assert.equal(await read(pg, 'a.opml'), changed);
    assert.match(await read(pg, 'c.opml'), /ONLY-A saved/);
    assert.deepEqual(pg.__errs, []);
  });

  test('file binding: an unreadable Reopen target stays detached and the browser copy survives', { skip: skip() }, async t => {
    const pg = await reloadedWithBanner(t);
    const original = await read(pg, 'a.opml');
    await pg.evaluate(async () => {
      pendingFile.getFile = async () => { throw new DOMException('Missing', 'NotFoundError'); };
      await reopenPendingFile();
    });
    assert.match(await pg.locator('#flash-hint').textContent(), /Could not read/);
    assert.deepEqual(await onScreen(pg), ['ONLY-A saved']);
    assert.equal(await pg.evaluate(() => currentSaveRoute()), 'pick');
    await save(pg);
    assert.equal(await read(pg, 'a.opml'), original);
    assert.match(await read(pg, 'c.opml'), /ONLY-A saved/);
    assert.deepEqual(pg.__errs, []);
  });

  async function lateReopenRead(t, legacy) {
    const pg = await reloadedWithBanner(t, legacy ? null : 'read');
    const before = pg.__beforeReopen ?? await read(pg, 'a.opml');
    await pg.evaluate(async () => {
      if (USE_DOCUMENT_REVISIONS) return;
      const old = pendingFile;
      const get = old.getFile.bind(old);
      let started;
      const reading = new Promise(resolve => { started = resolve; });
      old.getFile = () => new Promise(resolve => {
        window.__finishRead = () => resolve(get());
        started();
      });
      window.__reopening = reopenPendingFile();
      await Promise.race([reading, window.__reopening.then(() => { throw Error('expected a pending read'); })]);
    });
    await open(pg, 'b.opml', 'ONLY-B');
    await pg.evaluate(async () => { window.__finishRead(); await window.__reopening; });
    await waitFn(pg, () => !window.__reopenButton?.disabled);
    assert.doesNotMatch(await pg.evaluate(() => document.getElementById('flash-hint')?.textContent || ''), /changed elsewhere|Could not read the file/);
    await edit(pg, 'B only'); await save(pg);
    assert.equal(await read(pg, 'a.opml'), before);
    assert.match(await read(pg, 'b.opml'), /B only/);
    assert.deepEqual(pg.__errs, []);
  }
  test('file binding: a late Reopen read cannot redirect a newer document to the old file', { skip: skip() }, async t => {
    await lateReopenRead(t, false);
    await lateReopenRead(t, true);
  });

  const reloadSameName = async (t, copy) => {
    const pg = await start(t, { legacy: true });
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
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('file-binding'); docLocation.resume(dir);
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
    // Another tab can replace just the remembered handle while the browser copy stays put.
    const pg = await reloadedWithBanner(t);
    await pg.evaluate(async () => {
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('copy', { create: true });
      const handle = await dir.getFileHandle('a.opml', { create: true });
      const w = await handle.createWritable();
      await w.write(toOpml(root)); await w.close();
      await idbSet(LASTFILE_KEY, { handle, name: handle.name, standaloneKey: 'another-tab' });
    });
    await pg.reload();
    await waitFn(pg, () => typeof _opfsReconciled !== 'undefined' && _opfsReconciled);
    await pg.evaluate(() => idbGet(LASTFILE_KEY).then(() => true));
    await settle(pg);
    assert.deepEqual(await onScreen(pg), ['ONLY-A saved']);
    assert.equal(await pg.evaluate(() => !!pendingFile || !!fileBinding.handle), false, 'no offer to reopen an identical copy');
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

  async function lateReopenPermission(t, legacy) {
    const pg = await reloadedWithBanner(t, legacy ? null : 'permission');
    const a = pg.__beforeReopen ?? await read(pg, 'a.opml');
    await pg.evaluate(() => {
      if (USE_DOCUMENT_REVISIONS) return;
      FileSystemHandle.prototype.requestPermission = () => new Promise(resolve => { window.__grant = resolve; });
      const get = pendingFile.getFile.bind(pendingFile);
      pendingFile.getFile = () => { window.__readOld = true; return get(); };
      window.__answer = reopenPendingFile();
    });
    await open(pg, 'b.opml', 'ONLY-B');
    await pg.evaluate(async () => { window.__grant('granted'); await window.__answer; });
    await waitFn(pg, () => !window.__reopenButton?.disabled);
    assert.equal(await pg.evaluate(() => !!window.__readOld), false, 'stale permission must not even read A');
    await edit(pg, 'ONLY-B edited');
    await save(pg);
    assert.equal(await read(pg, 'a.opml'), a);
    assert.match(await read(pg, 'b.opml'), /ONLY-B edited/);
    assert.equal(await pg.evaluate(() => window.__savePickers), 0);
    assert.deepEqual(pg.__errs, []);
  }
  test('file binding: a late Reopen permission cannot unbind B or give it the file of A', { skip: skip() }, async t => {
    await lateReopenPermission(t, false);
    await lateReopenPermission(t, true);
  });

  test('file binding: a Reopen banner left from A cannot send a new document into the file of A', { skip: skip() }, async t => {
    const pg = await reloadedWithBanner(t);
    const a = await read(pg, 'a.opml');
    await menu(pg, '#btn-new');
    await pg.getByRole('button', { name: 'New document', exact: true }).click();
    await pg.getByRole('button', { name: 'Create', exact: true }).click();
    await waitFn(pg, () => docIsBlank(root) && !fileBinding.handle);
    assert.equal(await pg.evaluate(() => !!pendingFile), false, 'New retires the previous Reopen offer');
    await pressReopenIfShown(pg);
    await edit(pg, 'ONLY-NEW');
    await save(pg);
    assert.equal(await read(pg, 'a.opml'), a, 'the file of A is untouched');
    assert.match(await read(pg, 'c.opml'), /ONLY-NEW/, 'and the new document went where the user chose');
    assert.deepEqual(pg.__errs, []);
  });

  // A lives only in the browser. Opening B replaces it, and Restore earlier version brings it back.
  const replacedByB = async (t, opts) => {
    const pg = await start(t, { ...opts, legacy: true });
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
  const withOlderVersion = async (t, legacy = false) => {
    const pg = await start(t, { legacy });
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
    const other = await withOlderVersion(t, true);
    const snapshot = await other.evaluate(() => localStorage.getItem(AUTOSAVE_PREV_KEY));
    const pg = await start(t, { legacy: true });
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
    const name = await pg.evaluate(() => docLocation.name);
    assert.match(name, /^renamed\b/, 'precondition: the rename ran');
    await save(pg);
    await restore(pg, 'ONLY-B second');
    await save(pg);
    assert.match(await read(pg, name), /ONLY-B second/, 'the renamed file has the restored version');
    assert.equal(await pg.evaluate(() => docLocation.name), name, 'and the document is still called what the user called it');
    assert.equal(await pg.evaluate(() => window.__savePickers), 0, 'nothing to ask');
    assert.deepEqual(pg.__errs, []);
  });

  const folderWritten = pg => waitFn(pg, () => !_wsWriting && !(fileBinding.folderHandle && documentEdits.dirty));

  test('document location: delayed boot permission cannot displace a newly connected folder', { skip: skip() }, async t => {
    for (const answer of ['prompt', 'granted', 'error', 'read']) {
      const pg = await start(t, { legacy: true });
      await pg.evaluate(async () => {
        const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('file-binding');
        await idbSet(WORKSPACE_KEY, { dir, name: 'a.opml', id: 'old' });
      });
      await pg.addInitScript(pauseRead => {
        const proto = FileSystemDirectoryHandle.prototype;
        const get = proto.getFileHandle;
        if (pauseRead) proto.getFileHandle = async function (...args) {
          if (this.name === 'file-binding') {
            proto.getFileHandle = get;
            await new Promise(resolve => { window.__answer = resolve; });
          }
          return get.apply(this, args);
        };
        FileSystemDirectoryHandle.prototype.queryPermission = function() {
          if (pauseRead) return Promise.resolve('granted');
          return new Promise((resolve, reject) => {
            window.__answer = value => value === 'error' ? reject(Error('old folder gone')) : resolve(value);
          });
        };
      }, answer === 'read');
      await pg.reload();
      await waitFn(pg, () => !!window.__answer && _opfsReconciled);
      await pg.evaluate(async () => {
        if (_welcomeOpen) dismissWelcome();
        const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('new-folder', { create: true });
        window.showDirectoryPicker = async () => dir;
        await connectWorkspace();
        if (docLocation.directory !== dir || !fileBinding.folderHandle) throw Error('new folder not connected');
      });
      await pg.evaluate(value => window.__answer(value), answer);
      await settle(pg);
      const state = await pg.evaluate(async () => {
        const stored = await idbGet(WORKSPACE_KEY);
        const file = fileBinding.folderHandle;
        return [docLocation.directory?.name, docLocation.pending?.name || null, stored?.dir.name,
          file && await stored.dir.resolve(file)];
      });
      assert.equal(state[3]?.length, 1, answer + ': active file must belong to the new folder');
      assert.deepEqual(state.slice(0, 3), ['new-folder', null, 'new-folder'], answer);
      await edit(pg, 'written after ' + answer);
      await folderWritten(pg);
      assert.match(await pg.evaluate(async () => (await fileBinding.folderHandle.getFile()).text()), /written after/);
      assert.deepEqual(await onScreen(pg), ['written after ' + answer]);
      assert.match(await read(pg, 'a.opml'), /ONLY-A/);
      assert.deepEqual(pg.__errs, []);
    }
  });

  test('file versions: disconnect retains the folder fingerprint until a manual save commits', { skip: skip() }, async t => {
    const pg = await start(t);
    await open(pg, 'a.opml', 'ONLY-A');
    await pg.evaluate(async () => {
      docLocation.resume(await (await navigator.storage.getDirectory()).getDirectoryHandle('file-binding'));
      fileBinding.folder(fileBinding.handle);
      await anchorWorkspaceFile();
      root.children[0].text = 'written in folder'; markDirty(); cancelPendingAutosave();
      await flushWorkspaceFile();
      await disconnectWorkspace();
    });
    assert.match(await read(pg, 'a.opml'), /written in folder/);
    await edit(pg, 'after disconnect');
    await pg.evaluate(() => saveFile());
    assert.match(await read(pg, 'a.opml'), /after disconnect/);
    await edit(pg, 'local revision');
    const outside = (await read(pg, 'a.opml')).replace('after disconnect', 'outside revision');
    await pg.evaluate(async text => {
      const w = await (await window.__disk('a.opml')).createWritable();
      await w.write(text); await w.close();
      await saveFile();
    }, outside);
    assert.equal(await read(pg, 'a.opml'), outside);
    assert.deepEqual(await onScreen(pg), ['local revision']);
    assert.equal(await pg.evaluate(() => unsavedToDisk()), true);
    assert.deepEqual(pg.__errs, []);
  });

  test('file binding: Save after disconnect outlasts a pending folder move, even when the move fails', { skip: skip() }, async t => {
    for (const pause of ['move', 'failed move', 'anchor read']) {
      const pg = await start(t);
      await open(pg, 'a.opml', 'ONLY-A');
      const result = await pg.evaluate(async pause => {
        docLocation.resume(await (await navigator.storage.getDirectory()).getDirectoryHandle('file-binding'));
        fileBinding.folder(fileBinding.handle);
        await anchorWorkspaceFile();
        const proto = FileSystemFileHandle.prototype;
        const move = proto.move, create = proto.createWritable;
        let release, held, opened = false;
        const gate = new Promise(resolve => { release = resolve; });
        const moving = new Promise(resolve => { held = resolve; });
        proto.move = async function (...args) {
          if (pause === 'anchor read') {
            await move.apply(this, args);
            const read = proto.getFile;
            proto.getFile = async function () {
              proto.getFile = read;
              held();
              await gate;
              return read.call(this);
            };
            return;
          }
          held();
          await gate;
          if (pause === 'failed move') throw new Error('simulated failed move');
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
        return { overlapped, dirty: documentEdits.dirty };
      }, pause);
      assert.match(await read(pg, 'a.opml'), /version two/, pause);
      assert.deepEqual(result, { overlapped: false, dirty: false });
      assert.deepEqual(pg.__errs, []);
    }
  });

  // S12: the folder still remembers a.opml, but the document on screen now lives in another file. Both
  // carry one identity, as a copied file and a Save As do. Files outside the folder are in `elsewhere`.
  const elsewhere = (pg, name) => pg.evaluate(async n => (await (await (await (await navigator.storage.getDirectory())
    .getDirectoryHandle('elsewhere', { create: true })).getFileHandle(n, { create: true })).getFile()).text(), name);
  const inFolder = async t => {
    const pg = await start(t, { legacy: true });
    await pg.evaluate(async () => {
      const top = await navigator.storage.getDirectory();
      const dir = await top.getDirectoryHandle('file-binding');
      const out = await top.getDirectoryHandle('elsewhere', { create: true });
      window.showDirectoryPicker = async () => dir;
      window.showOpenFilePicker = async () => [await out.getFileHandle(window.__open)];
      window.showSaveFilePicker = async () => { window.__savePickers++; return out.getFileHandle(window.__saveTo, { create: true }); };
    });
    await menu(pg, '#btn-workspace');
    await waitFn(pg, async () => !!fileBinding.folderHandle && !!(await idbGet(WORKSPACE_KEY)));
    await settle(pg);
    assert.equal(await pg.evaluate(() => switchWorkspaceDoc('a.opml')), true, 'precondition: a.opml opened from the folder');
    await edit(pg, 'ONLY-A online');
    await folderWritten(pg);
    assert.match(await read(pg, 'a.opml'), /ONLY-A online/, 'precondition: the folder autosaves');
    assert.equal(await pg.evaluate(async () => (await idbGet(WORKSPACE_KEY)).name), 'a.opml');
    return pg;
  };
  // The next folder write fails, so the app lets go of the folder and offers Reconnect.
  const loseFolder = async pg => {
    await pg.evaluate(() => { docLocation.directory.getFileHandle = async () => { throw new DOMException('Access lost', 'NotAllowedError'); }; });
    await edit(pg, 'ONLY-A as access was lost');
    await waitFn(pg, () => !fileBinding.folderHandle && !fileBinding.handle && !!docLocation.pending);
    assert.match(await read(pg, 'a.opml'), /ONLY-A online/, 'precondition: that edit never reached the folder');
  };
  // `reload`: the browser still allows the folder. `reconnect`: the user presses Reconnect folder.
  const comeBack = async (pg, how) => {
    if (how === 'reload' || how === 'reload, then reconnect') {
      await pg.evaluate(allowed => { if (allowed) sessionStorage.setItem('__allowed', 'granted'); }, how === 'reload');
      await pg.reload();
      await waitFn(pg, () => typeof _opfsReconciled !== 'undefined' && _opfsReconciled);
      await waitFn(pg, async () => !!fileBinding.folderHandle || !!docLocation.pending || !(await idbGet(WORKSPACE_KEY)));
    } else await pg.evaluate(() => { if (docLocation.pending) delete docLocation.pending.getFileHandle; });
    if (how !== 'reload') {
      await pg.locator('#logo-btn').click();
      if (await pg.locator('#btn-workspace').getAttribute('data-ws-action') === 'reconnect') {
        await pg.locator('#btn-workspace').click();
        await waitFn(pg, () => !!fileBinding.folderHandle);
      } else await pg.keyboard.press('Escape');
    }
    await settle(pg);
    await folderWritten(pg);   // whatever the return decided to write is in the file
  };
  const places = async (t, pg, away) => {
    const files = { 'a.opml': await read(pg, 'a.opml'), 'b.opml': await read(pg, 'b.opml') };
    if (away) files['elsewhere/' + away] = await elsewhere(pg, away);   // it may share a name with a folder file
    const now = await pg.evaluate(files => ({
      files: Object.fromEntries(Object.entries(files).map(([n, x]) => [n, fromOpml(x).children.map(c => c.text)])),
      screen: root.children.map(n => n.text),
      savesTo: (fileBinding.folderHandle ? 'folder: ' : 'file: ') + (fileBinding.handle ? fileBinding.handle.name : 'none'),
      restore: earlierVersionForCurrentDoc()?.root.children.map(n => n.text) ?? null,
    }), files);
    t.diagnostic(JSON.stringify(now));
    return { ...now, bytes: files };
  };
  // `meanwhile` runs after the last offline edit and before the folder comes back.
  const folderFileIsLeftAlone = async (t, pg, away, how, meanwhile = async () => {}) => {
    await edit(pg, 'ONLY-AWAY saved');
    await save(pg);
    await edit(pg, 'ONLY-AWAY offline');   // in the browser only
    await meanwhile(pg);
    const a = await read(pg, 'a.opml'), b = await read(pg, 'b.opml');
    const file = await elsewhere(pg, away);
    assert.match(file, /ONLY-AWAY saved/, 'precondition: the document has its own file');
    assert.deepEqual(await pg.evaluate(() => [fileBinding.handle.name, fileBinding.folderHandle]), [away, null]);
    await comeBack(pg, how);
    const now = await places(t, pg, away);
    const held = [now.screen, now.restore, ...Object.values(now.files)].flat();
    assert.deepEqual({
      'a.opml untouched': now.bytes['a.opml'] === a,
      'b.opml untouched': now.bytes['b.opml'] === b,
      'own file kept its text': now.files['elsewhere/' + away].some(x => x.startsWith('ONLY-AWAY')),
      'offline edit survives': held.includes('ONLY-AWAY offline'),
    }, { 'a.opml untouched': true, 'b.opml untouched': true, 'own file kept its text': true, 'offline edit survives': true });
    assert.deepEqual(pg.__errs, []);
    return { now, a };
  };

  const openCopy = async (pg, name) => {
    await pg.evaluate(async name => {
      const doc = mkRoot(); doc.docId = root.docId; doc.children = [mkNode('ONLY-AWAY copy')];
      const out = await (await navigator.storage.getDirectory()).getDirectoryHandle('elsewhere', { create: true });
      const w = await (await out.getFileHandle(name, { create: true })).createWritable();
      await w.write(toOpml(doc)); await w.close();
    }, name);
    await open(pg, name, 'ONLY-AWAY copy');
  };
  // The folder file is on screen, and the copy it replaced comes back whole and asks for a file of its own.
  const copyOpenedBesideTheFolder = async (t, how, name = 'copy.opml', meanwhile) => {
    const pg = await inFolder(t);
    await openCopy(pg, name);
    const { now, a } = await folderFileIsLeftAlone(t, pg, name, how, meanwhile);
    assert.deepEqual([now.screen, now.savesTo, now.restore], [now.files['a.opml'], 'folder: a.opml', ['ONLY-AWAY offline']]);
    assert.match(await pg.locator('#flash-hint').textContent(), /The copy open before was kept: File menu, Restore earlier version/);
    await pg.evaluate(() => { window.__savePickers = 0; });
    await restore(pg, 'ONLY-AWAY offline');
    await save(pg);
    assert.match(await read(pg, 'c.opml'), /ONLY-AWAY offline/, 'the restored copy went where the user chose');
    assert.equal(await pg.evaluate(() => window.__savePickers), 1, 'Save asked once');
    assert.equal(await read(pg, 'a.opml'), a, 'and the folder file is still untouched');
    assert.deepEqual(pg.__errs, []);
  };
  // After Save As the document lives in c.opml, so the old folder must not come back over it.
  const folderIsLetGo = async pg => assert.deepEqual(await pg.evaluate(async () => ({
    dir: docLocation.directory, pending: docLocation.pending, stored: await idbGet(WORKSPACE_KEY) ?? null, screen: root.children.map(n => n.text),
  })), { dir: null, pending: null, stored: null, screen: ['ONLY-AWAY offline'] });
  const saveAsAfterLosingTheFolder = async (t, how) => {
    const pg = await inFolder(t);
    await loseFolder(pg);
    await save(pg);   // no file to write to, so Save asks: c.opml, outside the folder
    assert.equal(await pg.evaluate(() => window.__savePickers), 1, 'precondition: Save asked where');
    await folderFileIsLeftAlone(t, pg, 'c.opml', how);
    await folderIsLetGo(pg);
  };
  const offlineEditsReachTheFolder = async (t, how) => {
    const pg = await inFolder(t);
    await loseFolder(pg);
    await edit(pg, 'ONLY-A offline');
    const b = await read(pg, 'b.opml');
    await comeBack(pg, how);
    const now = await places(t, pg);
    assert.deepEqual([now.files['a.opml'], now.screen, now.savesTo], [['ONLY-A offline'], ['ONLY-A offline'], 'folder: a.opml']);
    assert.equal(now.bytes['b.opml'], b, 'and no other file changed');
    assert.deepEqual(pg.__errs, []);
  };

  test('file binding: S12 restoring a same-named copy after reconnect must detach the folder target', { skip: skip() }, async t => {
    const pg = await inFolder(t);
    const original = await read(pg, 'a.opml');
    await pg.evaluate(async bytes => {
      const out = await (await navigator.storage.getDirectory()).getDirectoryHandle('elsewhere');
      const copy = await out.getFileHandle('a.opml', { create: true });
      const w = await copy.createWritable();
      await w.write(bytes); await w.close();
    }, original);
    await open(pg, 'a.opml', 'ONLY-A online');
    await waitFn(pg, () => !!fileBinding.handle && !fileBinding.folderHandle);
    await edit(pg, 'copy only');
    await comeBack(pg, 'reload, then reconnect');
    assert.equal(await read(pg, 'a.opml'), original);
    assert.deepEqual(await onScreen(pg), ['ONLY-A online']);
    await restore(pg, 'copy only');
    assert.equal(await pg.evaluate(() => !fileBinding.folderHandle && !fileBinding.handle), true);
    await save(pg, { to: 'recovered.opml' });
    assert.match(await read(pg, 'recovered.opml'), /copy only/);
    assert.equal(await read(pg, 'a.opml'), original);
    assert.equal(await elsewhere(pg, 'a.opml'), original);
    assert.deepEqual(pg.__errs, []);
  });

  test('file binding: S12 a copy opened beside the folder cannot overwrite the folder file after a reload', { skip: skip() }, async t => {
    await copyOpenedBesideTheFolder(t, 'reload');
  });
  test('file binding: S12 a copy opened beside the folder cannot overwrite the folder file after Reconnect', { skip: skip() }, async t => {
    await copyOpenedBesideTheFolder(t, 'reload, then reconnect');
  });
  test('file binding: S12 Save As after losing the folder cannot overwrite the folder file after a reload', { skip: skip() }, async t => {
    await saveAsAfterLosingTheFolder(t, 'reload');
  });
  test('file binding: S12 Save As after losing the folder cannot overwrite the folder file after Reconnect', { skip: skip() }, async t => {
    await saveAsAfterLosingTheFolder(t, 'reconnect');
  });
  test('file binding: S12 control, #1786 offline edits still reach the folder file after a reload', { skip: skip() }, async t => {
    await offlineEditsReachTheFolder(t, 'reload');
  });
  test('file binding: S12 control, #1786 offline edits still reach the folder file after Reconnect', { skip: skip() }, async t => {
    await offlineEditsReachTheFolder(t, 'reconnect');
  });

  test('file binding: S12 a copy with the same name as the folder file cannot overwrite it after a reload', { skip: skip() }, async t => {
    await copyOpenedBesideTheFolder(t, 'reload', 'a.opml');
  });

  test('file binding: S12 the folder file still opens when the durable copy lands during the reopen', { skip: skip() }, async t => {
    const pg = await inFolder(t);
    await openCopy(pg, 'copy.opml');
    // Hold the durable copy until a restore point is being stored, and that until the copy has landed.
    await pg.addInitScript(() => {
      const until = (test, ms) => new Promise(done => {
        const end = Date.now() + ms, look = () => test() || Date.now() > end ? done() : setTimeout(look, 10); look();
      });
      let storing = false;
      const getFile = FileSystemFileHandle.prototype.getFile;
      FileSystemFileHandle.prototype.getFile = async function () {
        if (this.name === 'autosave.json') await until(() => storing, 1500);
        return getFile.call(this);
      };
      const request = navigator.locks.request.bind(navigator.locks);
      navigator.locks.request = async (name, ...rest) => {
        if (name === 'pl-prev-store') { storing = true; await until(() => _opfsReconciled, 1500); }
        return request(name, ...rest);
      };
    });
    const { now } = await folderFileIsLeftAlone(t, pg, 'copy.opml', 'reload');
    assert.deepEqual([now.screen, now.savesTo, now.restore], [now.files['a.opml'], 'folder: a.opml', ['ONLY-AWAY offline']]);
  });

  test('file binding: S12 a newer folder file does not drop the offline edit of a copy', { skip: skip() }, async t => {
    await copyOpenedBesideTheFolder(t, 'reload', 'copy.opml', async pg => {
      await pg.evaluate(async () => {
        const doc = mkRoot(); doc.docId = root.docId; doc.children = [mkNode('ONLY-A from another device')];
        const w = await (await window.__disk('a.opml')).createWritable();
        await w.write(toOpml(doc)); await w.close();
      });
    });
  });

  test('file binding: S12 a copy that cannot be kept stays on screen and the folder file is left alone', { skip: skip() }, async t => {
    const pg = await inFolder(t);
    await openCopy(pg, 'copy.opml');
    await edit(pg, 'ONLY-AWAY offline');
    const a = await read(pg, 'a.opml');
    // Storage is full for restore points only, from the next start on.
    await pg.addInitScript(() => {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k, v) {
        if (k === 'pointliner_autosave_prev') throw new DOMException('Full', 'QuotaExceededError');
        return set.call(this, k, v);
      };
    });
    await pg.reload();
    await waitFn(pg, () => typeof _opfsReconciled !== 'undefined' && _opfsReconciled && !!docLocation.pending);
    await menu(pg, '#btn-workspace');
    await waitFn(pg, () => /could not be kept/.test(document.getElementById('flash-hint')?.textContent));
    await settle(pg);
    assert.deepEqual(await onScreen(pg), ['ONLY-AWAY offline']);
    assert.equal(await pg.evaluate(() => fileBinding.folderHandle), null, 'the document is not tied to the folder file');
    await edit(pg, 'ONLY-AWAY typed after');
    assert.equal(await read(pg, 'a.opml'), a, 'the folder file is untouched');
    assert.deepEqual(pg.__errs, []);
  });

  test('file binding: S12 Save As from an unreadable folder file cannot overwrite it once it is repaired', { skip: skip() }, async t => {
    const pg = await inFolder(t);
    const a = await read(pg, 'a.opml');
    const put = text => pg.evaluate(async text => {
      const w = await (await window.__disk('a.opml')).createWritable(); await w.write(text); await w.close();
    }, text);
    await put('<opml');
    await pg.evaluate(() => sessionStorage.setItem('__allowed', 'granted'));
    await pg.reload();
    await waitFn(pg, () => typeof _opfsReconciled !== 'undefined' && _opfsReconciled && !!docLocation.directory);
    await waitFn(pg, () => /Could not read/.test(document.getElementById('flash-hint')?.textContent));
    await settle(pg);
    assert.deepEqual(await onScreen(pg), ['ONLY-A online'], 'precondition: the browser copy is on screen');
    await save(pg, { row: '#btn-save-as' });
    await put(a);
    await edit(pg, 'ONLY-AWAY offline');
    const repaired = await read(pg, 'a.opml');
    await comeBack(pg, 'reload');
    const now = await places(t, pg);
    assert.equal(now.bytes['a.opml'], repaired, 'the repaired file is untouched');
    assert.ok([now.screen, now.restore].flat().includes('ONLY-AWAY offline'), 'and the edit is not lost');
    assert.deepEqual(pg.__errs, []);
  });

  test('file binding: S12 a cancelled or failed Save As keeps the folder waiting for the offline edits', { skip: skip() }, async t => {
    const pg = await inFolder(t);
    await loseFolder(pg);
    await edit(pg, 'ONLY-A offline');
    const waiting = await pg.evaluate(async () => {
      const state = async () => [!!docLocation.pending, fileBinding.handle, (await idbGet(WORKSPACE_KEY))?.name, documentEdits.dirty];
      const out = [];
      window.showSaveFilePicker = async () => {   // slower than a refusal, as a person is
        await new Promise(r => setTimeout(r, 400)); throw new DOMException('Cancelled', 'AbortError');
      };
      await saveAsFile(); out.push(await state());
      window.showSaveFilePicker = async () => ({ name: 'c.opml', createWritable: async () => { throw new Error('disk full'); } });
      await saveAsFile(); out.push(await state());
      return out;
    });
    assert.deepEqual(waiting, [[true, null, 'a.opml', true], [true, null, 'a.opml', true]]);
    await comeBack(pg, 'reconnect');
    const now = await places(t, pg);
    assert.deepEqual([now.files['a.opml'], now.savesTo], [['ONLY-A offline'], 'folder: a.opml']);
    assert.deepEqual(pg.__errs, []);
  });

  const saveState = pg => pg.evaluate(() => [document.getElementById('save-status').dataset.kind, unsavedToDisk(),
    document.getElementById('toolbar-row').classList.contains('dirty')]);

  // The folder's own autosave can mark the document saved while Save As is still writing the older text.
  test('file binding: Save As that misses letters only the folder got says unsaved, and the next Save writes them', { skip: skip() }, async t => {
    const pg = await inFolder(t);
    await pg.evaluate(() => {
      const pick = window.showSaveFilePicker;
      const gate = new Promise(resolve => { window.__release = resolve; });
      window.showSaveFilePicker = async () => {
        const file = await pick();
        file.createWritable = async () => {
          const w = await FileSystemFileHandle.prototype.createWritable.call(file), close = w.close.bind(w);
          w.close = async () => { window.__closing = true; await gate; return close(); };
          return w;
        };
        return file;
      };
      window.__saveTo = 'c.opml';
    });
    await menu(pg, '#btn-save-as');
    await waitFn(pg, () => window.__closing === true);
    await edit(pg, 'ONLY-A typed meanwhile');
    await folderWritten(pg);
    assert.match(await read(pg, 'a.opml'), /ONLY-A typed meanwhile/, 'precondition: the folder file has the new letters');
    assert.equal(await pg.evaluate(() => documentEdits.dirty), false, 'precondition: so the document counted as saved');

    await pg.evaluate(() => window.__release());
    await pg.locator('#flash-hint', { hasText: /as a standalone file/ }).waitFor();
    assert.deepEqual(await pg.evaluate(() => [fileBinding.handle?.name, fileBinding.folderHandle, docLocation.directory]), ['c.opml', null, null]);
    const first = await elsewhere(pg, 'c.opml');
    assert.ok(first.includes('ONLY-A online') && !first.includes('typed meanwhile'), 'precondition: the new file has the older text');
    assert.deepEqual(await saveState(pg), ['unsaved', true, true], 'the new file lacks them, so the page must say so');

    await save(pg);
    assert.match(await elsewhere(pg, 'c.opml'), /ONLY-A typed meanwhile/);
    assert.deepEqual((await saveState(pg)).slice(1), [false, false]);
    assert.deepEqual(pg.__errs, []);
  });

  test('file binding: an older version restored over its own file is unsaved until Save writes it', { skip: skip() }, async t => {
    const pg = await withOlderVersion(t);
    await restore(pg, 'ONLY-B second');
    assert.deepEqual(await saveState(pg), ['unsaved', true, true]);
    await waitFn(pg, () => !_savePending);
    assert.deepEqual(await saveState(pg), ['unsaved', true, true], 'the browser copy landing does not save the file');
    assert.match(await read(pg, 'b.opml'), /ONLY-B third/, 'precondition: the file still has the newer version');
    await save(pg);
    assert.match(await read(pg, 'b.opml'), /ONLY-B second/);
    assert.deepEqual(await saveState(pg), ['saved', false, false]);
    assert.deepEqual(pg.__errs, []);
  });

  // The switch saves A itself and cancels A's waiting autosave, so nothing is left to end "Saving…" on B.
  test('file binding: switching documents while an autosave waits does not leave the next one saying Saving', { skip: skip() }, async t => {
    const pg = await inFolder(t);
    const tab = name => pg.locator(`#doc-tabs .doc-tab[data-name="${name}"] .doc-tab-name`);
    const go = async (name, text) => {
      await tab(name).click();
      await waitFn(pg, ([n, x]) => docLocation.name === n && root.children[0].text.startsWith(x), [name, text]);
    };
    const type = async letters => {
      await pg.evaluate(() => focusNodeAtOffset(root.children[0].id, 0));
      await pg.keyboard.press('End');
      await pg.keyboard.type(letters);
    };
    const idle = () => waitFn(pg, () => autosaveTimer === null && !_autosaveIdleCancel && !_wsWriting);
    const says = () => pg.evaluate(() => document.querySelector('#save-status .ss-text').textContent);
    assert.equal(await pg.evaluate(() => switchWorkspaceDoc('b.opml')), true, 'precondition: both documents have a tab');
    const b = await read(pg, 'b.opml');

    await go('a.opml', 'ONLY-A');
    await type(' slow');
    await waitFn(pg, () => !_savePending);
    await folderWritten(pg);
    await go('b.opml', 'ONLY-B');
    await idle(); await settle(pg);
    const seen = { control: await says() };

    await go('a.opml', 'ONLY-A');
    // Hold the idle queue, so the autosave is still waiting at the switch on any machine.
    await pg.evaluate(() => { window.__idleQueue = window.requestIdleCallback; window.requestIdleCallback = () => 0; });
    await type(' quick');
    assert.deepEqual(await pg.evaluate(() => [_savePending, autosaveTimer !== null]), [true, true], 'precondition: an autosave is waiting');
    await go('b.opml', 'ONLY-B');
    await pg.evaluate(() => { window.requestIdleCallback = window.__idleQueue; });
    await idle(); await settle(pg);
    seen.quick = await says();
    // Longer than the autosave pause (800 ms) and its idle deadline (1 s) together.
    await pg.evaluate(() => new Promise(resolve => setTimeout(resolve, 2500)));
    await idle();
    seen.later = await says();
    const files = [await read(pg, 'a.opml'), await read(pg, 'b.opml')];
    assert.match(files[0], /slow quick/, 'the letters typed just before the switch are in the file of A');
    assert.equal(files[1], b, 'and the file of B is untouched');
    assert.equal(await pg.evaluate(() => documentEdits.dirty), false);

    await type(' next');
    await waitFn(pg, () => autosaveTimer === null && !documentEdits.dirty);
    seen.afterNextEdit = await says();
    t.diagnostic(JSON.stringify(seen));
    assert.deepEqual(pg.__errs, []);
    assert.equal(seen.control, 'Saved to folder', 'control: a switch after the autosave landed');
    assert.equal(seen.afterNextEdit, seen.control, 'the next edit still reaches a saved state');
    assert.deepEqual([seen.quick, seen.later], [seen.control, seen.control], 'nothing is being saved, so the page must not say it is');
  });
}
