import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

export function registerStorageHandoffTests({ test, skip, swOrigin, waitFn, fresh, newTestContext, getPageErrors }) {
  // #1923: the legacy shared-slot fixture. Both tabs exist before either writes.
  test('#1923 two documents, two earlier versions, alternating autosaves and offline restart', { skip: skip() }, async t => {
    for (const order of ['AB', 'BA']) {
      const origin = swOrigin({ legacy: true }), url = await origin.listen();
      t.after(() => origin.close());
      const ctx = await newTestContext();
      const open = async () => {
        const page = await ctx.newPage();
        await page.goto(url);
        await waitFn(page, () => _opfsReconciled && !!navigator.serviceWorker.controller, null, 10000);
        return page;
      };
      const tabs = { A: await open(), B: await open() };
      for (const [id, tab] of Object.entries(tabs)) {
        const previous = await tab.evaluate(async id => {
          if (_welcomeOpen) closeIo();
          root.docId = id;
          root.children = [mkNode(id + ' earlier')];
          buildIndex(root); render(); cancelPendingAutosave();
          await stashPayloadAsPrev(capturePayloadOf(root), id, true);
          return earlierVersionForCurrentDoc().root.children[0].text;
        }, id);
        assert.equal(previous, id + ' earlier');
      }
      for (const edit of ['A1', 'B1', 'A2', 'B2']) {
        const tab = tabs[edit[0]];
        await tab.evaluate(edit => {
          root.children[0].text = edit;
          markDirty(); render(); writeAutosavePayloadNow();
        }, edit);
        await waitFn(tab, () => !_opfsWriting, null, 10000);
        const stored = await tab.evaluate(async () => {
          await withPrevStoreLock(() => {});
          return [localStorage.getItem(AUTOSAVE_KEY), (await readOpfsAutosave()).text].map(raw => {
            const { root } = JSON.parse(raw);
            return [root.docId, root.children[0].text];
          });
        });
        assert.deepEqual(stored, [[edit[0], edit], [edit[0], edit]]);
      }
      for (const id of order) await tabs[id].close();
      await ctx.setOffline(true);
      const reopened = await open();
      const { live, restore, candidates, issues } = await reopened.evaluate(async () => {
        const pair = node => [node.docId, node.children[0].text];
        return {
          live: pair(root), restore: pair(earlierVersionForCurrentDoc().root),
          ...await readBrowserCopies(),
        };
      });
      const found = candidates.map(c => [c.docId, JSON.parse(c.raw).root.children[0].text]);
      t.diagnostic(order + ': ' + JSON.stringify({ live, restore, found }));
      assert.deepEqual(live, ['B', 'B2']);
      assert.deepEqual(issues, []);
      // Preserve both latest texts with their ORIGINAL ids. This is not proof
      // of four-way recovery: a displaced live copy is not B's own history.
      for (const id of ['A', 'B']) assert.ok(found.some(([key, text]) => key === id && text === id + '2'));
      await ctx.close();
    }
  });

  test('#1923 discovery reads both v2 stores without a pointer and distinguishes blocked from absent', { skip: skip() }, async t => {
    const origin = swOrigin(), url = await origin.listen();
    t.after(() => origin.close());
    const ctx = await newTestContext(), pg = await ctx.newPage();
    await pg.goto(url);
    await waitFn(pg, () => _opfsReconciled && _welcomeOpen, null, 10000);
    const seen = await pg.evaluate(async () => {
      const dir = await navigator.storage.getDirectory();
      const empty = await readBrowserCopies();
      const files = [];
      for await (const key of dir.keys()) files.push(key);
      const revision = revisionId => JSON.stringify({ version: 2, docId: 'doc', lineageId: 'family',
        revisionId, parentRevisionId: null, kind: 'live',
        payload: serializeRecovery({ docId: 'doc', text: '', children: [mkNode(revisionId)] }, {}, 42) });
      const key = 'pointliner_recovery_v2:one', first = revision('one'), second = revision('two');
      localStorage.setItem(key, first);
      const folder = await dir.getDirectoryHandle('pointliner-recovery-v2', { create: true });
      const file = await folder.getFileHandle('two.json', { create: true });
      const writer = await file.createWritable();
      await writer.write(second); await writer.close();
      const summary = async () => {
        const { candidates, issues } = await readBrowserCopies();
        return { texts: candidates.map(c => JSON.parse(c.raw).root.children[0].text).sort(),
          issues: issues.map(i => i.store + ':' + i.reason).sort() };
      };
      const both = await summary();
      const unchanged = localStorage.getItem(key) === first && await (await file.getFile()).text() === second;
      Object.defineProperty(navigator.storage, 'getDirectory', { configurable: true, value: async () => { throw new Error('blocked'); } });
      const noOpfs = await summary();
      delete navigator.storage.getDirectory;
      Object.defineProperty(window, 'localStorage', { configurable: true, get() { throw new Error('blocked'); } });
      const noLocal = await summary();
      delete window.localStorage;
      return { empty, files, both, unchanged, noOpfs, noLocal };
    });
    assert.deepEqual(seen.empty, { candidates: [], issues: [] });
    assert.deepEqual(seen.files, [], 'discovery did not create a file or directory');
    assert.deepEqual(seen.both, { texts: ['one', 'two'], issues: [] });
    assert.equal(seen.unchanged, true);
    assert.deepEqual(seen.noOpfs, { texts: ['one'], issues: ['opfs:unavailable', 'v2-opfs:unavailable'] });
    assert.deepEqual(seen.noLocal, { texts: ['two'], issues: ['local:unavailable', 'previous:unavailable', 'v2-local:unavailable'] });
  });

  // #1840: two tabs share ONE OPFS autosave.json. With the localStorage slot off (past its ceiling),
  // the slot's foreign-document guard never ran, so the last tab to write erased the other tab's
  // only durable copy. Two real pages on one origin, real OPFS.
  test('#1840 a tab overwriting another document in OPFS keeps it as a restore point and says so', { skip: skip() }, async t => {
    const origin = swOrigin({ legacy: true });
    const url = await origin.listen();
    t.after(() => origin.close());
    const ctx = await newTestContext();   // one context: both tabs share the origin's OPFS
    const pageErrors = [];
    const tab = async () => {
      const pg = await ctx.newPage();
      pg.on('pageerror', e => pageErrors.push(String(e).split('\n')[0]));
      await pg.goto(url);
      await waitFn(pg, () => _opfsReconciled, null, 10000);
      return pg;
    };
    const a = await tab(), b = await tab();
    const save = (pg, id, text) => pg.evaluate(async ([id, text]) => {
      if (_welcomeOpen) closeIo();
      root.docId = id; root.children = [mkNode(text)]; buildIndex(root); markDirty();
      window.__hints = window.__hints || []; const hint = flashHint; flashHint = m => { window.__hints.push(m); hint(m); };
      autosaveDisabled = true;   // past the localStorage ceiling: OPFS is the only durable copy
      clearTimeout(autosaveTimer); writeAutosavePayloadNow();
      while (_opfsWriting) await new Promise(r => setTimeout(r, 20));
      await new Promise(r => setTimeout(r, 100));   // the fire-and-forget stash and its toast
      flashHint = hint;
      return { hints: window.__hints, opfs: JSON.parse((await readOpfsAutosave()).text).root.docId };
    }, [id, text]);
    await save(b, 'doc-b', 'DOC-B only copy');
    const r = await save(a, 'doc-a', 'DOC-A only copy');
    assert.equal(r.opfs, 'doc-a', 'the writing tab still owns the live copy');
    const kept = await a.evaluate(() => earlierVersionForCurrentDoc()?.root.children.map(n => n.text));
    assert.deepEqual(kept, ['DOC-B only copy'], 'the other tab\'s document is a restore point, not gone');
    assert.equal(r.hints.filter(h => /Another tab is saving a different document/.test(h)).length, 1, 'and one message says so');
    const again = await save(a, 'doc-a', 'A second edit');
    assert.equal(again.hints.filter(h => /Another tab/.test(h)).length, 1, 'this tab\'s own later writes are not foreign');
    assert.deepEqual(pageErrors, []);
  });

  // "Drag a file onto the page" is what the app says when the file picker is refused, and nothing
  // opened a dropped document: the browser took the drop and replaced the app with the file.
  test('a document dropped on the page opens; any other file is refused without leaving the app', { skip: skip() }, async () => {
    const pg = await fresh();
    const drop = (name, type, body) => pg.evaluate(async ([name, type, body]) => {
      window.__hints = []; window.flashHint = m => { window.__hints.push(m); };
      const dt = new DataTransfer(); dt.items.add(new File([body], name, { type }));
      const fire = kind => { const e = new DragEvent(kind, { dataTransfer: dt, bubbles: true, cancelable: true }); document.body.dispatchEvent(e); return e.defaultPrevented; };
      const over = fire('dragover'), dropped = fire('drop');
      await new Promise(r => setTimeout(r, 0));
      return { over, dropped, hints: window.__hints };
    }, [name, type, body]);

    const other = await drop('report.pdf', 'application/pdf', '%PDF');
    assert.deepEqual([other.over, other.dropped], [true, true], 'the drag is accepted and the drop cancelled, so the browser does not navigate to the file');
    assert.equal(other.hints.length, 1, 'and the refusal is said once');

    const doc = await drop('trip.opml', '', '<?xml version="1.0"?><opml version="2.0"><head><title>T</title></head><body><outline text="dropped in"/></body></opml>');
    assert.deepEqual([doc.over, doc.dropped], [true, true]);
    await waitFn(pg, () => root.children[0] && root.children[0].text === 'dropped in');
    assert.equal(await pg.evaluate(() => docLocation.name), 'trip.opml', 'the dropped document is open under its own name');
    assert.ok(pg.url().endsWith('index.html'), 'still in the app');
    assert.deepEqual(getPageErrors(), []);
  });
  async function enableRevisionFixture(ctx, url) {
    const source = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
    const gate = 'const USE_DOCUMENT_REVISIONS = true;';
    assert.equal(source.split(gate).length, 2);
    const body = source;
    await ctx.route(url, route => route.fulfill({ contentType: 'text/html', body }));
  }

  test('#1923 reopen reads the chosen disk file instead of binding a matching browser draft', { skip: skip() }, async t => {
    for (const folder of [false, true]) {
      const origin = swOrigin(), url = await origin.listen();
      t.after(() => origin.close());
      const ctx = await newTestContext({ serviceWorkers: 'block' });
      await enableRevisionFixture(ctx, url);
      const pg = await ctx.newPage(); await pg.goto(url);
      await waitFn(pg, () => _opfsReconciled && _welcomeOpen);
      const xml = await pg.evaluate(async folder => {
        const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('notes', { create: true });
        const name = 'notes.opml', handle = await dir.getFileHandle(name, { create: true });
        const doc = mkRoot(); doc.docId = 'shared'; doc.children = [mkNode('from disk')];
        const xml = toOpml(doc);
        const writer = await handle.createWritable();
        await writer.write(xml); await writer.close();
        doc.children[0].text = 'from browser';
        localStorage.setItem(AUTOSAVE_KEY, capturePayloadOf(doc));
        if (folder) {
          await dir.getFileHandle('second.opml', { create: true });
          await idbSet(OPEN_TABS_KEY, ['second.opml', name]);
          await idbSet(WORKSPACE_KEY, { dir, name, id: 'notes' });
        }
        else await idbSet(LASTFILE_KEY, { handle, name });
        return xml;
      }, folder);
      await pg.reload();
      await waitFn(pg, () => _opfsReconciled);
      const reopen = pg.getByRole('button', { name: folder ? /Reopen folder:/ : /Reopen file:/ });
      assert.equal(await pg.locator('.browser-copy').filter({ hasText: 'from browser' }).count(), 1);
      assert.equal(await pg.evaluate(() => diskTargetOpen()), false);
      await reopen.click();
      await waitFn(pg, () => diskTargetOpen(), null, 4000);
      if (folder) {
        await waitFn(pg, () => openTabs.length === 2, null, 4000);
        assert.deepEqual(await pg.evaluate(() => idbGet(OPEN_TABS_KEY)), ['second.opml', 'notes.opml']);
      }
      assert.deepEqual(await pg.evaluate(async () => [root.children[0].text, !!fileBinding.folderHandle,
        !!docLocation.directory, documentEdits.dirty, await (await fileBinding.handle.getFile()).text()]),
        ['from disk', folder, folder, false, xml]);
      await ctx.close();
    }
  });

  test('#1923 a replaced disk file or late permission cannot take over recovery', { skip: skip() }, async t => {
    const origin = swOrigin(), url = await origin.listen();
    t.after(() => origin.close());
    const ctx = await newTestContext({ serviceWorkers: 'block' });
    await enableRevisionFixture(ctx, url);
    const pg = await ctx.newPage(); await pg.goto(url);
    await waitFn(pg, () => _opfsReconciled && _welcomeOpen);
    await pg.evaluate(async () => {
      const handle = await (await navigator.storage.getDirectory()).getFileHandle('changed.opml', { create: true });
      const writer = await handle.createWritable();
      await writer.write('<other/>'); await writer.close();
      await idbSet(LASTFILE_KEY, { handle, name: handle.name });
    });
    await pg.reload();
    await waitFn(pg, () => _opfsReconciled);
    const reopen = pg.getByRole('button', { name: /Reopen file:/ });
    await reopen.click();
    await waitFn(pg, () => !Array.from(ioCard.querySelectorAll('button')).some(b => b.disabled));
    assert.deepEqual(await pg.evaluate(async () => [diskTargetOpen(), _welcomeOpen,
      await (await (await idbGet(LASTFILE_KEY)).handle.getFile()).text()]), [false, true, '<other/>']);
    await pg.evaluate(async () => {
      const fh = (await idbGet(LASTFILE_KEY)).handle;
      const writer = await fh.createWritable();
      await writer.write(toOpml(root)); await writer.close();
      FileSystemFileHandle.prototype.requestPermission = () => new Promise(resolve => {
        window.allowReopen = () => resolve('granted');
      });
    });
    await pg.evaluate(() => { window.reopenButton = Array.from(ioCard.querySelectorAll('button')).find(b => b.textContent.startsWith('Reopen file:')); });
    await reopen.click();
    await pg.evaluate(() => {
      const replacement = mkRoot(); replacement.children = [mkNode('replacement')];
      adoptDoc(replacement); window.allowReopen();
    });
    await waitFn(pg, () => !window.reopenButton.disabled);
    assert.deepEqual(await pg.evaluate(() => [root.children[0].text, diskTargetOpen()]), ['replacement', false]);
    await ctx.close();
  });

  test('#1923 repeated local-only opens exhaust the reserve without evicting a prior document', { skip: skip() }, async t => {
    const origin = swOrigin(), url = await origin.listen();
    t.after(() => origin.close());
    const ctx = await newTestContext({ serviceWorkers: 'block' });
    await enableRevisionFixture(ctx, url);
    await ctx.addInitScript(() => {
      const move = FileSystemFileHandle.prototype.move;
      window.enableOpfsMoves = () => { FileSystemFileHandle.prototype.move = move; };
      FileSystemFileHandle.prototype.move = undefined;
    });
    const pg = await ctx.newPage();
    let accepted = 0;
    for (let i = 0; i < 24; i++) {
      await pg.goto(url);
      await waitFn(pg, () => _opfsReconciled && _welcomeOpen);
      await pg.evaluate(i => {
        const doc = mkRoot(); doc.docId = 'session-' + i; doc.children = [mkNode('work')];
        adoptDoc(doc);
        doc.children[0].text = doc.docId + ':' + 'a'.repeat(260000);
        markDirty(); writeAutosavePayloadNow();
      }, i);
      await waitFn(pg, () => !_savePending);
      const state = await pg.evaluate(() => [revisionBackupFailed, unsavedToDisk(), storageWarnState,
        document.querySelector('#save-status').dataset.kind]);
      if (state[0]) {
        assert.deepEqual(state, [true, true, 'hard', 'memory']);
        break;
      }
      assert.equal(state[1], false);
      accepted++;
    }
    t.diagnostic('Acknowledged independent local documents before reserve refusal: ' + accepted);
    assert.ok(accepted > 5 && accepted < 24);
    const result = await pg.evaluate(async () => {
      const { candidates, issues } = await readBrowserCopies();
      const docs = candidates.map(c => {
        const data = JSON.parse(c.raw);
        if (data.root.children[0].text !== c.docId + ':' + 'a'.repeat(260000)) throw Error('changed text');
        return c.docId;
      });
      return [issues.length, docs.sort(), localStorage.getItem(AUTOSAVE_KEY)];
    });
    const expected = Array.from({ length: accepted }, (_, i) => 'session-' + i).sort();
    assert.deepEqual(result, [0, expected, null]);
    // Exhaust the actual browser quota too. A failed exit buffer cannot
    // turn the refusal into success. Retry in the other store without eviction.
    const full = await pg.evaluate(() => {
      let error;
      try {
        for (let i = 0; i < 64; i++) localStorage.setItem('pressure-' + i, 'x'.repeat(65536));
      } catch (e) { error = e.name; }
      window.dispatchEvent(new Event('pagehide'));
      return [error, !!pendingRevision?.key, unsavedToDisk(), storageWarnState];
    });
    assert.deepEqual(full, ['QuotaExceededError', false, true, 'hard']);
    await pg.evaluate(() => { window.enableOpfsMoves(); writeAutosavePayloadNow(); });
    await waitFn(pg, () => !_savePending);
    const retry = await pg.evaluate(async () => {
      const { candidates, issues } = await readBrowserCopies();
      return [issues.length, unsavedToDisk(), storageWarnState, candidates.map(c => c.docId).sort(),
        candidates.some(c => c.docId === root.docId && c.sources.some(s => s.store === 'v2-opfs') &&
          JSON.parse(c.raw).root.children[0].text === root.children[0].text)];
    });
    assert.deepEqual(retry, [0, false, null, [...expected, 'session-' + accepted].sort(), true]);
    await ctx.close();
  });

  test('#1923 Continue keeps identity without writing and removal checks backup, tab and exact envelope', { skip: skip() }, async t => {
    for (const local of [false, true]) {
      const origin = swOrigin(), url = await origin.listen();
      t.after(() => origin.close());
      const ctx = await newTestContext({ serviceWorkers: 'block', hasTouch: true, viewport: { width: 320, height: 640 } });
      await enableRevisionFixture(ctx, url);
      if (local) await ctx.addInitScript(() => { FileSystemFileHandle.prototype.move = undefined; });
      const pg = await ctx.newPage(); await pg.goto(url);
      await waitFn(pg, () => _opfsReconciled && _welcomeOpen);
      const raw = await pg.evaluate(async () => {
        const doc = mkRoot(); doc.docId = 'notes'; doc.children = [mkNode('Writing')];
        adoptDoc(doc, { fileName: 'notes.opml' });
        const payload = capturePayloadOf(doc);
        if (!await writeDocumentRevision(payload)) throw Error('save failed');
        return payload;
      });
      const other = await ctx.newPage(); await other.goto(url);
      const row = other.locator('.browser-copy').first();
      await row.locator('summary').click({ timeout: 5000 });
      await row.getByText('Remove…').click();
      const verify = buffer => row.locator('input').setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer });
      const remove = row.getByText('Remove this revision');
      await verify(Buffer.from('{}'));
      assert.equal(await remove.isDisabled(), true);
      await verify(Buffer.from(raw));
      await remove.scrollIntoViewIfNeeded();
      assert.equal(await remove.evaluate(el => [...el.parentElement.children].every(button => {
        const box = button.getBoundingClientRect();
        return box.width >= 24 && box.left >= 0 && box.right <= innerWidth &&
          button.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
      })), true);
      await remove.click();
      await row.getByText(/Close other tabs/).waitFor({ timeout: 5000 });
      await pg.reload();
      await pg.locator('.browser-copy summary').click({ timeout: 5000 });
      await pg.getByRole('button', { name: 'Continue', exact: true }).click({ timeout: 5000 });
      await waitFn(pg, () => !_welcomeOpen);
      assert.deepEqual(await pg.evaluate(async () => [root.docId, root.children[0].text, diskTargetOpen(),
        (await readBrowserCopies()).candidates.length]), ['notes', 'Writing', false, 1]);
      await pg.close();
      await row.getByText('Keep', { exact: true }).click();
      await row.getByText('Remove…').click(); await verify(Buffer.from(raw));
      if (local) await other.evaluate(() => {
        const key = Object.keys(localStorage).find(k => k.startsWith(RECOVERY_PREFIX));
        localStorage.setItem(key, localStorage.getItem(key) + ' ');
      });
      await remove.click();
      if (local) {
        await row.getByText(/Close other tabs/).waitFor({ timeout: 5000 });
        assert.equal(await other.evaluate(async () => (await readBrowserCopies()).candidates.length), 1);
      } else {
        await other.getByText(/No readable copies/).waitFor({ timeout: 5000 });
        assert.equal(await other.evaluate(async () => (await readBrowserCopies()).candidates.length), 0);
      }
      await ctx.close();
    }
  });

  test('#1923 Continue follows the verified head across compaction and a second editing session', { skip: skip() }, async t => {
    const origin = swOrigin(), url = await origin.listen();
    t.after(() => origin.close());
    const ctx = await newTestContext({ serviceWorkers: 'block' });
    await enableRevisionFixture(ctx, url);
    const pg = await ctx.newPage(); await pg.goto(url);
    await waitFn(pg, () => _opfsReconciled && _welcomeOpen);
    await pg.evaluate(() => {
      const doc = mkRoot(); doc.docId = 'continued'; doc.children = [mkNode('text')];
      adoptDoc(doc, { fileName: 'my-notes.opml' });
    });
    for (const label of ['first', 'second']) {
      await pg.evaluate(async label => {
        for (let i = 0; i < 5; i++) {
          root.children[0].text = label + i;
          if (!await writeDocumentRevision(capturePayloadOf(root))) throw Error('save failed');
        }
      }, label);
      await pg.reload();
      await pg.locator('.browser-copy summary').first().click({ timeout: 5000 });
      assert.equal(await pg.locator('.browser-copy button').filter({ hasText: /^Continue$/ }).count(), 1);
      await pg.getByRole('button', { name: 'Continue', exact: true }).click({ timeout: 5000 });
      await waitFn(pg, () => !_welcomeOpen);
      assert.deepEqual(await pg.evaluate(() => [root.docId, docLocation.name, root.children[0].text, diskTargetOpen()]),
        ['continued', 'my-notes.opml', label + '4', false]);
    }
    await ctx.close();
  });

  test('#1923 unavailable OPFS retains only verified local queue history and leaves fresh Welcome usable', { skip: skip() }, async t => {
    const origin = swOrigin(), url = await origin.listen();
    t.after(() => origin.close());
    const ctx = await newTestContext({ serviceWorkers: 'block' });
    await enableRevisionFixture(ctx, url);
    await ctx.addInitScript(() => { navigator.storage.getDirectory = async () => { throw Error('blocked'); }; });
    const pg = await ctx.newPage(); await pg.goto(url);
    await waitFn(pg, () => _opfsReconciled && _welcomeOpen);
    assert.equal(await pg.getByRole('button', { name: 'Recover browser copies…', exact: true }).isVisible(), true);
    assert.deepEqual(await pg.evaluate(async () => {
      const doc = mkRoot(); doc.docId = 'local'; doc.children = [mkNode('draft')];
      adoptDoc(doc);
      for (let i = 0; i < 12; i++) {
        doc.children[0].text = String(i);
        if (!await writeDocumentRevision(capturePayloadOf(doc))) throw Error('local save failed');
      }
      return (await readBrowserCopies()).candidates.map(c => JSON.parse(c.raw).root.children[0].text).sort();
    }), ['0', '10', '11']);
    await ctx.close();
  });

  test('#1923 folder reconnect verifies live edits before binding the disk copy', { skip: skip() }, async t => {
    const origin = swOrigin(), url = await origin.listen();
    t.after(() => origin.close());
    const ctx = await newTestContext({ serviceWorkers: 'block' });
    await enableRevisionFixture(ctx, url);
    const pg = await ctx.newPage(); await pg.goto(url);
    await waitFn(pg, () => _opfsReconciled && _welcomeOpen);
    assert.deepEqual(await pg.evaluate(async () => {
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('workspace', { create: true });
      const doc = mkRoot(); doc.docId = 'folder'; doc.children = [mkNode('disk')];
      await safeWriteOpml(dir, 'a.opml', toOpml(doc));
      doc.children[0].text = 'my edits';
      adoptDoc(doc); docLocation.connect(dir);
      const write = writeDocumentRevision;
      writeDocumentRevision = async () => false;
      const failure = await reopenWorkspaceDoc(dir, 'a.opml');
      const before = [failure, root.children[0].text, !!fileBinding.folderHandle];
      writeDocumentRevision = write;
      const success = await reopenWorkspaceDoc(dir, 'a.opml');
      const saved = (await readBrowserCopies()).candidates.some(c => JSON.parse(c.raw).root.children[0].text === 'my edits');
      return [...before, success, root.children[0].text, !!fileBinding.folderHandle, saved];
    }), ['blocked', 'my edits', false, 'told', 'disk', true, true]);
    await ctx.close();
  });

  test('#1923 large outline publication and inventory', { skip: skip() }, async t => {
    const origin = swOrigin(), url = await origin.listen();
    t.after(() => origin.close());
    const ctx = await newTestContext({ serviceWorkers: 'block' });
    await enableRevisionFixture(ctx, url);
    const pg = await ctx.newPage(); await pg.goto(url);
    await waitFn(pg, () => _opfsReconciled && _welcomeOpen);
    const result = await pg.evaluate(async () => {
      const doc = mkRoot(); doc.docId = 'large'; doc.children = [mkNode('initial')];
      adoptDoc(doc);
      doc.children = Array.from({ length: 5000 }, (_, i) => mkNode('Line ' + i));
      const ms = [];
      for (let i = 0; i < 6; i++) {
        doc.children[0].text = 'edit ' + i;
        const start = performance.now();
        if (!await writeDocumentRevision(capturePayloadOf(doc))) throw Error('large save failed');
        ms.push(Math.round(performance.now() - start));
      }
      const start = performance.now();
      const inventory = await readBrowserCopies();
      return { ms, scan: Math.round(performance.now() - start), issues: inventory.issues.length,
        retained: inventory.candidates.map(c => JSON.parse(c.raw).root.children[0].text).sort() };
    });
    t.diagnostic(JSON.stringify(result));
    assert.equal(result.issues, 0);
    assert.deepEqual(result.retained, ['edit 0', 'edit 4', 'edit 5']);
    await ctx.close();
  });

  test('#1923 gated boot imports legacy bytes before choosing an independent copy, without seeding the shared file', { skip: skip() }, async t => {
    const origin = swOrigin(), url = await origin.listen();
    t.after(() => origin.close());
    const ctx = await newTestContext({ serviceWorkers: 'block' });
    await enableRevisionFixture(ctx, url);
    const pg = await ctx.newPage(); await pg.goto(url);
    await waitFn(pg, () => _opfsReconciled && _welcomeOpen);
    const raw = await pg.evaluate(async () => {
      const handle = await (await navigator.storage.getDirectory()).getFileHandle('prior.opml', { create: true });
      await idbSet(LASTFILE_KEY, { name: 'prior.opml', handle });
      const doc = mkRoot(); doc.docId = 'legacy'; doc.children = [mkNode('Preserve this draft')];
      const raw = capturePayloadOf(doc);
      localStorage.setItem(AUTOSAVE_KEY, raw);
      return raw;
    });
    for (let i = 0; i < 2; i++) {
      await pg.reload();
      await waitFn(pg, () => _opfsReconciled && !!document.querySelector('.browser-copy'));
      assert.deepEqual(await pg.evaluate(async () => {
        const { candidates } = await readBrowserCopies();
        return [docIsBlank(root), candidates.length, candidates[0].sources.filter(s => s.kind === 'imported').length,
          localStorage.getItem(AUTOSAVE_KEY), !!(await readOpfsAutosave())?.text,
          (await idbGet(LASTFILE_KEY))?.handle?.name, diskTargetOpen()];
      }), [true, 1, 1, raw, false, 'prior.opml', false]);
    }
    await pg.locator('.browser-copy summary').click();
    await pg.getByRole('button', { name: 'Open as copy' }).click();
    await waitFn(pg, () => !_welcomeOpen && !_savePending);
    assert.deepEqual(await pg.evaluate(() => [root.children[0].text, root.docId !== 'legacy', diskTargetOpen(),
      localStorage.getItem(AUTOSAVE_KEY)]), ['Preserve this draft', true, false, raw]);
    await ctx.close();
  });

  test('#1923 an edit while migration waits survives exit and cannot be replaced by late recovery UI', { skip: skip() }, async t => {
    const origin = swOrigin(), url = await origin.listen();
    t.after(() => origin.close());
    const ctx = await newTestContext({ serviceWorkers: 'block' });
    await enableRevisionFixture(ctx, url);
    const holder = await ctx.newPage(); await holder.goto(url);
    await waitFn(holder, () => _opfsReconciled && _welcomeOpen);
    await holder.evaluate(async () => {
      const prior = mkRoot(); prior.docId = 'prior'; prior.children = [mkNode('older tab')];
      localStorage.setItem(AUTOSAVE_KEY, capturePayloadOf(prior));
      await new Promise(ready => navigator.locks.request('pointliner-recovery-import', () =>
        new Promise(resolve => { window.releaseImport = resolve; ready(); })));
    });
    const pg = await ctx.newPage(); await pg.goto(url);
    const staged = await pg.evaluate(() => {
      const doc = mkRoot(); doc.docId = 'new'; doc.children = [mkNode('new work')];
      adoptDoc(doc); markDirty();
      const leaving = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(leaving);
      return [!_opfsReconciled, leaving.defaultPrevented, Object.keys(localStorage)
        .filter(k => k.startsWith(RECOVERY_PREFIX)).map(k => JSON.parse(localStorage.getItem(k)).docId)];
    });
    assert.deepEqual(staged, [true, true, ['new']]);
    await holder.evaluate(() => window.releaseImport());
    await waitFn(pg, () => _opfsReconciled && !_savePending);
    assert.deepEqual(await pg.evaluate(async () => [root.docId, !!document.querySelector('.browser-copy'),
      (await readBrowserCopies()).candidates.map(c => c.docId).sort()]), ['new', false, ['new', 'prior']]);
    await ctx.close();
  });

  test('#1923 a page hidden under a held publication lock leaves a synchronous copy on restart', { skip: skip() }, async t => {
    const origin = swOrigin(), url = await origin.listen();
    t.after(() => origin.close());
    const ctx = await newTestContext({ serviceWorkers: 'block' });
    await enableRevisionFixture(ctx, url);
    const pg = await ctx.newPage(); await pg.goto(url);
    await waitFn(pg, () => _opfsReconciled && _welcomeOpen);
    const staged = await pg.evaluate(async () => {
      const doc = mkRoot(); doc.docId = 'locked'; doc.children = [mkNode('last unacknowledged edit')];
      adoptDoc(doc);
      await new Promise(ready => navigator.locks.request('pointliner-recovery-publish', () =>
        new Promise(() => ready())));
      markDirty();
      window.dispatchEvent(new Event('pagehide'));
      window.dispatchEvent(new Event('pagehide'));
      return [Object.keys(localStorage).filter(k => k.startsWith(RECOVERY_PREFIX)).length, _savePending,
        localStorage.getItem(AUTOSAVE_KEY)];
    });
    assert.deepEqual(staged, [1, true, null]);
    await pg.close();
    const next = await ctx.newPage(); await next.goto(url);
    await waitFn(next, () => _opfsReconciled);
    const row = next.locator('.browser-copy').filter({ hasText: 'last unacknowledged edit' });
    assert.equal(await row.count(), 1);
    await row.locator('summary').click();
    await row.getByText('Open as copy', { exact: true }).click();
    assert.equal(await next.evaluate(() => root.children[0].text), 'last unacknowledged edit');
    await ctx.close();
  });

  test('#1923 restore rotates on time, protects the outgoing edit and never follows a reused id', { skip: skip() }, async t => {
    const origin = swOrigin(), url = await origin.listen();
    t.after(() => origin.close());
    const ctx = await newTestContext({ serviceWorkers: 'block' });
    await enableRevisionFixture(ctx, url);
    const pg = await ctx.newPage(); await pg.goto(url);
    await waitFn(pg, () => _opfsReconciled && _welcomeOpen);
    const result = await pg.evaluate(async () => {
      const doc = mkRoot(); doc.docId = 'same'; doc.children = [mkNode('first')];
      adoptDoc(doc);
      const save = async text => {
        doc.children[0].text = text;
        if (!await writeDocumentRevision(capturePayloadOf(doc))) throw Error('not saved');
      };
      await save('first'); await save('second'); await save('third'); await save('fourth');
      const checkpoint = () => earlierVersionForCurrentDoc()?.root.children[0].text;
      const before = checkpoint();
      const now = Date.now;
      Date.now = () => now() + SNAPSHOT_EVERY_MS + 1;
      try { await save('fifth'); } finally { Date.now = now; }
      const rotated = checkpoint();
      const locks = navigator.locks;
      Object.defineProperty(navigator, 'locks', { configurable: true, value: null });
      const refused = await restoreEarlierVersion();
      const unchanged = root.children[0].text;
      Object.defineProperty(navigator, 'locks', { configurable: true, value: locks });
      const restored = await restoreEarlierVersion();
      const after = root.children[0].text, reverse = checkpoint();
      const replacement = mkRoot(); replacement.docId = 'same'; replacement.children = [mkNode('new')];
      adoptDoc(replacement);
      return [before, rotated, refused, unchanged, restored, after, reverse, hasEarlierVersion(),
        localStorage.getItem(AUTOSAVE_PREV_KEY)];
    });
    assert.deepEqual(result, ['first', 'third', false, 'fifth', true, 'third', 'fifth', false, null]);
    await ctx.close();
  });

  test('#1923 repeated startup finishes staged publication and keeps unique or conflicting buffers', { skip: skip() }, async t => {
    const origin = swOrigin(), url = await origin.listen();
    t.after(() => origin.close());
    const ctx = await newTestContext({ serviceWorkers: 'block' });
    await enableRevisionFixture(ctx, url);
    const pg = await ctx.newPage(); await pg.goto(url);
    await waitFn(pg, () => _opfsReconciled && _welcomeOpen);
    const seed = await pg.evaluate(async () => {
      const doc = mkRoot(); doc.docId = 'recovered'; doc.children = [mkNode('completed stage')];
      const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle(RECOVERY_FOLDER, { create: true });
      const stage = async raw => {
        const name = newRecoveryId() + '.pending';
        const stream = await (await folder.getFileHandle(name, { create: true })).createWritable();
        await stream.write(raw); await stream.close();
        return name;
      };
      const record = { version: 2, revisionId: newRecoveryId(), lineageId: newRecoveryId(), parentRevisionId: null,
        kind: 'live', docId: doc.docId, payload: capturePayloadOf(doc) };
      const raw = JSON.stringify(record);
      await stage(raw); await stage(raw);
      const partial = await stage('{');
      const buffer = (payload, bufferFor = record.revisionId) => {
        const revisionId = newRecoveryId(), key = RECOVERY_PREFIX + revisionId;
        localStorage.setItem(key, JSON.stringify({ ...record, revisionId, lineageId: newRecoveryId(), payload, bufferFor }));
        return key;
      };
      const duplicate = buffer(record.payload);
      const missing = buffer(record.payload, newRecoveryId());
      doc.children[0].text = 'different text';
      const divergent = buffer(capturePayloadOf(doc));
      return { raw, duplicate, missing, divergent, partial, final: record.revisionId + '.json' };
    });
    for (let i = 0; i < 2; i++) {
      await pg.reload();
      await waitFn(pg, () => _opfsReconciled);
      const found = await pg.evaluate(async seed => {
        const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(RECOVERY_FOLDER);
        const names = [];
        for await (const name of dir.keys()) names.push(name);
        return [names.sort(), await (await (await dir.getFileHandle(seed.final)).getFile()).text(),
          [seed.duplicate, seed.missing, seed.divergent].map(k => !!localStorage.getItem(k))];
      }, seed);
      assert.deepEqual(found, [[seed.final, seed.partial].sort(), seed.raw, [false, true, true]]);
    }
    await ctx.close();
  });

  test('#1923 New and Open wait for the outgoing revision and leave unrelated legacy slots untouched', { skip: skip() }, async t => {
    const origin = swOrigin(), url = await origin.listen();
    t.after(() => origin.close());
    const ctx = await newTestContext({ serviceWorkers: 'block' });
    await enableRevisionFixture(ctx, url);
    const pg = await ctx.newPage(); await pg.goto(url);
    await waitFn(pg, () => _opfsReconciled && _welcomeOpen);
    const result = await pg.evaluate(async () => {
      const make = id => {
        const doc = mkRoot(); doc.docId = id; doc.children = [mkNode(id)];
        return doc;
      };
      const foreign = capturePayloadOf(make('foreign'));
      const prev = JSON.stringify({ foreign: { prev: foreign } });
      localStorage.setItem(AUTOSAVE_KEY, foreign);
      localStorage.setItem(AUTOSAVE_PREV_KEY, prev);
      const doc = make('outgoing');
      adoptDoc(doc); markDirty();
      const locks = navigator.locks;
      Object.defineProperty(navigator, 'locks', { configurable: true, value: null });
      await adoptDocWithRestorePoint(make('blocked'), {});
      const refused = root === doc && documentEdits.dirty && storageWarnState === 'hard';
      Object.defineProperty(navigator, 'locks', { configurable: true, value: locks });
      const switching = adoptDocWithRestorePoint(make('stale'), {});
      doc.children[0].text = 'last edit'; markDirty();
      await switching;
      const stale = root === doc;
      await adoptDocWithRestorePoint(make('incoming'), {});
      const { candidates } = await readBrowserCopies();
      return [refused, stale, root.docId, localStorage.getItem(AUTOSAVE_KEY) === foreign,
        localStorage.getItem(AUTOSAVE_PREV_KEY) === prev, candidates.some(c => c.docId === 'outgoing' &&
          JSON.parse(c.raw).root.children[0].text === 'last edit'), hasEarlierVersion()];
    });
    assert.deepEqual(result, [true, true, 'incoming', true, true, true, false]);
    await ctx.close();
  });

  test('#1923 retention keeps a checkpoint and two verified generations and stops at a stale-parent fork', { skip: skip() }, async t => {
    for (const local of [false, true]) {
      const origin = swOrigin(), url = await origin.listen();
      t.after(() => origin.close());
      const ctx = await newTestContext({ serviceWorkers: 'block' });
      await enableRevisionFixture(ctx, url);
      const pg = await ctx.newPage(); await pg.goto(url);
      await waitFn(pg, () => _opfsReconciled && _welcomeOpen);
      const result = await pg.evaluate(async local => {
        if (local) FileSystemFileHandle.prototype.move = undefined;
        const doc = mkRoot(); doc.docId = 'doc'; doc.children = [mkNode('original')];
        adoptDoc(doc);
        const legacy = capturePayloadOf(doc);
        localStorage.setItem(AUTOSAVE_KEY, legacy);
        await importRecoveryCopies();
        const save = async text => {
          doc.children[0].text = text;
          if (!await writeDocumentRevision(capturePayloadOf(doc))) throw Error('not saved');
        };
        const scan = async () => {
          const records = [];
          await readBrowserCopies(records);
          return records.map(r => JSON.parse(r.raw));
        };
        const text = r => JSON.parse(r.payload).root.children[0].text;
        for (const name of ['one', 'two', 'extra']) await save(name);
        const api = local ? Storage.prototype : FileSystemDirectoryHandle.prototype;
        const method = local ? 'removeItem' : 'removeEntry';
        const remove = api[method];
        api[method] = () => { throw Error('cleanup interrupted'); };
        try { await save('three'); } finally { api[method] = remove; }
        if ((await scan()).length !== 5) throw Error('lost a copy during failed cleanup');
        await save('four'); // must retry the failed removal without losing the checkpoint
        const before = await scan();
        const parent = before.find(r => text(r) === 'three');
        doc.children[0].text = 'fork';
        const fork = await publishRecoveryRevision({ ...parent, revisionId: newRecoveryId(),
          parentRevisionId: parent.revisionId, payload: capturePayloadOf(doc) });
        await save('five'); await save('six');
        return [before.map(text).sort(), fork.store, (await scan()).map(text).sort(), localStorage.getItem(AUTOSAVE_KEY) === legacy];
      }, local);
      assert.deepEqual(result, [['four', 'one', 'original', 'three'], local ? 'v2-local' : 'v2-opfs',
        ['five', 'fork', 'four', 'one', 'original', 'six', 'three'], true]);
      await ctx.close();
    }
  });

  test('#1923 a late save cannot bless a replacement document; failure warns until verified retry', { skip: skip() }, async t => {
    const origin = swOrigin(), url = await origin.listen();
    t.after(() => origin.close());
    const ctx = await newTestContext({ serviceWorkers: 'block' });
    await enableRevisionFixture(ctx, url);
    const pg = await ctx.newPage(); await pg.goto(url);
    await waitFn(pg, () => _opfsReconciled && _welcomeOpen);
    await pg.evaluate(async () => {
      const open = text => {
        const doc = mkRoot(); doc.docId = 'reused'; doc.children = [mkNode(text)];
        adoptDoc(doc); markDirty();
      };
      await new Promise(ready => navigator.locks.request('pointliner-recovery-publish', () =>
        new Promise(resolve => { window.releaseSave = resolve; ready(); })));
      open('outgoing');
      const leaving = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(leaving);
      if (!leaving.defaultPrevented || !_savePending) throw Error('unconfirmed save did not guard unload');
      window.oldSave = _lastSavedAt;
      open('incoming'); cancelPendingAutosave();
      window.releaseSave();
    });
    await waitFn(pg, async () => (await readBrowserCopies()).candidates.some(c => c.raw.includes('outgoing')));
    const failed = await pg.evaluate(async () => {
      const same = _lastSavedAt === window.oldSave;
      const close = FileSystemWritableFileStream.prototype.close;
      const set = Storage.prototype.setItem;
      FileSystemWritableFileStream.prototype.close = async function () {
        await this.abort(); throw new Error('close failed');
      };
      Storage.prototype.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); };
      writeAutosavePayloadNow();
      window.restoreStorage = () => {
        FileSystemWritableFileStream.prototype.close = close;
        Storage.prototype.setItem = set;
      };
      return same;
    });
    assert.ok(failed, 'outgoing acknowledgement was retired');
    await waitFn(pg, () => !_savePending);
    assert.deepEqual(await pg.evaluate(() => [unsavedToDisk(), storageWarnState, storageWarnBtn.textContent.trim(),
      document.querySelector('#save-status').dataset.kind, _lastSavedAt === window.oldSave]),
      [true, 'hard', 'Save to file', 'memory', true]);
    await pg.evaluate(() => { window.restoreStorage(); scheduleAutosave(); });
    await waitFn(pg, () => !_savePending && !!_lastSavedAt);
    assert.deepEqual(await pg.evaluate(async () => [unsavedToDisk(), storageWarnState,
      (await readBrowserCopies()).candidates.map(c => JSON.parse(c.raw).root.children[0].text).sort()]),
      [false, null, ['incoming', 'outgoing']]);
    await ctx.close();
  });

  // Use the last shipped reader in a release rehearsal. CI exercises the current reader too.
  test('#1923 rollback reader exports both histories after independent tab saves', { skip: skip() }, async t => {
    const reader = process.env.POINTLINER_ROLLBACK_HTML
      ? readFileSync(process.env.POINTLINER_ROLLBACK_HTML, 'utf8')
      : readFileSync(new URL('../../index.html', import.meta.url), 'utf8')
        .replace('const USE_DOCUMENT_REVISIONS = true;', 'const USE_DOCUMENT_REVISIONS = false;');
    for (const store of ['v2-opfs', 'v2-local']) for (const order of ['AB', 'BA']) {
      const origin = swOrigin(), url = await origin.listen();
      t.after(() => origin.close());
      const ctx = await newTestContext({ serviceWorkers: 'block' });
      await enableRevisionFixture(ctx, url);
      if (store === 'v2-local') await ctx.addInitScript(() => {
        // A browser that cannot move staged files must use the local fallback.
        FileSystemFileHandle.prototype.move = undefined;
      });
      const open = async () => {
        const pg = await ctx.newPage(); await pg.goto(url);
        await waitFn(pg, () => _opfsReconciled && _welcomeOpen, null, 10000);
        return pg;
      };
      const tabs = { A: await open(), B: await open() };
      for (const [id, page] of Object.entries(tabs)) {
        await page.evaluate(async id => {
          const doc = mkRoot(); doc.docId = id;
          doc.children = [mkNode(id + ' earlier')];
          const previous = readPrevVersions();
          previous[id] = { prev: capturePayloadOf(doc), at: Date.now() };
          localStorage.setItem(AUTOSAVE_PREV_KEY, JSON.stringify(previous));
        }, id);
      }
      const imported = await tabs.A.evaluate(() => importRecoveryCopies());
      assert.ok(imported.ok && imported.imported === 2);
      await Promise.all(Object.entries(tabs).map(async ([id, pg]) => {
        await pg.evaluate(id => {
          const doc = mkRoot(); doc.docId = id;
          doc.children = [mkNode(id + ' intermediate')];
          adoptDoc(doc); markDirty(); writeAutosavePayloadNow();
        }, id);
        await waitFn(pg, () => !_savePending && !!_lastSavedAt);
        await pg.locator('#outline .node-content').first().click();
        await pg.keyboard.press('Control+a');
        await pg.keyboard.type(id + ' latest');
        await pg.keyboard.press('Escape');
        await waitFn(pg, async ({ id, store }) => !_savePending &&
          (await readBrowserCopies()).candidates.some(c => c.docId === id &&
            c.sources.some(s => s.store === store && s.kind === 'live') &&
            JSON.parse(c.raw).root.children[0].text === id + ' latest'), { id, store }, 5000);
        assert.equal(await pg.evaluate(() => localStorage.getItem(AUTOSAVE_KEY)), null);
      }));
      for (const id of order) await tabs[id].close();
      await ctx.route(url, route => route.fulfill({ contentType: 'text/html', body: reader }));
      // Simulate loss of access, not deletion. Only the selected store survives restart.
      await ctx.addInitScript(store => {
        const blocked = () => { throw new DOMException('blocked', 'SecurityError'); };
        if (store === 'v2-local') Object.defineProperty(navigator.storage, 'getDirectory', { value: blocked });
        else Object.defineProperty(window, 'localStorage', { get: blocked });
      }, store);
      await ctx.setOffline(true);
      const pg = await open();
      await pg.getByRole('button', { name: 'Recover browser copies…' }).click();
      await pg.locator('.browser-copy').first().waitFor();
      const records = await pg.evaluate(async store => {
        const { candidates } = await readBrowserCopies();
        return candidates.filter(c => c.sources.some(s => s.kind && s.store === store)).map(c =>
          [c.docId, JSON.parse(c.raw).root.children[0].text]);
      }, store);
      for (const id of ['A', 'B']) for (const version of ['earlier', 'latest']) {
        const text = id + ' ' + version;
        assert.ok(records.some(([doc, line]) => doc === id && line === text), text);
        const row = pg.locator('.browser-copy').filter({ hasText: text });
        await row.locator('summary').click();
        const [download] = await Promise.all([pg.waitForEvent('download'), row.getByText('Download copy', { exact: true }).click()]);
        const xml = readFileSync(await download.path(), 'utf8');
        const restored = await pg.evaluate(xml => fromOpml(xml), xml);
        assert.equal(restored.children[0].text, text);
        assert.notEqual(restored.docId, id);
      }
      await ctx.close();
    }
  });

  test('browser copies: download the selected revision without opening it or changing storage', { skip: skip() }, async () => {
    const pg = await fresh();
    const before = await pg.evaluate(() => {
      const doc = mkRoot(); doc.docId = 'other'; doc.children = [mkNode('Travel notes')];
      const record = { version: 2, docId: 'other', lineageId: 'trip', revisionId: 'trip-notes',
        parentRevisionId: null, kind: 'earlier', payload: serializeRecovery(doc, {}, 42) };
      localStorage.setItem('pointliner_recovery_v2:trip-notes', JSON.stringify(record));
      localStorage.setItem('pointliner_recovery_v2:broken', '{broken');
      openFileMenu();
      return [root.docId, localStorage.getItem('pointliner_recovery_v2:trip-notes')];
    });
    await pg.click('#btn-browser-copies');
    const row = pg.locator('.browser-copy').filter({ hasText: 'Travel notes' });
    await row.locator('summary').click();
    const download = async label => {
      const [file] = await Promise.all([pg.waitForEvent('download'), pg.getByRole('button', { name: label, exact: true }).click()]);
      const stream = await file.createReadStream();
      let text = '';
      for await (const chunk of stream) text += chunk.toString();
      return text;
    };
    const xml = await download('Download copy');
    assert.equal(await pg.evaluate(xml => fromOpml(xml).children[0].text, xml), 'Travel notes');
    assert.equal(await download('Original JSON'), JSON.parse(before[1]).payload);
    assert.equal(await download('Download unreadable record 1'), '{broken');
    assert.deepEqual(await pg.evaluate(() => [root.docId, localStorage.getItem('pointliner_recovery_v2:trip-notes')]), before);
    assert.deepEqual(getPageErrors(), []);
  });

  test('browser copies: preview inert text and ignore stale reads after dismissal', { skip: skip() }, async () => {
    const pg = await fresh();
    await pg.evaluate(() => {
      window.beforeRecovery = root;
      window.savedReader = readBrowserCopies;
      readBrowserCopies = () => new Promise(resolve => { window.finishRecovery = resolve; });
      openFileMenu();
    });
    await pg.click('#btn-browser-copies');
    await pg.keyboard.press('Escape');
    await pg.evaluate(async () => {
      openStarterGallery({ welcome: true });
      window.finishRecovery({ candidates: [], issues: [] });
      await new Promise(requestAnimationFrame);
      readBrowserCopies = async () => ({
        candidates: [{ raw: JSON.stringify({ root: { children: [{ text: '<b>Taxi</b> {2d6}' }] }, fileName: 'Plan' }),
          displaced: true, sources: [{ store: 'previous' }] }], issues: [{ store: 'local', reason: 'unavailable' }],
      });
    });
    const welcome = pg.locator('#io-card.welcome');
    assert.ok(await welcome.isVisible());
    await welcome.getByRole('button', { name: 'Recover browser copies…' }).click();
    const summary = pg.locator('.browser-copy summary');
    await summary.waitFor();
    await pg.locator('#io-card .io-close').focus();
    await pg.keyboard.press('Shift+Tab');
    assert.ok(await summary.evaluate(el => el === document.activeElement));
    await pg.keyboard.press('Tab');
    assert.ok(await pg.locator('#io-card .io-close').evaluate(el => el === document.activeElement));
    await summary.click();
    await pg.locator('#io-card .io-close').focus();
    await pg.keyboard.press('Shift+Tab');
    assert.equal(await pg.evaluate(() => document.activeElement.textContent), 'Open as copy');
    await pg.keyboard.press('Tab');
    assert.ok(await pg.locator('#io-card .io-close').evaluate(el => el === document.activeElement));
    assert.match(await pg.locator('.browser-copy').innerText(), /Saved under another document/);
    assert.equal(await pg.locator('.browser-copy p').innerText(), '<b>Taxi</b> {2d6}');
    assert.equal(await pg.locator('.browser-copy b').count(), 0);
    assert.match(await pg.locator('#io-card .io-lede').innerText(), /could not be read/);
    await pg.keyboard.press('Escape');
    await welcome.waitFor();
    assert.ok(await pg.evaluate(() => {
      readBrowserCopies = window.savedReader;
      return root === window.beforeRecovery && _welcomeOpen;
    }));
    assert.deepEqual(getPageErrors(), []);
  });

}
