import assert from 'node:assert/strict';

export function registerFolderDeleteTests({ test, skip, swOrigin, newTestContext, bootIn, waitFn }) {
  async function setup(t, peer = false) {
    const origin = swOrigin();
    const url = await origin.listen();
    t.after(() => origin.close());
    const ctx = await newTestContext({ serviceWorkers: 'block' });
    t.after(() => ctx.close());
    const tabs = [await bootIn(ctx, url)];
    if (peer) tabs.push(await bootIn(ctx, url));
    for (const pg of tabs) {
      await pg.evaluate(async seed => {
        const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('deletion', { create: true });
        docLocation.connect(dir);
        startWorkspaceWatch = refreshWorkspaceIndex = scheduleAutosave = () => {};
        openConfirmDialog = async () => true;
        if (seed) for (const name of ['a.opml', 'b.opml']) {
          const doc = mkRoot(); ensureDocId(doc); doc.children = [mkNode(name)];
          await safeWriteOpml(dir, name, toOpml(doc));
        }
        const fh = await dir.getFileHandle('a.opml');
        const doc = fromOpml(await (await fh.getFile()).text());
        adoptDoc(doc, { fileName: fh.name, fileHandle: fh, workspaceFile: fh });
        await anchorWorkspaceFile();
      }, pg === tabs[0]);
    }
    return tabs;
  }

  test('folder delete: an in-flight save in another tab cannot resurrect the file', { skip: skip() }, async t => {
    const [writer, other] = await setup(t, true);
    await writer.evaluate(() => {
      root.children[0].text = 'Saving now'; markDirty();
      const write = safeWriteOpml;
      const gate = new Promise(resolve => { window.releaseWrite = resolve; });
      safeWriteOpml = async (...args) => { window.writing = true; await gate; return write(...args); };
      window.saved = writeCurrentWorkspaceFile({ explicit: true });
    });
    await waitFn(writer, () => window.writing);
    await other.evaluate(() => {
      window.removed = deleteWorkspaceDoc('a.opml').finally(() => { window.done = true; });
    });
    await waitFn(other, async () => window.done ||
      (await navigator.locks.query()).pending.some(l => l.name.endsWith('a.opml')));
    await writer.evaluate(async () => { releaseWrite(); await window.saved; });
    assert.deepEqual(await other.evaluate(async () => [
      await window.removed, await listWorkspaceNames(docLocation.directory), docLocation.name,
    ]), [true, ['b.opml'], 'b.opml']);
    assert.deepEqual([...writer.__errs, ...other.__errs], []);
  });

  test('folder delete: Keep my version cannot recreate a file deleted during the dialog', { skip: skip() }, async t => {
    const [writer, other] = await setup(t, true);
    await writer.evaluate(() => {
      root.children[0].text = 'Unsaved edit'; markDirty();
      openReconcileDialog = () => new Promise(resolve => { window.chooseMine = () => resolve('mine'); });
      window.saving = handleExternalChange(false);
    });
    await waitFn(writer, () => !!window.chooseMine);
    assert.equal(await other.evaluate(() => deleteWorkspaceDoc('a.opml')), true);
    const result = await writer.evaluate(async () => {
      chooseMine(); await window.saving;
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('deletion');
      return [await listWorkspaceNames(dir), root.children[0].text, documentEdits.dirty];
    });
    assert.deepEqual(result, [['b.opml'], 'Unsaved edit', true]);
  });

  test('folder delete: changing folders invalidates an outstanding confirmation', { skip: skip() }, async t => {
    const [pg] = await setup(t);
    const got = await pg.evaluate(async () => {
      const dir = docLocation.directory;
      const other = await dir.getDirectoryHandle('other', { create: true });
      await safeWriteOpml(other, 'b.opml', toOpml(root));
      openConfirmDialog = async () => { docLocation.connect(other); return true; };
      return [await deleteWorkspaceDoc('b.opml'), await listWorkspaceNames(dir), await listWorkspaceNames(other)];
    });
    assert.deepEqual(got, [false, ['a.opml', 'b.opml'], ['b.opml']]);
  });

  test('folder delete: waiting for the restore point never detaches the next document', { skip: skip() }, async t => {
    const [pg] = await setup(t);
    const got = await pg.evaluate(async () => {
      const dir = docLocation.directory;
      const next = await dir.getFileHandle('b.opml');
      const doc = fromOpml(await (await next.getFile()).text());
      const stash = stashPayloadAsPrev;
      let release, notify;
      const waiting = new Promise(resolve => { notify = resolve; });
      const gate = new Promise(resolve => { release = resolve; });
      stashPayloadAsPrev = async (...args) => { notify(); await gate; return stash(...args); };
      const deletion = deleteWorkspaceDoc('a.opml');
      await waiting;
      adoptDoc(doc, { fileName: next.name, fileHandle: next, workspaceFile: next });
      root.children[0].text = 'Later edit'; markDirty();
      release(); await deletion;
      return [fileBinding.folderHandle === next, documentEdits.dirty, root.children[0].text];
    });
    assert.deepEqual(got, [true, true, 'Later edit']);
  });

  test('folder delete: Keep my version rejects a replacement at the same name', { skip: skip() }, async t => {
    const [pg] = await setup(t);
    const got = await pg.evaluate(async () => {
      const dir = docLocation.directory;
      root.children[0].text = 'Local changes'; markDirty();
      openReconcileDialog = async () => {
        await dir.removeEntry('a.opml');
        const other = mkRoot(); ensureDocId(other);
        other.children = [mkNode('Replacement')];
        await safeWriteOpml(dir, 'a.opml', toOpml(other));
        return 'mine';
      };
      await handleExternalChange(false);
      const file = await (await dir.getFileHandle('a.opml')).getFile();
      return [fromOpml(await file.text()).children[0].text, root.children[0].text, documentEdits.dirty];
    });
    assert.deepEqual(got, ['Replacement', 'Local changes', true]);
  });

  test('folder delete: failed removal keeps the dirty document and its save target', { skip: skip() }, async t => {
    const [pg] = await setup(t);
    const got = await pg.evaluate(async () => {
      const file = fileBinding.folderHandle;
      root.children[0].text = 'Unsaved'; markDirty();
      docLocation.directory.removeEntry = async () => { throw Error('read only'); };
      return [await deleteWorkspaceDoc('a.opml'), fileBinding.folderHandle === file,
        documentEdits.dirty, root.children[0].text];
    });
    assert.deepEqual(got, [false, true, true, 'Unsaved']);
  });

  test('folder delete: disconnect during removal releases manual Save and keeps late edits', { skip: skip() }, async t => {
    const [pg] = await setup(t);
    const got = await pg.evaluate(async () => {
      const dir = docLocation.directory, remove = dir.removeEntry.bind(dir);
      dir.removeEntry = async name => {
        await remove(name);
        root.children[0].text = 'Late edit'; markDirty();
        await disconnectWorkspace();
      };
      const removed = await deleteWorkspaceDoc('a.opml');
      if (USE_DOCUMENT_REVISIONS) {
        const earlier = (await readBrowserCopies()).candidates.filter(c => c.docId === root.docId &&
          c.sources.some(s => s.kind === 'earlier')).map(c => JSON.parse(c.raw).root.children[0].text);
        return [removed, currentSaveRoute(), earlier.find(text => text === 'Late edit')];
      }
      const copy = readPrevVersions()[root.docId];
      return [removed, currentSaveRoute(), copy && JSON.parse(copy.prev).root.children[0].text];
    });
    assert.deepEqual(got, [true, 'pick', 'Late edit']);
  });
}
