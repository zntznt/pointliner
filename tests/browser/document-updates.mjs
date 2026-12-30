// What one change to the document must set off, recorded before markDirty is split: the change is one undo
// step, every value that depends on it is worked out again, and nothing goes on saying "saved". The changes are
// real keys and the results are what the page shows or the saved copy holds, so no internal counter is named.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

export function registerDocumentUpdateTests({ test, skip, fresh, resumeOnlyDraft, newContext, app, waitFn, settle, slotHas, swOrigin, bootIn }) {
  // These points, nothing to undo, and the browser's copy already written. From here the autosave waits in
  // __idle until a test runs it, so "Saving…" cannot turn into "Saved" behind a slow machine's back.
  const start = async (pg, texts) => {
    await pg.evaluate(texts => {
      closeIo(); commitActiveEdit(); document.activeElement?.blur();
      window.__idle = [];
      window.requestIdleCallback = fn => window.__idle.push(fn);
      window.cancelIdleCallback = id => { window.__idle[id - 1] = null; };
      root.children = texts.map(t => mkNode(t));
      buildIndex(root, null); promoteLoadedShorthand(root); undoStack.length = redoStack.length = 0;
      markDirty(); render(); flushPendingAutosave();
    }, texts);
    await settle(pg);
  };
  const openEnd = async (pg, i) => {
    await pg.evaluate(i => focusNodeAtOffset(root.children[i].id, 0), i);
    await pg.keyboard.press('End');
    await settle(pg);
  };
  const autosave = async pg => {
    await waitFn(pg, () => window.__idle.some(Boolean));
    await pg.evaluate(() => { const i = window.__idle.findIndex(Boolean), fn = window.__idle[i]; window.__idle[i] = null; fn(); });
    await waitFn(pg, () => !USE_DOCUMENT_REVISIONS || !_savePending);
  };
  const chip = pg => pg.evaluate(() => document.getElementById('save-status').dataset.kind);
  const texts = pg => pg.evaluate(() => root.children.map(n => n.text));
  const kept = pg => pg.evaluate(async () => {
    const raw = USE_DOCUMENT_REVISIONS ? [...recoveryHeads(await readBrowserCopies())].find(c => c.docId === root.docId)?.raw
      : localStorage.getItem('pointliner_autosave');
    return JSON.parse(raw).root.children.map(n => n.text);
  });

  test('typing in a point is one undo step across an autosave, and undo and redo are saved like any edit', { skip: skip() }, async () => {
    const pg = await fresh();
    await start(pg, ['One', 'Two']);
    assert.equal(await chip(pg), 'saved', 'precondition');
    await openEnd(pg, 0);
    await pg.keyboard.type(' more');
    assert.equal(await chip(pg), 'saving', 'the first letters end "Saved"');
    await autosave(pg);
    assert.deepEqual([await chip(pg), await kept(pg)], ['saved', ['One more', 'Two']], 'the copy lands in the middle of the typing');
    await pg.keyboard.type(' words');
    assert.equal(await chip(pg), 'saving', 'and the next letters end "Saved" again');

    await pg.keyboard.press('Control+z');
    assert.deepEqual([await texts(pg), await chip(pg)], [['One', 'Two'], 'saving'], 'one undo takes back all of it, and is itself unsaved');
    assert.equal(await pg.evaluate(() => undoStack.length), 0, 'with no second step left behind');
    await autosave(pg);
    assert.deepEqual([await chip(pg), await kept(pg)], ['saved', ['One', 'Two']], 'the copy holds what undo left');

    await pg.keyboard.press('Control+y');
    assert.deepEqual([await texts(pg), await chip(pg)], [['One more words', 'Two'], 'saving'], 'redo brings all of it back');
    await autosave(pg);
    assert.deepEqual(await kept(pg), ['One more words', 'Two']);
    await pg.close();
  });

  test('editing a variable in its text updates the calculation that reads it, and one undo puts both back', { skip: skip() }, async () => {
    const pg = await fresh();
    await start(pg, ['Price {price := 10}', 'Total {= price * 2}', 'Plain']);
    const read = () => pg.evaluate(() => ({ price: collectVars().price, total: document.querySelector('#outline .math-result').textContent }));
    assert.deepEqual(await read(), { price: 10, total: '20' }, 'precondition');
    assert.equal(await pg.evaluate(() => collectVars() === collectVars()), true, 'precondition: the values are remembered between edits, so only an edit can refresh them');

    await openEnd(pg, 0);
    await pg.keyboard.press('ArrowLeft');       // inside the braces, after 10
    await pg.keyboard.type('5');
    await pg.keyboard.press('Escape');
    await settle(pg);
    assert.deepEqual(await read(), { price: 105, total: '210' });

    await pg.keyboard.press('Control+z');
    await settle(pg);
    assert.deepEqual(await read(), { price: 10, total: '20' });
    assert.equal(await pg.evaluate(() => undoStack.length), 0, 'one step');
    await pg.close();
  });

  test('an open Variables panel and an open agenda follow an edit without being reopened', { skip: skip() }, async () => {
    const pg = await fresh();
    await start(pg, ['Price {price := 10}', 'Call Ana']);
    await pg.evaluate(() => {
      root.children[1].props = [{ key: 'due', val: todayISO() }];
      markDirty(); render(); openAgenda(); openVarPanel();
    });
    await settle(pg);
    const shows = (sel, text) => waitFn(pg, ([sel, text]) => document.querySelector(sel).textContent.includes(text), [sel, text], 5000);
    await shows('#agenda-strip', 'Call Ana');
    await shows('#var-panel-list', '10');

    await openEnd(pg, 1);
    await pg.keyboard.type(' back');
    await shows('#agenda-strip', 'Call Ana back');
    await openEnd(pg, 0);
    await pg.keyboard.press('ArrowLeft');
    await pg.keyboard.type('5');
    await pg.keyboard.press('Escape');
    await shows('#var-panel-list', '105');
    await pg.close();
  });

  test('a file save cannot mark later typing or undo as saved', { skip: skip() }, async () => {
    const pg = await fresh();
    await start(pg, ['One']);
    await pg.evaluate(() => {
      window.__files = []; window.__release = null;
      fileBinding.standalone({ name: 'notes.opml', async getFile() { return new Blob([window.__files.at(-1) || '']); }, async createWritable() {
        let data;
        return { async write(d) { data = d; }, async close() { await new Promise(r => { window.__release = r; }); window.__files.push(data); } };
      } });
      fileVersions.recordText(fileBinding.handle, '');
      docLocation.rename('notes.opml'); markClean();
    });
    const state = pg => pg.evaluate(() => document.getElementById('save-status').dataset.kind + (document.getElementById('toolbar-row').classList.contains('dirty') ? ', dot' : ''));
    const saveKey = async () => { await pg.keyboard.press('Control+s'); await waitFn(pg, () => !!window.__release); };
    // Let the file close, then wait for everything the save does after it.
    const land = async () => {
      await pg.evaluate(async () => { const r = window.__release; window.__release = null; r(); await standaloneWrites; });
      await settle(pg);
      return pg.evaluate(() => fromOpml(window.__files.at(-1)).children.map(n => n.text));
    };
    assert.equal(await state(pg), 'saved', 'precondition');
    await openEnd(pg, 0);
    await pg.keyboard.type(' A');
    assert.equal(await state(pg), 'unsaved, dot');

    await saveKey();
    await pg.keyboard.type(' B');               // while the file is still being written
    assert.deepEqual([await land(), await texts(pg)], [['One A'], ['One A B']], 'the file was written without the later letters');
    assert.equal(await state(pg), 'unsaved, dot', 'so the page must not say it is saved');
    await autosave(pg);
    assert.equal(await state(pg), 'unsaved, dot', 'nor may the browser copy landing say so for the file');

    await saveKey();
    assert.deepEqual(await land(), ['One A B']);
    assert.equal(await state(pg), 'saved', 'the next save holds everything');

    await pg.keyboard.press('Control+z');
    assert.deepEqual([await texts(pg), await state(pg)], [['One'], 'unsaved, dot'], 'undo after a save differs from the file again');
    await saveKey();
    assert.deepEqual(await land(), ['One']);
    await autosave(pg);                         // until the browser's copy lands too, the page says "Saving…"
    assert.equal(await state(pg), 'saved');
    await pg.close();
  });

  test('the live examples are not kept until the first edit, which makes them your document', { skip: skip() }, async () => {
    const pg = await (await newContext({ serviceWorkers: 'block' })).newPage();
    await pg.goto(app);
    await waitFn(pg, () => _opfsReconciled && _welcomeOpen);
    await pg.getByRole('button', { name: 'Open the Welcome tour as a live example' }).click();
    await settle(pg);
    const look = () => pg.evaluate(async () => {
      flushPendingAutosave();                   // whatever is waiting to be kept, keep it now
      return { banner: document.getElementById('storage-warn').classList.contains('on'),
        chip: document.getElementById('save-status').style.display !== 'none', kept: USE_DOCUMENT_REVISIONS ? !!(await readBrowserCopies()).candidates.length : localStorage.getItem('pointliner_autosave') !== null };
    });
    const untouched = { banner: true, chip: false, kept: false };
    assert.deepEqual(await look(), untouched, 'on arrival');
    const first = pg.locator('#outline .node-content').first();
    await first.click();
    await pg.keyboard.press('Escape');
    await settle(pg);
    assert.deepEqual(await look(), untouched, 'reading a point is not an edit');

    await first.click();
    await pg.keyboard.press('End');
    await pg.keyboard.type(' MINE');
    assert.deepEqual(await look(), { banner: false, chip: true, kept: true }, 'the first letters are');
    await slotHas(pg, 'MINE');
    await pg.reload();
    await resumeOnlyDraft(pg);
    await waitFn(pg, () => _opfsReconciled && document.getElementById('outline').textContent.includes('MINE'));
    assert.equal(await pg.evaluate(() => _welcomeOpen), false, 'and a reload opens it, not the first-run chooser');
    await pg.close();
  });

  // The shared document is read before the rest of the page's state exists. Refreshing the status that early
  // throws, and a good snapshot is then reported as corrupt although it is on screen.
  test('a shared snapshot opens as a good copy with nothing unsaved, and its first edit is unsaved', { skip: skip() }, async () => {
    const island = '<script type="application/xml" id="pl-embedded-doc"></script>', shell = readFileSync(new URL(app), 'utf8');
    assert.equal(shell.split(island).length, 2, 'precondition: one empty island');
    const body = shell.replace(island, island.replace('></', '><?xml version="1.0"?><opml version="2.0"><head><title>Snap</title></head><body><outline text="Shared"/></body></opml></'));
    const pg = await (await newContext({ serviceWorkers: 'block' })).newPage(), errors = [];
    pg.on('pageerror', e => errors.push(String(e)));
    await pg.addInitScript(() => {
      window.__said = [];
      new MutationObserver(ms => { for (const m of ms) if (m.target.id === 'flash-hint' || m.target.parentElement?.id === 'flash-hint') window.__said.push(m.target.textContent); })
        .observe(document, { subtree: true, childList: true, characterData: true });
    });
    const address = 'https://snapshot.test/';
    await pg.route('**/*', r => r.request().url() === address ? r.fulfill({ contentType: 'text/html; charset=utf-8', body }) : r.abort());
    await pg.goto(address);
    await waitFn(pg, () => window.__said.some(t => t.includes('Opened a shared snapshot')));
    const state = () => pg.evaluate(() => ({ texts: root.children.map(n => n.text), shared: loadedFromEmbed, failed: embedRestoreFailed,
      unsaved: unsavedToDisk(), dot: document.getElementById('toolbar-row').classList.contains('dirty') }));
    assert.deepEqual(await state(), { texts: ['Shared'], shared: true, failed: false, unsaved: false, dot: false });
    assert.equal(await pg.evaluate(() => window.__said.some(t => /corrupt/.test(t))), false, 'and nobody is told it is corrupt');

    await pg.locator('#outline .node-content').first().click();
    await pg.keyboard.press('End');
    await pg.keyboard.type(' edited');
    assert.deepEqual(await state(), { texts: ['Shared edited'], shared: true, failed: false, unsaved: true, dot: true });
    assert.equal(await chip(pg), 'unsaved');
    assert.deepEqual(errors, []);
    await pg.close();
  });

  // What the page says about saving, once whatever a folder change started is over. The folder is a real one in
  // the private storage of a throwaway profile; only its picker and permission answers are stand-ins.
  const folderPage = async (t, text = 'Mine', legacy = false) => {
    const origin = swOrigin({ legacy }), url = await origin.listen();
    t.after(() => origin.close());
    const pg = await bootIn(await newContext({ serviceWorkers: 'block' }), url, () => {
      FileSystemHandle.prototype.queryPermission = async () => 'prompt';
      FileSystemHandle.prototype.requestPermission = async () => 'granted';
      window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('notes', { create: true });
    });
    await pg.evaluate(text => { root.children = [mkNode(text)]; buildIndex(root, null); markDirty(); render(); }, text);
    await slotHas(pg, text);
    return pg;
  };
  const quiet = async pg => {
    await waitFn(pg, () => _opfsReconciled && autosaveTimer === null && !_autosaveIdleCancel && !_wsWriting);
    await settle(pg);
  };
  const says = async pg => {
    await quiet(pg);
    return pg.evaluate(() => document.querySelector('#save-status .ss-text').textContent.replace(/just now|\d+ min ago/, 'in the browser')
      + (document.getElementById('toolbar-row').classList.contains('dirty') ? ', dot' : ''));
  };
  const menuRow = async (pg, row, said) => {
    await pg.locator('#logo-btn').click();
    await pg.locator(row).click();
    if (said) await pg.locator('#flash-hint', { hasText: said }).waitFor();
  };
  const connect = pg => menuRow(pg, '#btn-workspace', /Folder connected/);
  const inFile = pg => pg.evaluate(async () => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('notes');
    return fromOpml(await (await (await dir.getFileHandle(docLocation.name)).getFile()).text()).children.map(n => n.text);
  });
  const editInFolder = async pg => {              // the folder's own autosave has then set the status itself
    await openEnd(pg, 0);
    await pg.keyboard.type(' kept');
    await waitFn(pg, () => !documentEdits.dirty);
  };
  const loseFolder = pg => pg.evaluate(() => { docLocation.directory.getFileHandle = async () => { throw new DOMException('Access lost', 'NotAllowedError'); }; });
  const reconnect = async pg => {
    await pg.evaluate(() => { delete docLocation.pending.getFileHandle; });
    await menuRow(pg, '#btn-workspace', /Folder reconnected/);
  };

  test('Connect cannot write a replacement document into the file being created', { skip: skip() }, async t => {
    const pg = await folderPage(t);
    const seen = await pg.evaluate(async () => {
      const dir = await showDirectoryPicker(), get = dir.getFileHandle.bind(dir);
      window.showDirectoryPicker = async () => dir;
      let created;
      dir.getFileHandle = async (name, options) => {
        created = await get(name, options);
        delete dir.getFileHandle;
        const other = mkRoot();
        other.children = [mkNode('Other document')];
        adoptDoc(other, { fileName: 'other.opml' });
        return created;
      };
      await connectWorkspace();
      const bytes = await (await created.getFile()).text();
      return [bytes && fromOpml(bytes).children[0].text, docLocation.name, !!fileBinding.folderHandle];
    });
    assert.deepEqual(seen, ['', 'other.opml', false]);
    assert.deepEqual(pg.__errs, []);
  });

  test('Connect cannot replace typing in a blank document while opening a matching file', { skip: skip() }, async t => {
    const pg = await folderPage(t);
    const seen = await pg.evaluate(async () => {
      const dir = await showDirectoryPicker(), name = 'notes.opml';
      const fh = await dir.getFileHandle(name, { create: true });
      const w = await fh.createWritable();
      await w.write(toOpml(root)); await w.close();
      const blank = mkRoot();
      blank.children = [mkNode('')];
      adoptDoc(blank, { fileName: name });
      window.showDirectoryPicker = async () => dir;
      dir.getFileHandle = async () => {
        delete dir.getFileHandle;
        root.children[0].text = 'Typed while opening';
        markDirty();
        return fh;
      };
      await connectWorkspace();
      return [root.children[0].text, !!docLocation.directory, !!fileBinding.folderHandle, fromOpml(await (await fh.getFile()).text()).children[0].text];
    });
    assert.deepEqual(seen, ['Typed while opening', false, false, 'Mine']);
    assert.deepEqual(pg.__errs, []);
  });

  test('connecting and disconnecting a folder change what the save status says at once', { skip: skip() }, async t => {
    const pg = await folderPage(t), seen = [await says(pg)];
    await connect(pg);
    seen.push(await says(pg));
    await editInFolder(pg);
    seen.push(await says(pg));
    await menuRow(pg, '#btn-workspace-disconnect', /Folder disconnected/);
    seen.push(await says(pg));
    assert.deepEqual(seen, ['Saved in the browser', 'Saved to folder', 'Saved to folder', 'Saved in the browser']);
    assert.deepEqual(pg.__errs, []);
  });

  // The autosave waits here from now on, so what is on disk before and after it is not a matter of speed.
  const holdAutosave = pg => pg.evaluate(() => {
    const ask = window.requestIdleCallback, cancel = window.cancelIdleCallback;
    let waiting = [];
    window.requestIdleCallback = fn => { waiting.push(fn); return waiting.length; };
    window.cancelIdleCallback = id => { waiting[id - 1] = null; };
    window.__letAutosave = () => {
      window.requestIdleCallback = ask; window.cancelIdleCallback = cancel;
      for (const fn of waiting) fn?.();
    };
    window.__autosaveWaits = () => waiting.some(Boolean);
  });
  // Run the autosave if one was scheduled; without one, what was missed stays missed.
  const letAutosave = async pg => {
    await waitFn(pg, () => window.__autosaveWaits() || autosaveTimer === null);
    await pg.evaluate(() => window.__letAutosave());
    await waitFn(pg, () => autosaveTimer === null && !_autosaveIdleCancel && !_wsWriting);
    await settle(pg);
  };
  // As it is right now, with writes still under way.
  const now = async pg => [await pg.evaluate(() => [document.getElementById('save-status').dataset.kind, unsavedToDisk(), !!document.querySelector('#io-back.on')]), await inFile(pg)];
  // The first write of the file waits before it lands.
  const holdFirstWrite = pg => pg.evaluate(() => {
    const create = FileSystemFileHandle.prototype.createWritable, gate = new Promise(resolve => { window.__release = resolve; });
    FileSystemFileHandle.prototype.createWritable = async function (...args) {
      const w = await create.apply(this, args), close = w.close.bind(w);
      if (this.name.endsWith('.opml')) w.close = async () => { window.__closing = true; await gate; return close(); };
      return w;
    };
  });
  const connectMissing = async (pg, typed) => {
    await holdFirstWrite(pg);
    await menuRow(pg, '#btn-workspace');
    await waitFn(pg, () => window.__closing === true);
    await typed();
    await pg.evaluate(() => window.__release());
    await pg.locator('#flash-hint', { hasText: /Folder connected/ }).waitFor();
  };
  const otherFile = pg => pg.evaluate(async () => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('notes', { create: true });
    const file = await dir.getFileHandle('other.opml', { create: true });
    if (!(await file.getFile()).size) {
      const doc = mkRoot(); doc.docId = 'other'; doc.children = [mkNode('Other')];
      const w = await file.createWritable(); await w.write(toOpml(doc)); await w.close();
    }
    return (await file.getFile()).text();
  });
  const type = async (pg, letters) => { await openEnd(pg, 0); await pg.keyboard.type(letters); };

  test('letters typed while a folder is being connected reach its file without another edit, and are not called saved before', { skip: skip() }, async t => {
    for (const how of ['the browser copy already had them', 'their autosave was still waiting']) {
      const pg = await folderPage(t), other = await otherFile(pg);
      await connectMissing(pg, async () => {
        if (how === 'their autosave was still waiting') { await holdAutosave(pg); await type(pg, ' late'); return; }
        await type(pg, ' late');
        await slotHas(pg, 'Mine late');
        await waitFn(pg, () => autosaveTimer === null);
        await holdAutosave(pg);
      });
      assert.deepEqual(await now(pg), [['unsaved', true, false], ['Mine']], how + ': the first write lacks them, and the page says so');
      await letAutosave(pg);
      assert.deepEqual([await says(pg), await now(pg)], ['Saved to folder', [['saved', false, false], ['Mine late']]], how + ': no key was pressed');
      assert.equal(await otherFile(pg), other, how + ': no other file changed');
      assert.deepEqual(pg.__errs, []);
    }
  });

  test('letters missed while connecting are not written over a change someone else made to the file', { skip: skip() }, async t => {
    const pg = await folderPage(t);
    await pg.evaluate(() => { delete window.FileSystemObserver; });   // it may be missing or late: the save has to check for itself
    await connectMissing(pg, async () => {
      await type(pg, ' late');
      await slotHas(pg, 'Mine late');
      await waitFn(pg, () => autosaveTimer === null);
      await holdAutosave(pg);
    });
    await pg.evaluate(async () => {
      const doc = fromOpml(toOpml(root)); doc.children[0].text = 'Changed by another program';
      const w = await (await docLocation.directory.getFileHandle(docLocation.name)).createWritable(); await w.write(toOpml(doc)); await w.close();
    });
    await letAutosave(pg);
    await pg.getByRole('button', { name: 'Keep my version' }).waitFor({ timeout: 5000 });
    assert.deepEqual(await now(pg), [['unsaved', true, true], ['Changed by another program']], 'the page asks first');
    await pg.getByRole('button', { name: 'Keep my version' }).click();
    await waitFn(pg, () => !unsavedToDisk());
    assert.deepEqual([await says(pg), await inFile(pg)], ['Saved to folder', ['Mine late']]);
    assert.deepEqual(pg.__errs, []);
  });

  // The app has written the file but not yet noted its date and size, which is how it tells its own write from others.
  test('a folder being connected is not mistaken for one changed by someone else', { skip: skip() }, async t => {
    const seen = {};
    for (const how of ['an autosave', 'coming back to the window']) {
      const pg = await folderPage(t);
      await pg.evaluate(() => {
        const pick = window.showDirectoryPicker, gate = new Promise(resolve => { window.__release = resolve; });
        window.showDirectoryPicker = async () => {
          const dir = await pick(), get = dir.getFileHandle.bind(dir);
          let first = true;
          dir.getFileHandle = async (name, opts) => {
            const file = await get(name, opts);
            if (first && !opts?.create) { first = false; window.__noting = true; await gate; }
            return file;
          };
          return dir;
        };
        window.__root = root;
      });
      await menuRow(pg, '#btn-workspace');
      await waitFn(pg, () => window.__noting === true);
      if (how === 'an autosave') { await type(pg, ' late'); await slotHas(pg, 'Mine late'); }
      else await pg.evaluate(() => { window.dispatchEvent(new Event('focus')); });
      await settle(pg);
      const during = await now(pg);
      await pg.evaluate(() => window.__release());
      await pg.locator('#flash-hint', { hasText: /Folder connected/ }).waitFor();
      await quiet(pg);
      seen[how] = { during, after: await now(pg), sameDocument: await pg.evaluate(() => root === window.__root) };
      assert.deepEqual(pg.__errs, []);
    }
    assert.deepEqual(seen, {
      'an autosave': { during: [['unsaved', true, false], ['Mine']], after: [['saved', false, false], ['Mine late']], sameDocument: true },
      'coming back to the window': { during: [['saved', false, false], ['Mine']], after: [['saved', false, false], ['Mine']], sameDocument: true },
    });
  });

  test('letters typed as Connect opens a file already in the folder are not mistaken for a conflict', { skip: skip() }, async t => {
    const pg = await folderPage(t, '');
    await pg.evaluate(async () => {
      const pick = window.showDirectoryPicker, name = workspaceFileName(root, docLocation.name), doc = mkRoot();
      doc.docId = 'there'; doc.children = [mkNode('There')];
      const w = await (await (await pick()).getFileHandle(name, { create: true })).createWritable(); await w.write(toOpml(doc)); await w.close();
      const gate = new Promise(resolve => { window.__release = resolve; });
      window.showDirectoryPicker = async () => {
        const dir = await pick(), get = dir.getFileHandle.bind(dir);
        let calls = 0;
        dir.getFileHandle = async (n, opts) => { const nth = n === name && !opts?.create ? ++calls : 0, file = await get(n, opts); if (nth === 2) await gate; return file; };   // the first call reads it
        return dir;
      };
    });
    await menuRow(pg, '#btn-workspace');
    await waitFn(pg, () => !!fileBinding.folderHandle && root.children[0].text === 'There');
    await type(pg, ' late');
    await slotHas(pg, 'There late');
    await settle(pg);
    await pg.evaluate(() => window.__release());
    await quiet(pg);
    assert.deepEqual(await now(pg), [['saved', false, false], ['There late']]);
    assert.deepEqual(pg.__errs, []);
  });

  test('letters typed while a document is added to the folder reach its file without another edit', { skip: skip() }, async t => {
    const pg = await folderPage(t), other = await otherFile(pg);
    await connect(pg);
    await quiet(pg);
    const [mine, before] = [await pg.evaluate(() => docLocation.name), await inFile(pg)];
    await pg.evaluate(() => {
      const doc = mkRoot(); doc.children = [mkNode('Loose')]; adoptDoc(doc);
      const move = FileSystemFileHandle.prototype.move, gates = window.__gates = [];
      FileSystemFileHandle.prototype.move = async function (...args) { await new Promise(resolve => gates.push(resolve)); return move.apply(this, args); };
    });
    await quiet(pg);
    await menuRow(pg, '#btn-workspace');
    await waitFn(pg, () => window.__gates.length === 1);
    await type(pg, ' late');
    await slotHas(pg, 'Loose late');            // its autosave has come and gone while the first write waits
    assert.deepEqual(await pg.evaluate(async () => [unsavedToDisk(), (await (await docLocation.directory.getFileHandle(docLocation.name)).getFile()).size]), [true, 0], 'nothing landed yet');
    await pg.evaluate(() => window.__gates[0]());
    await waitFn(pg, () => window.__gates.length === 2);
    assert.deepEqual(await now(pg), [['unsaved', true, false], ['Loose']], 'the first write lacks them, and the page says so');
    await pg.evaluate(() => window.__gates[1]());
    await pg.locator('#flash-hint', { hasText: /Added to the folder/ }).waitFor();
    assert.deepEqual([await says(pg), await now(pg)], ['Saved to folder', [['saved', false, false], ['Loose late']]], 'no key was pressed');
    assert.notEqual(await pg.evaluate(() => docLocation.name), mine);
    assert.deepEqual(await pg.evaluate(async n => fromOpml(await (await (await docLocation.directory.getFileHandle(n)).getFile()).text()).children.map(c => c.text), mine), before, 'the document open before kept its file');
    assert.equal(await otherFile(pg), other);
    assert.deepEqual(pg.__errs, []);
  });

  test('a lost folder is no longer named as the place the document is saved', { skip: skip() }, async t => {
    const seen = {};
    for (const how of ['Save, nothing changed', 'an edit']) {
      const pg = await folderPage(t);
      await connect(pg);
      await editInFolder(pg);
      assert.equal(await says(pg), 'Saved to folder', how + ': precondition');
      await loseFolder(pg);
      if (how === 'an edit') { await openEnd(pg, 0); await pg.keyboard.type(' offline'); } else await pg.keyboard.press('Control+s');
      await waitFn(pg, () => !!docLocation.pending && !fileBinding.folderHandle);
      if (how === 'an edit') await slotHas(pg, 'Mine kept offline');
      seen[how] = [await says(pg), await pg.evaluate(() => unsavedToDisk())];
      assert.match(await pg.locator('#storage-warn.on').textContent(), /Lost access to the folder/, how + ': the warning stays');
      assert.deepEqual(pg.__errs, []);
    }
    assert.deepEqual(seen, { 'Save, nothing changed': ['Saved in the browser', false], 'an edit': ['Saved in the browser', false] });
  });

  async function matchingFolderReconnect(t, legacy) {
    const seen = {};
    for (const how of ['after a reload', 'an offline edit taken back']) {
      const pg = await folderPage(t, 'Mine', legacy);
      await connect(pg);
      await quiet(pg);
      if (how === 'after a reload') {
        await pg.evaluate(() => scheduleAutosave());   // as a view change does: the browser copy is the newer one
        await quiet(pg);
        await pg.reload();
        if (legacy) await waitFn(pg, () => !!docLocation.pending);
        else {
          await pg.getByRole('button', { name: /^Reopen folder:/ }).click({ timeout: 5000 });
          await waitFn(pg, () => !!fileBinding.folderHandle);
        }
      } else {
        await loseFolder(pg);
        await openEnd(pg, 0);
        await pg.keyboard.type(' offline');
        await waitFn(pg, () => !!docLocation.pending && !fileBinding.folderHandle);
        await pg.keyboard.press('Control+z');
        await quiet(pg);
      }
      if (legacy || how !== 'after a reload') await reconnect(pg);
      seen[how] = [await says(pg), await pg.evaluate(() => [documentEdits.dirty, root.children[0].text]), await inFile(pg)];
      assert.deepEqual(pg.__errs, []);
    }
    const want = ['Saved to folder', [false, 'Mine'], ['Mine']];
    assert.deepEqual(seen, { 'after a reload': want, 'an offline edit taken back': want });
  }
  test('reconnecting a folder whose file already matches says it is saved there', { skip: skip() }, t => matchingFolderReconnect(t, false));
  test('rollback: reconnecting a folder whose file already matches says it is saved there', { skip: skip() }, t => matchingFolderReconnect(t, true));

  test('reconnecting a folder that lacks an offline edit writes it, then says it is saved there', { skip: skip() }, async t => {
    const pg = await folderPage(t);
    await connect(pg);
    await loseFolder(pg);
    await openEnd(pg, 0);
    await pg.keyboard.type(' offline');
    await waitFn(pg, () => !!docLocation.pending && !fileBinding.folderHandle);
    await reconnect(pg);
    await waitFn(pg, () => !documentEdits.dirty);
    assert.deepEqual([await says(pg), await inFile(pg)], ['Saved to folder', ['Mine offline']]);
    assert.deepEqual(pg.__errs, []);
  });

  // Hold the actual OPFS commit, not the writer under test. Dispatch the cancelable
  // event without navigating so a second edit can arrive while close() is waiting.
  const heldCopy = async (t, full) => {
    const origin = swOrigin({ legacy: true }), url = await origin.listen();
    t.after(() => origin.close());
    const pg = await bootIn(await newContext({ serviceWorkers: 'block' }), url);
    await start(pg, ['Original']);
    await waitFn(pg, () => !_opfsWriting);
    await pg.evaluate(full => {
      const set = Storage.prototype.setItem;
      if (full) Storage.prototype.setItem = function(key, value) {
        if (key === 'pointliner_autosave') throw new DOMException('Full', 'QuotaExceededError');
        return set.call(this, key, value);
      };
      const close = FileSystemWritableFileStream.prototype.close;
      FileSystemWritableFileStream.prototype.close = async function() {
        const ok = await new Promise(resolve => { window.__finishCopy = resolve; });
        if (!ok) { await this.abort(); throw new Error('OPFS full'); }
        return close.call(this);
      };
    }, full);
    return pg;
  };
  const unload = (pg, text) => pg.evaluate(text => {
    if (text) { root.children[0].text = text; markDirty(); }
    const blocked = !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
    return [document.getElementById('save-status').dataset.kind, blocked];
  }, text);
  const release = async (pg, ok) => {
    await waitFn(pg, () => !!window.__finishCopy);
    await pg.evaluate(ok => { window.__finishCopy(ok); delete window.__finishCopy; }, ok);
    await waitFn(pg, () => !!window.__finishCopy || !_opfsWriting);
  };

  test('OPFS alone protects unload until the latest edit commits, including queued writes and failures', { skip: skip() }, async t => {
    const pg = await heldCopy(t, true);
    const pending = ['saving', true];
    assert.deepEqual(await unload(pg, 'First'), pending, 'quota discovered during unload');
    assert.deepEqual(await unload(pg, 'Displaced'), pending);
    assert.deepEqual(await unload(pg, 'Third'), pending);
    await release(pg, true);
    assert.deepEqual(await unload(pg), pending, 'the first close cannot acknowledge the third edit');
    assert.deepEqual(await unload(pg, 'Latest'), pending);
    await release(pg, false);
    assert.deepEqual(await unload(pg), pending, 'failure of an older write cannot disable the newest');
    await release(pg, true);
    assert.deepEqual(await unload(pg), ['saved', false]);
    assert.equal(await pg.evaluate(async () => JSON.parse((await readOpfsAutosave()).text).root.children[0].text), 'Latest');
    assert.deepEqual(await unload(pg, 'Lost'), pending);
    await release(pg, false);
    assert.deepEqual(await unload(pg), ['memory', true]);
    assert.deepEqual(pg.__errs, []);
  });

  test('a synchronous browser copy allows unload even when the OPFS write stalls or fails', { skip: skip() }, async t => {
    const pg = await heldCopy(t, false);
    assert.deepEqual(await unload(pg, 'Safe'), ['saved', false]);
    assert.deepEqual(await kept(pg), ['Safe']);
    await release(pg, false);
    assert.deepEqual(await unload(pg), ['saved', false]);
    assert.deepEqual(pg.__errs, []);
  });
}
