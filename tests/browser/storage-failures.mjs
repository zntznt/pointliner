import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';

export function registerStorageFailuresTests({ test, skip, bootIn, APP, seedBrowserDoc, slotHas, waitFn, swOrigin, fresh, newTestContext, getPageErrors }) {
  test('phone background save: Done and hidden keep OPFS-only edits pending until the write lands offline', { skip: skip() }, async () => {
    const ctx = await newTestContext({ offline: true, serviceWorkers: 'block', hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
    try {
      // A disposable secure origin gives Chromium real OPFS without a server or network.
      const url = 'https://pointliner.test/';
      // This fixture intercepts the legacy coalescing autosave.json writer.
      const body = readFileSync(fileURLToPath(APP), 'utf8').replace('const USE_DOCUMENT_REVISIONS = true;', 'const USE_DOCUMENT_REVISIONS = false;');
      await ctx.route(url, route => route.fulfill({ body, contentType: 'text/html' }));
      await ctx.addInitScript(() => {
        const set = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
          if (this === localStorage) throw new DOMException('Blocked', 'SecurityError');
          return set.call(this, key, value);
        };
      });
      const pg = await bootIn(ctx, url);
      await waitFn(pg, () => !_savePending);
      await pg.evaluate(() => {
        // Hold idle callbacks so a slow CI tap cannot beat us to the flush.
        window.requestIdleCallback = () => 1;
        window.cancelIdleCallback = () => {};
        const close = FileSystemWritableFileStream.prototype.close;
        const gate = new Promise(resolve => { window.resumeWrite = resolve; });
        FileSystemWritableFileStream.prototype.close = async function () {
          window.closingWrite = true;
          await gate;
          return close.call(this);
        };
      });
      await pg.locator('#outline .node-content').first().tap();
      await pg.locator('#eb-done').waitFor();
      await pg.evaluate(() => {
        Object.defineProperty(visualViewport, 'height', { configurable: true, value: 330 });
        visualViewport.dispatchEvent(new Event('resize'));
      });
      await pg.keyboard.insertText('Field note');
      await pg.locator('#eb-done').tap();
      const id = await pg.evaluate(() => {
        delete visualViewport.height;
        visualViewport.dispatchEvent(new Event('resize'));
        if (document.activeElement.isContentEditable || editBar.classList.contains('on')) throw Error('Done did not exit editing');
        if (!autosaveTimer) throw Error('expected an edit awaiting flush');
        Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
        document.dispatchEvent(new Event('visibilitychange'));
        if (autosaveTimer) throw Error('backgrounding did not flush the pending edit');
        window.dispatchEvent(new Event('pagehide'));
        return root.docId;
      });
      assert.ok(id, 'the document has an identity before closing');
      await waitFn(pg, () => window.closingWrite);
      const state = () => pg.evaluate(() => ({
        blocked: autosaveDisabled && !localStorage.getItem(AUTOSAVE_KEY),
        status: document.getElementById('save-status').dataset.kind,
        guarded: !window.dispatchEvent(new Event('beforeunload', { cancelable: true })),
      }));
      assert.deepEqual(await state(), { blocked: true, status: 'saving', guarded: true });
      await pg.evaluate(() => window.resumeWrite());
      await waitFn(pg, () => !_savePending);
      assert.deepEqual(await state(), { blocked: true, status: 'saved', guarded: false });
      assert.deepEqual(pg.__errs, []);
      await pg.close();
      const reopened = await bootIn(ctx, url);
      assert.deepEqual(await reopened.evaluate(() => [root.docId, root.children.map(n => n.text)]), [id, ['Field note']]);
      assert.deepEqual(reopened.__errs, []);
    } finally { await ctx.close(); }
  });

  test('cold Welcome reports blocked browser saving without disabling later retries', { skip: skip() }, async () => {
    for (const mode of ['absent', 'refused', 'available', 'local']) {
      const ctx = await newTestContext();
      try {
        const pg = await ctx.newPage();
        await pg.addInitScript(mode => {
          if (mode !== 'local') Storage.prototype.setItem = () => { throw new DOMException('Blocked', 'SecurityError'); };
          Object.defineProperty(navigator, 'storage', { value: mode === 'absent' || mode === 'local' ? undefined : {
            async getDirectory() {
              if (mode === 'refused') throw new DOMException('Denied', 'NotAllowedError');
              return { async getFileHandle() { throw new DOMException('Missing', 'NotFoundError'); } };
            }
          } });
        }, mode);
        await pg.goto(APP);
        await waitFn(pg, () => _welcomeOpen && _opfsReconciled, null, 10000);
        const intro = await pg.innerText('#io-card .io-lede');
        if (mode === 'local') assert.deepEqual(await pg.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('pointliner_probe_') || k === AUTOSAVE_KEY)), []);
        if (mode === 'available' || mode === 'local') assert.match(intro, /when browser storage is available/);
        else assert.match(intro, /Browser saving is unavailable\. Save to a file/, mode);
        assert.equal(await pg.evaluate(() => autosaveDisabled), false, 'the copy check must not disable real saves');
      } finally { await ctx.close(); }
    }
  });

  test('recovery banners replace invite controls and route each visible action', { skip: skip() }, async t => {
    const pg = await fresh();
    t.after(() => pg.close());
    const rows = await pg.evaluate(() => {
      const calls = [];
      saveFile = () => calls.push('save');
      saveAsFile = () => calls.push('save as');
      exportSelfContainedHtml = () => calls.push('export');
      reopenPendingFile = () => calls.push('reopen');
      reconnectWorkspace = () => calls.push('reconnect');
      docLocation.awaitPermission({ name: 'Notes' });
      return [
        () => showWorkspaceWarn('Lost access. Use Save as to keep your work.'),
        () => showStorageWarn('hard', 'Save to a file.'),
        () => showSnapshotBanner(),
        () => showReopenFileBanner('notes.opml'),
        () => showReconnectBanner(),
      ].map(show => {
        showExamplesBanner();
        show();
        const row = [storageWarnBtn.textContent, storageWarn.getAttribute('role'),
          storageWarn.classList.contains('invite'), storageWarn.classList.contains('soft'),
          storageWarnExamples.getClientRects().length > 0];
        storageWarnBtn.click();
        return [...row, calls.splice(0), storageWarn.classList.contains('on')];
      });
    });
    assert.deepEqual(rows, [
      ['Save as…', 'alert', false, false, false, ['save as'], false],
      ['Save to file', 'alert', false, false, false, ['save'], false],
      ['Export a copy', 'alert', false, true, false, ['export'], true],
      ['Reopen', 'alert', false, true, false, ['reopen'], false],
      ['Reconnect', 'alert', false, true, false, ['reconnect'], false],
    ]);
  });

  test('recovery banners: a successful browser write clears only its own warning', { skip: skip() }, async t => {
    const pg = await fresh();
    t.after(() => pg.close());
    const result = await pg.evaluate(() => {
      showStorageWarn('soft', 'Almost full');
      writeLocalAutosave();
      const cleared = !storageWarn.classList.contains('on');
      showStorageWarn('soft', 'Almost full');
      showReopenFileBanner('notes.opml');
      writeLocalAutosave();
      return [cleared, storageWarnState, storageWarn.classList.contains('on'), storageWarnBtn.textContent];
    });
    assert.deepEqual(result, [true, null, true, 'Reopen']);
  });

  test('recovery banners: leaving the folder retires its warning but not a newer one', { skip: skip() }, async t => {
    const pg = await fresh();
    t.after(() => pg.close());
    const result = await pg.evaluate(async () => {
      idbDel = async () => {};
      const visible = () => storageWarn.classList.contains('on') && storageWarnBtn.textContent;
      docLocation.awaitPermission({ name: 'Notes' });
      showWorkspaceWarn('Lost access');
      await teardownWorkspace();
      const retired = visible();
      docLocation.awaitPermission({ name: 'Other' });
      showWorkspaceWarn('Lost access again');
      const again = visible();
      showStorageWarn('hard', 'Browser storage blocked');
      await teardownWorkspace();
      return [retired, again, visible()];
    });
    assert.deepEqual(result, [false, 'Save as…', 'Save to file']);
  });

  test('boot recovery: a malformed child list does not break startup or replace the live root', { skip: skip() }, async t => {
    const origin = swOrigin({ legacy: true });
    const url = await origin.listen();
    t.after(() => origin.close());
    const ctx = await newTestContext({ serviceWorkers: 'block' });
    t.after(() => ctx.close());
    const pg = await bootIn(ctx, url, () => {
      localStorage.setItem('pointliner_autosave', JSON.stringify({ root: { text: "", children: [{ text: "a", children: {} }] }, savedAt: 30 }));
    });
    assert.deepEqual(pg.__errs, []);
    assert.deepEqual(await pg.evaluate(() => {
      const original = root;
      const accepted = applyAutosaveData({ root: { text: '', children: [null] } });
      return [autosaveRestoreFailed, accepted, root === original];
    }), ['corrupt', false, true]);
  });

  test('boot recovery: a late OPFS read cannot replace an opened copy or a document-level edit', { skip: skip() }, async t => {
    const origin = swOrigin({ legacy: true });
    const url = await origin.listen();
    t.after(() => origin.close());
    const ctx = await newTestContext({ serviceWorkers: 'block' });
    t.after(() => ctx.close());
    const first = await bootIn(ctx, url);
    const local = await first.evaluate(async () => {
      const r = mkRoot(); r.docId = 'shared'; r.children = [mkNode('Same points')];
      const local = JSON.stringify({ root: r, savedAt: 10 });
      r.children[0].text = 'Durable version';
      const w = await (await opfsHandle(true)).createWritable();
      await w.write(JSON.stringify({ root: r, savedAt: 20 }));
      await w.close();
      return local;
    });
    await first.close();
    const results = [];
    for (const mode of ['unchanged', 'copy', 'edit', 'corrupt']) {
      const pg = await ctx.newPage();
      await pg.addInitScript(raw => {
        localStorage.setItem('pointliner_autosave', raw);
        const get = StorageManager.prototype.getDirectory;
        const gate = new Promise(resolve => { window.releaseRead = resolve; });
        StorageManager.prototype.getDirectory = async function () {
          await gate;
          return get.call(this);
        };
      }, mode === 'corrupt' ? JSON.stringify({ root: { text: null, type: 'h1', children: [] }, savedAt: 30 }) : local);
      await pg.goto(url);
      results.push(await pg.evaluate(async mode => {
        const before = JSON.stringify(root.children);
        if (mode === 'copy') adoptDoc(JSON.parse(JSON.stringify(root)), { fileName: 'copy.opml' });
        if (mode === 'edit') { root.seed = 42; markDirty(); }
        if (before !== JSON.stringify(root.children) || _opfsReconciled) throw Error('expected identical points and pending read');
        releaseRead();
        await bootReconciled;
        cancelPendingAutosave();
        return [root.children[0].text, root.seed];
      }, mode));
      await pg.close();
    }
    assert.deepEqual(results, [['Durable version', null], ['Same points', null], ['Same points', 42], ['Durable version', null]]);
  });

  test('storage: navigator.storage.persist() is asked once, after the first autosave, and a refusal is ignored', { skip: skip() }, async () => {
    const ctx = await newTestContext();
    try {
      const pg = await bootIn(ctx, APP, () => {
        window.__persistCalls = 0;
        StorageManager.prototype.persist = function () { window.__persistCalls++; return Promise.reject(new Error('refused')); };
      });
      await seedBrowserDoc(pg, 'First write');
      await pg.evaluate(() => { root.children[0].text += ' and a second'; markDirty(); });
      await slotHas(pg, 'First write and a second');
      assert.equal(await pg.evaluate(() => window.__persistCalls), 1, 'asked exactly once across two autosaves');
      assert.deepEqual(pg.__errs, [], 'the refusal never surfaces as an error');
    } finally { await ctx.close(); }
  });

  // #1802: the "no silent failure" save path (P4) had no driven check: nothing made localStorage throw.
  // A browser without OPFS, where the slot is the only copy, and a real edit whose autosave hits a full
  // or a blocked store. Each failure has its own remedy, so each must say its own message.
  async function failedBrowserWrite(t, legacy) {
    let url = APP;
    if (legacy) {
      const origin = swOrigin({ legacy: true });
      t.after(() => origin.close());
      url = await origin.listen();
    }
    const cases = [
      { name: 'QuotaExceededError', says: /too large for browser auto-backup/ },
      { name: 'SecurityError', says: /blocking storage, so your work is only in memory/ },
    ];
    for (const c of cases) {
      const ctx = await newTestContext();
      try {
        const pg = await bootIn(ctx, url, () => {
          delete StorageManager.prototype.getDirectory;   // no OPFS: the slot is the only durable copy
          const set = Storage.prototype.setItem;
          Storage.prototype.setItem = function (k, v) {
            if (window.__lsThrow && (k === 'pointliner_autosave' || k.startsWith('pointliner_recovery_v2:'))) throw new DOMException('refused', window.__lsThrow);
            return set.call(this, k, v);
          };
        });
        assert.equal(await pg.evaluate(() => hasOPFS), false, 'precondition: no OPFS');
        await seedBrowserDoc(pg, 'Saved once');
        assert.equal(await pg.evaluate(() => document.getElementById('storage-warn').classList.contains('on')), false,
          'precondition: no warning while the write works');
        await pg.evaluate(n => { window.__lsThrow = n; }, c.name);
        await pg.locator('.node-content[data-id]').first().click();
        await pg.keyboard.press('End');
        await pg.keyboard.type(' then more');
        await waitFn(pg, () => document.getElementById('storage-warn').classList.contains('on'));
        const got = await pg.evaluate(() => ({ msg: document.getElementById('storage-warn').textContent,
          soft: document.getElementById('storage-warn').classList.contains('soft'), disabled: autosaveDisabled }));
        const revisions = await pg.evaluate(() => USE_DOCUMENT_REVISIONS);
        const message = c.name === 'SecurityError' ? /blocking storage/ : /Not enough browser storage/;
        assert.match(got.msg, revisions ? message : c.says, `${c.name}: the banner names the failure`);
        assert.equal(got.soft, false, `${c.name}: a loss risk is the error tier`);
        assert.equal(got.disabled, !revisions, `${c.name}: only the legacy sink stops retrying`);
        if (revisions) {
          assert.equal(await pg.evaluate(() => revisionBackupFailed && unsavedToDisk()), true);
          await pg.evaluate(() => { window.__lsThrow = null; scheduleAutosave(); });
          await slotHas(pg, 'then more');
          await waitFn(pg, () => !revisionBackupFailed && storageWarnState === null);
        }
        assert.match(await pg.evaluate(() => (commitActiveEdit(), root.children[0].text)), /then more$/, 'the edit itself is kept in memory');
        assert.deepEqual(pg.__errs, []);
      } finally { await ctx.close(); }
    }
  }
  test('#1802 storage: an autosave that cannot write says so, full and blocked alike', { skip: skip() }, t => failedBrowserWrite(t, false));
  test('rollback: #1802 storage: an autosave that cannot write says so, full and blocked alike', { skip: skip() }, t => failedBrowserWrite(t, true));

  // #1802: folder-access loss was only ever simulated by calling degradeWorkspace() directly. Here the
  // bound folder really goes away and a real edit's autosave has to find out: the folder binding
  // drops, the error banner says so once, the Reconnect door appears, and the edit is still kept.
  test('#1802 a folder that disappears under a real edit degrades to Reconnect and keeps the edit', { skip: skip() }, async t => {
    const origin = swOrigin();
    const url = await origin.listen();        // hosted: file:// has no OPFS to stand in for the folder
    t.after(() => origin.close());
    const pg = await fresh(url);
    await pg.evaluate(async () => {
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('lost', { create: true });
      const doc = mkRoot(); doc.docId = 'doc-lost'; doc.children.push(mkNode('On disk'));
      await safeWriteOpml(dir, 'a.opml', toOpml(doc));
      const handle = await dir.getFileHandle('a.opml');
      adoptDoc(doc, { fileName: 'a.opml', fileHandle: handle, workspaceFile: handle });
      docLocation.resume(dir); await anchorWorkspaceFile(); renderWorkspaceAffordance(); render();
      await (await navigator.storage.getDirectory()).removeEntry('lost', { recursive: true });   // the folder goes away
    });
    assert.equal(await pg.evaluate(() => !!fileBinding.folderHandle), true, 'precondition: the document is folder-backed');
    await pg.locator('.node-content[data-id]').first().click();
    await pg.keyboard.press('End');
    await pg.keyboard.type(' and an edit');
    await waitFn(pg, () => fileBinding.folderHandle === null);
    const got = await pg.evaluate(() => ({
      banner: document.getElementById('storage-warn').classList.contains('on') ? document.getElementById('storage-warn').textContent : '',
      soft: document.getElementById('storage-warn').classList.contains('soft'),
      door: document.getElementById('workspace-label').textContent,
      pending: !!docLocation.pending,
      text: (commitActiveEdit(), root.children[0].text),
    }));
    assert.match(got.banner, /Lost access to the folder\. Reconnect, or use Save as to keep your work\./, 'the loss is announced');
    assert.equal(got.soft, false, 'as an error, not a caution');
    assert.equal(got.pending, true, 'the folder is remembered for a reconnect');
    assert.match(got.door, /Reconnect/, 'the folder door now offers Reconnect');
    assert.equal(got.text, 'On disk and an edit', 'the edit is kept in memory');
    await slotHas(pg, 'On disk and an edit');   // and in the browser slot, the copy that survives a reload
    assert.deepEqual(getPageErrors(), []);
  });

  // #1802: a document saved before the footnote store carries its footnotes on each point. The OPFS
  // boot restore is the load path only applyAutosaveData covers (the boot-time lift runs before it, on
  // the Examples doc), so a legacy autosave restored from OPFS must arrive with its footnotes lifted
  // into the store and every marker still pointing at its own text.
  test('#1802 an old-format footnote autosave restored from OPFS lifts its footnotes into the store', { skip: skip() }, async () => {
    const origin = swOrigin({ legacy: true });
    const url = await origin.listen();        // hosted: file:// has no OPFS
    const ctx = await newTestContext({ serviceWorkers: 'block' });
    try {
      const first = await bootIn(ctx, url);
      await waitFn(first, () => autosaveTimer === null && !_savePending);
      await first.evaluate(async () => {
        const r = mkRoot(); r.docId = 'legacy-fn'; delete r.footnotes;
        const n = mkNode('Claim[^a] and[^b]'); n.id = 'claim';
        n.footnotes = [{ key: 'a', text: 'Source A', stable: true }, { key: 'b', text: 'Source B' }];
        r.children = [n];
        const w = await (await opfsHandle(true)).createWritable();
        await w.write(JSON.stringify({ root: r, savedAt: Date.now() + 1e9 }));   // newer than anything this page writes
        await w.close();
        localStorage.removeItem(AUTOSAVE_KEY);
      });
      await first.close();
      const pg = await bootIn(ctx, url);
      await waitFn(pg, () => root.docId === 'legacy-fn');
      const got = await pg.evaluate(() => {
        const n = nodeById('claim');
        return { legacy: n.footnotes, store: root.footnotes.map(f => f.text), text: n.text,
          refs: getFnRefs(n.text), ids: root.footnotes.map(f => f.id),
          rendered: document.querySelectorAll('.node-content[data-id="claim"] .fn-ref:not(.fn-ref-empty)').length };
      });
      assert.deepEqual(got.store, ['Source A', 'Source B'], 'both footnotes reach the document store');
      assert.deepEqual(got.legacy, [], 'the per-point copy is emptied');
      assert.deepEqual(got.refs, got.ids, 'each marker names its own store entry');
      assert.equal(got.refs[0], 'a', 'a stable key is kept');
      assert.equal(got.rendered, 2, 'both markers render as written footnotes, not empty ones');
      assert.deepEqual(pg.__errs, []);
    } finally { await ctx.close(); await origin.close(); }
  });
}
