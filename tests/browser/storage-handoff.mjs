import assert from 'node:assert/strict';

export function registerStorageHandoffTests({ test, skip, swOrigin, waitFn, fresh, newTestContext, getPageErrors }) {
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
}
