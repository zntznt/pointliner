import assert from 'node:assert/strict';

export function registerJournalFilesTests({ test, skip, fresh, swOrigin, bootIn, newTestContext, waitFn }) {
  test('journal file: a refused switch never writes into the current point or clears the draft', { skip: skip() }, async () => {
    const pg = await fresh();
    const result = await pg.evaluate(async () => {
      const n = mkNode('Other document');
      root.children = [n]; buildIndex(root);
      root.journal = { mode: 'file' };
      docLocation.connect({});
      listWorkspaceNames = async () => [journalFileName(todayISO())];
      switchWorkspaceDoc = async () => false;
      openJournalStrip();
      journalDraft = 'Private note';
      const before = undoStack.length;
      await doJournalAdd();
      await new Promise(requestAnimationFrame);
      return [n.children.length, journalDraft, journalOpen, undoStack.length - before];
    });
    assert.deepEqual(result, [0, 'Private note', true, 0]);
    await pg.close();
  });

  test('journal file: a changed folder cannot receive a pending creation', { skip: skip() }, async () => {
    const pg = await fresh();
    const result = await pg.evaluate(async () => {
      root.journal = { mode: 'file' };
      docLocation.connect({});
      let writes = 0, switches = 0;
      listWorkspaceNames = async () => { docLocation.connect({}); return []; };
      safeWriteOpml = async () => { writes++; };
      switchWorkspaceDoc = async () => { switches++; return false; };
      refreshWorkspaceIndex = () => {};
      await openJournalEntry();
      return [writes, switches];
    });
    assert.deepEqual(result, [0, 0]);
    await pg.close();
  });

  test('journal file: a detached document with the day filename is not the journal', { skip: skip() }, async () => {
    const pg = await fresh();
    const result = await pg.evaluate(async () => {
      const n = mkNode('Detached');
      root.children = [n]; buildIndex(root);
      root.journal = { mode: 'file' };
      docLocation.connect({});
      docLocation.rename(journalFileName(todayISO()));
      listWorkspaceNames = async () => [docLocation.name];
      openJournalStrip();
      journalDraft = 'Keep';
      await doJournalAdd();
      await new Promise(requestAnimationFrame);
      return [n.children.length, journalDraft, journalOpen];
    });
    assert.deepEqual(result, [0, 'Keep', true]);
    await pg.close();
  });

  test('journal file: creation failure leaves the draft and the unrelated document untouched', { skip: skip() }, async () => {
    const pg = await fresh();
    const result = await pg.evaluate(async () => {
      const n = mkNode('Other document');
      root.children = [n]; buildIndex(root);
      root.journal = { mode: 'file' };
      docLocation.connect({});
      listWorkspaceNames = async () => [];
      safeWriteOpml = async () => { throw Error('permission lost'); };
      openJournalStrip();
      journalDraft = 'Survives';
      await doJournalAdd();
      await new Promise(requestAnimationFrame);
      return [n.children.length, journalDraft, journalOpen, document.getElementById('flash-hint').textContent];
    });
    assert.deepEqual(result.slice(0, 3), [0, 'Survives', true]);
    assert.match(result[3], /permission lost/);
    await pg.close();
  });

  test('journal file: delayed submission keeps later typing and appends only once to the real day file', { skip: skip() }, async t => {
    const origin = swOrigin();
    const url = await origin.listen();
    t.after(() => origin.close());
    const ctx = await newTestContext({ serviceWorkers: 'block' });
    t.after(() => ctx.close());
    const pg = await bootIn(ctx, url);
    await pg.evaluate(async () => {
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('journal', { create: true });
      docLocation.connect(dir);
      root.journal = { mode: 'file' };
      documentEdits.saved();
      const list = listWorkspaceNames;
      const gate = new Promise(resolve => { window.finishListing = resolve; });
      listWorkspaceNames = async dir => { await gate; return list(dir); };
      openJournalStrip();
    });
    const box = pg.locator('#jr-input');
    await box.fill('First note');
    await box.press('Enter');
    await box.press('Enter');
    await box.fill('Next draft');
    const got = await pg.evaluate(async () => {
      const dir = docLocation.directory, name = journalFileName(todayISO());
      finishListing();
      const start = performance.now();
      while (journalFilePending && performance.now() - start < 8000) await new Promise(r => setTimeout(r, 20));
      if (journalFilePending) throw Error('journal open did not settle');
      if (!await writeCurrentWorkspaceFile({ explicit: true })) throw Error('journal write failed');
      const file = await (await dir.getFileHandle(name)).getFile();
      const day = fromOpml(await file.text()).children[0];
      return [day.children.map(n => n.text), journalDraft, journalOpen, docLocation.name === name];
    });
    assert.deepEqual(got, [['First note'], 'Next draft', true, true]);
    assert.equal(await box.inputValue(), 'Next draft');
    const next = await pg.evaluate(async () => {
      await doJournalAdd();
      return [root.children[0].children.map(n => n.text), journalDraft, journalOpen];
    });
    assert.deepEqual(next, [['First note', 'Next draft'], '', false]);
    assert.deepEqual(pg.__errs, []);
  });

  test('journal file: replacing the document while remembering the switch invalidates success', { skip: skip() }, async () => {
    const pg = await fresh();
    const result = await pg.evaluate(async () => {
      const day = mkRoot(), other = mkRoot();
      day.children.push(mkNode(todayISO()));
      other.children.push(mkNode('Replacement'));
      const file = new File([toOpml(day)], journalFileName(todayISO()));
      docLocation.connect({ getFileHandle: async () => ({ getFile: async () => file }) });
      documentEdits.saved();
      startWorkspaceWatch = refreshWorkspaceIndex = () => {};
      rememberFolderDoc = async () => { root = other; buildIndex(root); };
      const switched = await switchWorkspaceDoc(file.name);
      return [root === other, switched];
    });
    assert.deepEqual(result, [true, false]);
    await pg.close();
  });

  // Pause the first tab just before its move. The second must queue, not
  // reach its own write after checking the same stale directory or file.
  async function raceDayWrites(t, saving) {
    const origin = swOrigin();
    const url = await origin.listen();
    t.after(() => origin.close());
    const ctx = await newTestContext({ serviceWorkers: 'block' });
    t.after(() => ctx.close());
    const tabs = [await bootIn(ctx, url), await bootIn(ctx, url)];
    for (const [i, pg] of tabs.entries()) {
      await pg.evaluate(async ({ saving, i }) => {
        const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('shared', { create: true });
        docLocation.connect(dir);
        root.journal = { mode: 'file' };
        documentEdits.saved();
        startWorkspaceWatch = scheduleAutosave = () => {};
        if (saving) {
          const entry = await openJournalFile(todayISO());
          appendStripPoint(entry, i ? 'Second note' : 'First note');
        }
        window.writes = 0;
        const write = safeWriteOpml;
        const gate = new Promise(resolve => { window.releaseWrite = resolve; });
        safeWriteOpml = async (...args) => {
          window.writes++;
          await gate;
          return write(...args);
        };
        window.startDay = () => {
          window.finishedDay = saving ? writeCurrentWorkspaceFile({ explicit: true })
            : openJournalFile(todayISO()).then(entry => entry && root.docId);
        };
      }, { saving, i });
    }
    const [first, second] = tabs;
    await first.evaluate(() => startDay());
    await waitFn(first, () => window.writes > 0, null, 5000);
    await second.evaluate(() => startDay());
    await waitFn(second, async () => window.writes > 0 ||
      (await navigator.locks.query()).pending.some(lock => lock.name.endsWith(journalFileName(todayISO()))),
    null, 5000);
    await first.evaluate(() => releaseWrite());
    const result = await first.evaluate(() => finishedDay);
    await second.evaluate(() => releaseWrite());
    assert.equal(await second.evaluate(() => window.writes), 0, 'the second tab must recheck disk before writing');
    return { result, second };
  }

  test('journal file: two tabs create one day with one document identity', { skip: skip() }, async t => {
    const { result, second } = await raceDayWrites(t, false);
    assert.ok(result);
    assert.equal(await second.evaluate(() => finishedDay), result);
  });

  test('journal file: two tabs saving preserve both versions through the conflict dialog', { skip: skip() }, async t => {
    const { result, second } = await raceDayWrites(t, true);
    assert.equal(result, true);
    const copy = second.getByRole('button', { name: 'Save mine as a copy', exact: true });
    await copy.waitFor({ state: 'visible', timeout: 5000 });
    assert.equal(await second.evaluate(() => documentEdits.dirty), true);
    await copy.click();
    const saved = await second.evaluate(async () => {
      await finishedDay;
      const day = journalFileName(todayISO());
      return Promise.all([day, day.replace('.opml', '-mine.opml')].map(async name => {
        const handle = await docLocation.directory.getFileHandle(name);
        return fromOpml(await (await handle.getFile()).text()).children[0].children.map(n => n.text);
      }));
    });
    assert.deepEqual(saved, [['First note'], ['Second note']]);
  });

  test('journal file: a queued Keep my version cannot write a replacement document', { skip: skip() }, async () => {
    const pg = await fresh();
    const got = await pg.evaluate(async () => {
      let reads = 0;
      docLocation.connect({ getFileHandle: async () => {
        reads++;
        return { getFile: async () => new File(['original'], 'day.opml') };
      } });
      docLocation.folderFile(journalFileName(todayISO()));
      fileBinding.folder({});
      let writes = 0;
      safeWriteOpml = async () => { writes++; };
      withWorkspaceFileLock = async (name, work) => {
        root = mkRoot();
        root.children.push(mkNode('Replacement'));
        buildIndex(root);
        return work();
      };
      const saved = await writeCurrentWorkspaceFile({ explicit: true, overwriteText: 'original' });
      return [saved, writes, reads];
    });
    assert.deepEqual(got, [false, 0, 0]);
    await pg.close();
  });
}
