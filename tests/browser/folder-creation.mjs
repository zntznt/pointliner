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
    // Stop A after its directory snapshot, before it can claim the name.
    await a.evaluate(action => {
      const list = listWorkspaceNames;
      const gate = new Promise(resolve => { window.resumeList = resolve; });
      listWorkspaceNames = async dir => {
        const names = await list(dir);
        window.listed = true;
        await gate;
        return names;
      };
      window.first = action === 'note' ? createWorkspaceNote('ideas')
        : action === 'add' ? saveToWorkspaceDoc() : createWorkspaceDocNamed('ideas');
    }, action);
    await waitFn(a, () => window.listed);
    await b.evaluate(() => {
      window.second = createWorkspaceNote('ideas').finally(() => { window.done = true; });
    });
    await waitFn(b, async () => window.done ||
      (await navigator.locks.query()).pending.some(l => l.name.endsWith('ideas.opml')));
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
    assert.deepEqual(Object.keys(files).sort(), ['ideas-2.opml', 'ideas.opml']);
    assert.ok(firstId && link.docId !== firstId);
    assert.equal(files['ideas.opml'][0], firstId);
    assert.equal(link.name, 'ideas-2.opml');
    assert.deepEqual(files[link.name], [link.docId, link.nodeId, 'ideas']);
    if (action === 'add') assert.equal(files['ideas.opml'][2], 'First document');
    assert.deepEqual([...a.__errs, ...b.__errs], []);
  }

  test('folder creation: New and a linked note claim separate files', { skip: skip() }, t => race(t, 'new'));
  test('folder creation: Add and a linked note claim separate files', { skip: skip() }, t => race(t, 'add'));
  test('folder creation: simultaneous linked notes both resolve on disk', { skip: skip() }, t => race(t, 'note'));
}
