import assert from 'node:assert/strict';

export function registerAutosaveSchedulingTests({ test, skip, fresh, waitFn, getPageErrors }) {
  // #1440 — the folder write follows the DOCUMENT, not the view.
  //
  // A source-pin can prove the `&& dirty` is present; only driving proves the write stops happening,
  // and that a REAL edit still lands (which is the half that matters — a gate that also suppresses
  // genuine saves would be far worse than the churn it fixes).
  //
  // Driven on the pre-fix build: with a connected folder and a CLEAN document, toggling the agenda
  // "Done" filter produced one full serialize + atomic write whose body was identical apart from a
  // fresh <dateModified>.
  test('#1440 a view toggle writes nothing; a real edit still writes', { skip: skip() }, async () => {
    const pg = await fresh();
    await pg.evaluate(() => {
      // adoptDoc resets the workspace state, so stand in for the folder AFTER loading (measured: the
      // reverse order silently produced zero writes and looked like a passing fix).
      adoptDoc(fromOpml('<?xml version="1.0"?><opml version="2.0"><head><title>N</title></head><body>' +
        '<outline text="## Groceries"><outline text="Aldi {prop cost: 92.4}"/>' +
        '<outline text="Lidl {prop cost: 40.1}"/></outline></body></opml>'));
      zoomRoot.home(); render();
      window.__writes = [];
      window.safeWriteOpml = async (dir, name, opml) => { window.__writes.push(opml); };
      window.anchorWorkspaceFile = async () => {};
      window.refreshOwnDocInIndex = () => {};
      docLocation.resume({ name: 'nb', getFileHandle: async () => fileBinding.folderHandle });
      fileBinding.folder({ getFile: async () => ({ lastModified: fileVersions.folder.modified, size: fileVersions.folder.size }) });
      docLocation.rename('notes.opml');
      documentEdits.saved();               // the document is SAVED; nothing is pending
    });

    // A pure view toggle: agenda filter state lives in the JSON payload, not in any point's text.
    await pg.evaluate(() => { agendaShowDone = !agendaShowDone; scheduleAutosave(); });
    await pg.waitForTimeout(1400);         // past the 800ms debounce
    const afterView = await pg.evaluate(() => window.__writes.length);
    assert.equal(afterView, 0,
      'a view-only toggle must not rewrite the document file — it churns mtime, wakes folder sync, ' +
      'and re-anchors the staleness guard, all for a byte-identical body');

    // The half that must NOT regress: a genuine edit still reaches disk.
    await pg.evaluate(() => { root.children[0].children[0].text += ' extra'; markDirty(); });
    await waitFn(pg, () => window.__writes.length > 0, null, 15000).catch(() => {});
    const afterEdit = await pg.evaluate(() => window.__writes.length);
    assert.equal(afterEdit, 1, 'a real text edit must still write the document');
    const wrote = await pg.evaluate(() => /extra/.test(window.__writes[0] || ''));
    assert.ok(wrote, 'and the write must contain the edit, not a stale serialization');
  });

  // A keystroke that lands while the folder write is in flight. The write resolved and called
  // markClean(), so the debounce that followed skipped the folder (`fileBinding.folderHandle && dirty`) and the
  // file never received the keystroke while the chip said saved. The write is held on a promise this
  // test releases, so the keystroke lands inside the await by construction; no timer decides it.
  test('a keystroke during an in-flight folder write stays unsaved and reaches the file next', { skip: skip() }, async () => {
    const pg = await fresh();
    await pg.evaluate(() => {
      adoptDoc(fromOpml('<?xml version="1.0"?><opml version="2.0"><head><title>N</title></head><body>' +
        '<outline text="one"/></body></opml>'));
      zoomRoot.home(); render();
      window.__writes = []; window.__held = []; window.__anchors = 0;
      window.safeWriteOpml = (dir, name, opml) => new Promise(r => window.__held.push(() => { window.__writes.push(opml); r(); }));
      window.anchorWorkspaceFile = async () => { window.__anchors++; };
      window.refreshOwnDocInIndex = () => {};
      docLocation.resume({ name: 'nb', getFileHandle: async () => fileBinding.folderHandle });
      fileBinding.folder({ getFile: async () => ({ lastModified: fileVersions.folder.modified, size: fileVersions.folder.size }) });
      docLocation.rename('notes.opml');
      root.children[0].text = 'one two'; markDirty(); clearTimeout(autosaveTimer);
      writeAutosavePayloadNow();             // the debounce body: dirty, so it starts the folder write
    });
    await waitFn(pg, () => window.__held.length === 1);
    await pg.evaluate(() => { root.children[0].text = 'one two three'; markDirty(); clearTimeout(autosaveTimer); });
    await pg.evaluate(() => window.__held[0]());
    await waitFn(pg, () => !_wsWriting);
    const mid = await pg.evaluate(() => ({ dirty: documentEdits.dirty, unsaved: unsavedToDisk(), anchors: window.__anchors, wrote: window.__writes.slice() }));
    assert.equal(mid.wrote.length, 1);
    assert.ok(!/three/.test(mid.wrote[0]), 'the first write was serialized before the keystroke');
    assert.equal(mid.dirty, true, 'the file lacks "three", so the document must not be marked saved');
    assert.equal(mid.unsaved, true, 'and the save state must say so');
    assert.equal(mid.anchors, 1, 'our write still re-anchors, so the follow-up is not read as an external change');

    await pg.evaluate(() => writeAutosavePayloadNow());   // the debounce the keystroke scheduled
    await waitFn(pg, () => window.__held.length === 2);
    await pg.evaluate(() => window.__held[1]());
    await waitFn(pg, () => !_wsWriting && !documentEdits.dirty);
    const last = await pg.evaluate(() => window.__writes[1] || '');
    assert.ok(/one two three/.test(last), 'the follow-up write carries the keystroke');
    assert.deepEqual(getPageErrors(), []);
  });

  // #1888: the debounced autosave serializes the whole document (~118 ms at 50k points). Run from the
  // 800 ms timer it landed exactly when the user paused, so a keystroke resumed in that window waited
  // for all of it. It now runs from requestIdleCallback. The idle queue is held by this check, so the
  // order is decided by construction, not by a timer. Driven on the pre-fix build: the queue never
  // received the write (it ran inside the timer task) and the first wait timed out.
  test('#1888 the debounced autosave writes from an idle callback; typing or a flush cancels it', { skip: skip() }, async () => {
    const pg = await fresh();
    await pg.evaluate(() => {
      window.__idle = []; window.__writes = [];
      window.requestIdleCallback = (fn, opts) => window.__idle.push({ fn, opts, cancelled: false });
      window.cancelIdleCallback = (id) => { if (window.__idle[id - 1]) window.__idle[id - 1].cancelled = true; };
      const sink = USE_DOCUMENT_REVISIONS ? 'writeDocumentRevision' : 'writeLocalAutosave';
      const write = window[sink];
      window[sink] = p => { window.__writes.push(JSON.parse(p).root.children[0].text); return write(p); };
    });
    await pg.keyboard.type('a');
    await waitFn(pg, () => window.__idle.length === 1);
    const queued = await pg.evaluate(() => ({ writes: window.__writes.length, timeout: window.__idle[0].opts?.timeout }));
    assert.equal(queued.writes, 0, 'the debounce queues the write for idle time instead of running it in the timer task');
    assert.ok(queued.timeout > 0 && queued.timeout <= 2000, 'with a deadline, so a busy page still saves');

    await pg.keyboard.type('b');           // typing resumed before the idle callback ran
    assert.equal(await pg.evaluate(() => window.__idle[0].cancelled), true, 'a keystroke cancels the queued write');
    await waitFn(pg, () => window.__idle.length === 2);
    await pg.evaluate(() => window.__idle[1].fn({ timeRemaining: () => 50, didTimeout: false }));
    assert.deepEqual(await pg.evaluate(() => window.__writes), ['ab'], 'the idle callback writes once, with both keys');

    await pg.keyboard.type('c');
    await waitFn(pg, () => window.__idle.length === 3);
    const flushed = await pg.evaluate(() => { flushPendingAutosave(); return { writes: window.__writes.slice(), cancelled: window.__idle[2].cancelled }; });
    assert.deepEqual(flushed, { writes: ['ab', 'abc'], cancelled: true },
      'pagehide still writes a write that is waiting for idle time, synchronously, and cancels the idle copy');
    assert.deepEqual(getPageErrors(), []);
  });
}
