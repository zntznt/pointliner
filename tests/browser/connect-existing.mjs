import assert from 'node:assert/strict';

export function registerConnectExistingTests({ test, skip, swOrigin, settle, newTestContext }) {
  // ── folder connect: opening a document that is already there (#839) ─────────────────────────────
  // Served over HTTP for the same reason as the SW checks: the folder here is a REAL directory handle
  // from the origin-private file system, which file:// cannot reach. A real handle matters: the path
  // ends by storing the folder in IndexedDB, and a hand-built stand-in cannot be structured-cloned, so
  // a test built on one has to stub the very step that proves the connect finished.
  //
  // connectAdoptExisting passed `restoreFocusId` to adoptDoc from a scope that never declared it. The
  // ReferenceError reached connectWorkspace's catch, so EVERY connect-by-opening failed with "Could
  // not connect folder: restoreFocusId is not defined", after workspaceDir had already been set. Every
  // source pin on the function passed throughout, because they assert the function is present.
  test('#839 connecting a folder that already holds this document opens it', { skip: skip() }, async () => {
    const origin = swOrigin();
    const url = await origin.listen();
    const ctx = await newTestContext({ serviceWorkers: 'block' });
    try {
      const pg = await ctx.newPage();
      const errs = [];
      pg.on('pageerror', e => errs.push(String(e).split('\n')[0]));
      await pg.goto(url);
      await pg.waitForSelector('#outline', { timeout: 10000 });
      await settle(pg);
      await pg.keyboard.press('Escape');          // dismiss the first-run welcome
      await settle(pg);
      const r = await pg.evaluate(async () => {
        const name = workspaceFileName(root, docLocation.name);
        const blank = docIsBlank(root) || _showingExamples;
        const opfs = await navigator.storage.getDirectory();
        const dir = await opfs.getDirectoryHandle('adopt-' + Date.now(), { create: true });
        const opml = '<?xml version="1.0"?><opml version="2.0"><head><title>Notebook</title></head>'
          + '<body><outline text="Written on another machine"/></body></opml>';
        const fh = await dir.getFileHandle(name, { create: true });
        const w = await fh.createWritable(); await w.write(opml); await w.close();
        window.showDirectoryPicker = async () => dir;   // the picker is the only thing not real here
        await connectWorkspace();
        await new Promise(res => setTimeout(res, 300));
        const onDisk = await (await (await dir.getFileHandle(name)).getFile()).text();
        return { blank, name, rows: root.children.map(n => n.text), backing: fileBinding.folderHandle && fileBinding.folderHandle.name,
          flash: document.getElementById('flash-hint')?.textContent ?? null, untouched: onDisk === opml };
      });
      assert.ok(r.blank, 'precondition: a fresh profile is blank, which is what routes connect to the adopt path');
      assert.deepEqual(r.rows, ['Written on another machine'], 'the document already in the folder is the one now open');
      assert.equal(r.backing, r.name, 'and that file is now the folder-backed document');
      assert.equal(r.flash, 'Folder connected. Opened “' + r.name.replace(/\.opml$/, '') + '”',
        'the user is told it opened, not that the connect failed');
      assert.ok(r.untouched, 'opening must leave the file byte-for-byte as it was');
      assert.deepEqual(errs, []);
    } finally { await ctx.close(); await origin.close(); }
  });

  // #1580: the adopt path above is right only for a document with nothing to lose, and docIsBlank's
  // own list decided that: text, notes and properties. A document holding only a query base, or only a
  // calendar set up before the first point, read as blank, so connect opened the folder's file over it
  // with no restore point. Driven on origin/main, both were replaced by "From the folder".
  test('#1580 connecting a folder never opens its file over a query base or a calendar', { skip: skip() }, async () => {
    const origin = swOrigin();
    const url = await origin.listen();
    try {
      for (const kind of ['query base', 'calendar']) {
        const ctx = await newTestContext({ serviceWorkers: 'block' });
        const pg = await ctx.newPage();
        const errs = [];
        pg.on('pageerror', e => errs.push(String(e).split('\n')[0]));
        await pg.goto(url);
        await pg.waitForSelector('#outline', { timeout: 10000 });
        await settle(pg);
        await pg.keyboard.press('Escape');
        await settle(pg);
        const r = await pg.evaluate(async (kind) => {
          root.children = [mkNode('')]; buildIndex(root); markDirty(); render();
          if (kind === 'query base') qbaseCreateAt(root.children[0].id, 'is:todo', [{ name: 'Title', field: 'title' }]);
          else { root.calendar = normalizeCalendar({ name: 'Harptos', months: [{ name: 'Hammer', days: 30 }], weekdays: ['One'] }); markDirty(); }
          const name = workspaceFileName(root, docLocation.name);
          const opfs = await navigator.storage.getDirectory();
          const dir = await opfs.getDirectoryHandle('keep-' + Date.now(), { create: true });
          const opml = '<?xml version="1.0"?><opml version="2.0"><head><title>Notebook</title></head>'
            + '<body><outline text="From the folder"/></body></opml>';
          const fh = await dir.getFileHandle(name, { create: true });
          const w = await fh.createWritable(); await w.write(opml); await w.close();
          window.showDirectoryPicker = async () => dir;
          await connectWorkspace();
          await new Promise(res => setTimeout(res, 300));
          const onDisk = await (await (await dir.getFileHandle(name)).getFile()).text();
          return { name, backing: fileBinding.folderHandle && fileBinding.folderHandle.name, untouched: onDisk === opml,
            qbase: root.children[0]?.qbase?.expr ?? null, calendar: root.calendar?.name ?? null,
            rows: root.children.map(n => n.text) };
        }, kind);
        assert.notEqual(r.backing, r.name, `${kind}: the document is saved under a new name, not swapped for the folder's file`);
        assert.ok(r.untouched, `${kind}: and the folder's file is left as it was`);
        if (kind === 'query base') assert.equal(r.qbase, 'is:todo', 'the query base is still the open document');
        else assert.equal(r.calendar, 'Harptos', 'the calendar is still on the open document');
        assert.ok(!r.rows.includes('From the folder'), `${kind}: the folder's document did not replace it`);
        assert.deepEqual(errs, []);
        await ctx.close();
      }
    } finally { await origin.close(); }
  });
}
