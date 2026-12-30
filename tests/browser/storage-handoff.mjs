import assert from 'node:assert/strict';

export function registerStorageHandoffTests({ test, skip, swOrigin, waitFn, fresh, newTestContext, getPageErrors }) {
  // #1923: the legacy shared-slot fixture. Both tabs exist before either writes.
  test('#1923 two documents, two earlier versions, alternating autosaves and offline restart', { skip: skip() }, async t => {
    const { inventoryLegacyRecovery } = await import('../../tools/recovery-inventory.mjs');
    for (const order of ['AB', 'BA']) {
      const origin = swOrigin(), url = await origin.listen();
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
      const { live, restore, copies, depth } = await reopened.evaluate(async () => {
        const pair = node => [node.docId, node.children[0].text];
        return {
          live: pair(root), restore: pair(earlierVersionForCurrentDoc().root), depth: MAX_OPML_DEPTH,
          copies: { local: localStorage.getItem(AUTOSAVE_KEY), opfs: (await readOpfsAutosave()).text,
            previous: localStorage.getItem(AUTOSAVE_PREV_KEY) },
        };
      });
      const { candidates, issues } = inventoryLegacyRecovery(copies, depth);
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

  // #1840: two tabs share ONE OPFS autosave.json. With the localStorage slot off (past its ceiling),
  // the slot's foreign-document guard never ran, so the last tab to write erased the other tab's
  // only durable copy. Two real pages on one origin, real OPFS.
  test('#1840 a tab overwriting another document in OPFS keeps it as a restore point and says so', { skip: skip() }, async t => {
    const origin = swOrigin();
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
    await pg.locator('.browser-copy summary').click();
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
