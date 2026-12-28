// What one change to the document must set off, recorded before markDirty is split: the change is one undo
// step, every value that depends on it is worked out again, and nothing goes on saying "saved". The changes are
// real keys and the results are what the page shows or the saved copy holds, so no internal counter is named.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

export function registerDocumentUpdateTests({ test, skip, fresh, newContext, app, waitFn, settle, slotHas }) {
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
  };
  const chip = pg => pg.evaluate(() => document.getElementById('save-status').dataset.kind);
  const texts = pg => pg.evaluate(() => root.children.map(n => n.text));
  const kept = pg => pg.evaluate(() => JSON.parse(localStorage.getItem('pointliner_autosave')).root.children.map(n => n.text));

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
      fileBinding.standalone({ name: 'notes.opml', async createWritable() {
        let data;
        return { async write(d) { data = d; }, async close() { await new Promise(r => { window.__release = r; }); window.__files.push(data); } };
      } });
      fileName = 'notes.opml'; markClean();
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
    const look = () => pg.evaluate(() => {
      flushPendingAutosave();                   // whatever is waiting to be kept, keep it now
      return { banner: document.getElementById('storage-warn').classList.contains('on'),
        chip: document.getElementById('save-status').style.display !== 'none', kept: localStorage.getItem('pointliner_autosave') !== null };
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
}
