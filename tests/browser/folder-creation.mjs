import assert from 'node:assert/strict';

export function registerFolderCreationTests({ test, skip, swOrigin, newTestContext, bootIn, waitFn }) {
  async function race(t, action) {
    const origin = swOrigin();
    const url = await origin.listen();
    t.after(() => origin.close());
    const ctx = await newTestContext({ serviceWorkers: 'block' });
    t.after(() => ctx.close());
    const a = await bootIn(ctx, url), b = await bootIn(ctx, url);
    for (const pg of [a, b]) {
      await pg.evaluate(async () => {
        const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('create', { create: true });
        docLocation.connect(dir);
        const doc = mkRoot(); doc.children = [mkNode('First document')];
        adoptDoc(doc, { fileName: 'ideas.opml' });
        startWorkspaceWatch = refreshWorkspaceIndex = () => {};
        openReconcileDialog = async () => 'later';
      });
    }
    if (action === 'connect' || action === 'rename') await a.evaluate(async action => {
      const dir = docLocation.directory;
      if (action === 'connect') {
        docLocation.disconnect();
        window.showDirectoryPicker = async () => dir;
      } else {
        await safeWriteOpml(dir, 'old.opml', toOpml(root));
        const file = await dir.getFileHandle('old.opml');
        fileBinding.folder(file);
        docLocation.folderFile(file.name);
        await anchorWorkspaceFile();
      }
    }, action);
    const suffix = action === 'suffix';
    if (suffix) await a.evaluate(() => createWorkspaceNote('ideas'));
    // Pause A before claiming the name, or before publishing a numbered note.
    await a.evaluate(action => {
      const list = listWorkspaceNames;
      const gate = new Promise(resolve => { window.resumeList = resolve; });
      const write = safeWriteOpml;
      if (action === 'suffix') safeWriteOpml = async (...args) => {
        window.listed = true;
        await gate;
        return write(...args);
      };
      else listWorkspaceNames = async dir => {
        const names = await list(dir);
        window.listed = true;
        await gate;
        return names;
      };
      window.first = action === 'note' || action === 'suffix' ? createWorkspaceNote('ideas')
        : action === 'connect' ? connectWorkspace()
        : action === 'rename' ? commitFileName('ideas')
        : action === 'add' ? saveToWorkspaceDoc() : createWorkspaceDocNamed('ideas');
    }, action);
    await waitFn(a, () => window.listed);
    const title = suffix ? 'ideas-2' : 'ideas';
    await b.evaluate(title => {
      window.second = createWorkspaceNote(title).finally(() => { window.done = true; });
    }, title);
    await waitFn(b, async title => window.done ||
      (await navigator.locks.query()).pending.some(l => l.name.endsWith(title + '.opml')), title);
    const firstId = await a.evaluate(async () => {
      resumeList();
      const result = await window.first;
      return result?.docId || root.docId;
    });
    const result = await b.evaluate(async () => {
      const link = await window.second, dir = docLocation.directory;
      const files = {};
      for (const name of await listWorkspaceNames(dir)) {
        const file = await (await dir.getFileHandle(name)).getFile();
        const doc = fromOpml(await file.text());
        files[name] = [doc.docId, doc.children[0]?.id, doc.children[0]?.text];
      }
      return { link, files };
    });
    const { files, link } = result;
    const first = title + '.opml', next = title + '-2.opml';
    assert.deepEqual(Object.keys(files).sort(), (suffix ? ['ideas.opml', first, next] : [first, next]).sort());
    assert.ok(firstId && link.docId !== firstId);
    if (action === 'connect' || action === 'rename') {
      const name = await a.evaluate(() => fileBinding.folderHandle?.name);
      assert.ok(name && name !== link.name);
      assert.equal(files[name][0], firstId);
      assert.equal(files[name][2], 'First document');
      assert.deepEqual(files[link.name], [link.docId, link.nodeId, title]);
      assert.deepEqual([...a.__errs, ...b.__errs], []);
      return;
    }
    assert.equal(files[first][0], firstId);
    assert.equal(link.name, next);
    assert.deepEqual(files[link.name], [link.docId, link.nodeId, title]);
    if (action === 'add') assert.equal(files['ideas.opml'][2], 'First document');
    assert.deepEqual([...a.__errs, ...b.__errs], []);
  }

  test('folder creation: Connect and a linked note retain both documents', { skip: skip() }, t => race(t, 'connect'));
  test('folder creation: rename and a linked note retain both documents', { skip: skip() }, t => race(t, 'rename'));
  test('folder creation: New and a linked note claim separate files', { skip: skip() }, t => race(t, 'new'));
  test('folder creation: Add and a linked note claim separate files', { skip: skip() }, t => race(t, 'add'));
  test('folder creation: simultaneous linked notes both resolve on disk', { skip: skip() }, t => race(t, 'note'));
  test('folder creation: a numbered note and an explicit suffix cannot overwrite each other', { skip: skip() }, t => race(t, 'suffix'));

  test('folder creation: changing folders during listing cancels the linked note', { skip: skip() }, async t => {
    const origin = swOrigin();
    const url = await origin.listen();
    t.after(() => origin.close());
    const ctx = await newTestContext({ serviceWorkers: 'block' });
    t.after(() => ctx.close());
    const pg = await bootIn(ctx, url);
    const result = await pg.evaluate(async () => {
      const dir = await navigator.storage.getDirectory();
      docLocation.connect(dir);
      const replacement = await dir.getDirectoryHandle('other', { create: true });
      const list = listWorkspaceNames;
      listWorkspaceNames = async () => { docLocation.connect(replacement); return []; };
      const note = await createWorkspaceNote('ideas');
      return [note, await list(dir), await list(replacement)];
    });
    assert.deepEqual(result, [null, [], []]);
  });

  test('folder creation: rename waits for a save to the source in another tab', { skip: skip() }, async t => {
    const origin = swOrigin();
    const url = await origin.listen();
    t.after(() => origin.close());
    const ctx = await newTestContext({ serviceWorkers: 'block' });
    t.after(() => ctx.close());
    const a = await bootIn(ctx, url), b = await bootIn(ctx, url);
    for (const pg of [a, b]) {
      await pg.evaluate(async seed => {
        const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('moves', { create: true });
        docLocation.connect(dir);
        startWorkspaceWatch = refreshWorkspaceIndex = scheduleAutosave = () => {};
        if (seed) {
          const doc = mkRoot(); ensureDocId(doc);
          doc.children = [mkNode('First version')];
          await safeWriteOpml(dir, 'old.opml', toOpml(doc));
        }
        const file = await dir.getFileHandle('old.opml');
        const doc = fromOpml(await (await file.getFile()).text());
        adoptDoc(doc, { fileName: file.name, fileHandle: file, workspaceFile: file });
        await anchorWorkspaceFile();
      }, pg === a);
    }
    await a.evaluate(() => {
      const write = safeWriteOpml;
      const gate = new Promise(resolve => { window.resumeWrite = resolve; });
      safeWriteOpml = async (...args) => { window.writing = true; await gate; return write(...args); };
      root.children[0].text = 'Newer version'; markDirty();
      window.saved = writeCurrentWorkspaceFile({ explicit: true });
    });
    await waitFn(a, () => window.writing);
    await b.evaluate(() => {
      window.moved = commitFileName('after').finally(() => { window.finishedMove = true; });
    });
    await waitFn(b, async () => window.finishedMove ||
      (await navigator.locks.query()).pending.some(lock => lock.name.endsWith('old.opml')));
    await a.evaluate(async () => { resumeWrite(); await window.saved; });
    const result = await b.evaluate(async () => {
      await window.moved;
      const dir = docLocation.directory;
      const file = await (await dir.getFileHandle('after.opml')).getFile();
      return [await listWorkspaceNames(dir), fromOpml(await file.text()).children[0].text];
    });
    assert.deepEqual(result, [['after.opml'], 'Newer version']);
    assert.deepEqual([...a.__errs, ...b.__errs], []);
  });
}
