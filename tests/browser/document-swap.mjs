import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

export function registerDocumentSwapTests({ test, skip, bootIn, APP, seedBrowserDoc, waitFn, slotHas, newTestContext }) {
  const OTHER_OPML = '<?xml version="1.0"?><opml version="2.0"><head><title>Other</title></head><body>' +
    '<outline text="Other point"/></body></opml>';

  test('doc-swap: File > Open leaves a browser-only document restorable, on both open paths', { skip: skip() }, async () => {
    const X = 'Never saved to a file, the only copy';
    // The two branches of openFile: the File System Access picker, and the <input type=file> fallback
    // a browser without the API takes (forced here by removing the API before the app reads it).
    const paths = [
      { name: 'picker', init: null },
      { name: 'input', init: () => { delete window.showOpenFilePicker; delete Window.prototype.showOpenFilePicker; } },
    ];
    for (const path of paths) {
      const ctx = await newTestContext();
      try {
        const pg = await bootIn(ctx, APP, path.init);
        assert.equal(await pg.evaluate(() => hasFSA), path.name === 'picker', `precondition (${path.name}): the intended open branch`);
        await seedBrowserDoc(pg, X);
        const originalId = await pg.evaluate(() => root.docId);
        assert.equal(await pg.evaluate(() => unsavedToDisk()), false, 'precondition: default mode, so Open asks nothing');
        if (path.name === 'picker') {
          await pg.evaluate((opml) => {
            window.showOpenFilePicker = async () => [{ name: 'other.opml', kind: 'file',
              async getFile() { return new File([opml], 'other.opml', { type: 'text/x-opml' }); } }];
          }, OTHER_OPML);
          await pg.evaluate(() => { openFile(); });
        } else {
          const [chooser] = await Promise.all([pg.waitForEvent('filechooser'), pg.evaluate(() => { openFile(); })]);
          await chooser.setFiles({ name: 'other.opml', mimeType: 'text/x-opml', buffer: Buffer.from(OTHER_OPML) });
        }
        await waitFn(pg, () => docLocation.name === 'other.opml' && root.children[0]?.text === 'Other point');
        // One keystroke's worth of edit in the opened document, autosaved over the slot X lived in.
        await pg.evaluate(() => { root.children[0].text += '!'; markDirty(); });
        await slotHas(pg, 'Other point!');
        const back = await pg.evaluate(async id => {
          if (!USE_DOCUMENT_REVISIONS) return earlierVersionForCurrentDoc()?.root.children.map(n => n.text);
          if (root.docId === id) throw Error('Open reused the outgoing identity');
          const copy = [...recoveryHeads(await readBrowserCopies())].find(c => c.docId === id);
          return fromOpml(browserCopyOpml(copy.raw)).children.map(n => n.text);
        }, originalId);
        assert.deepEqual(back, [X], `${path.name}: the replaced document remains recoverable`);
        assert.deepEqual(pg.__errs, []);
      } finally { await ctx.close(); }
    }
  });

  test('doc-swap: Undo after Restore earlier version does not write a stale edit into the restored document', { skip: skip() }, async () => {
    const LONG = 'A long paragraph the earlier version held, which no undo entry knows about';
    const ctx = await newTestContext();
    try {
      const pg = await bootIn(ctx);
      await seedBrowserDoc(pg, LONG);
      // The earlier version: this document with N holding the long paragraph.
      await pg.evaluate(async () => {
        if (!USE_DOCUMENT_REVISIONS) await stashPayloadAsPrev(capturePayloadOf(root), root.docId);
        else {
          root.children[0].text = 'foo';
          if (!await writeDocumentRevision(capturePayloadOf(root))) throw Error('checkpoint failed');
        }
      });
      // Then N became "foo", and the user typed " bar" into it: a real text-edit undo entry.
      await pg.evaluate(() => { root.children[0].text = 'foo'; render(); });
      await pg.evaluate(() => {
        const el = document.querySelector('.node-content[data-id]'); const n = nodeById(el.dataset.id);
        enterEdit(el, n); el.focus(); setCaretByOffset(el, editableText(el).length);
      });
      await pg.keyboard.type(' bar');
      await pg.keyboard.press('Escape');
      await waitFn(pg, () => root.children[0].text === 'foo bar' && undoStack.some(e => e.kind === 'text' && e.prev === 'foo'));
      // A point the earlier version never had, selected as the row cursor.
      const extraId = await pg.evaluate(() => {
        const m = mkNode('Added after the snapshot'); root.children.push(m); buildIndex(root, null); markDirty(); render();
        pointSelection.cursorTo(m.id); pointSelection.toggle(m.id); return m.id;
      });
      const restored = await pg.evaluate(async () => restoreEarlierVersion());
      assert.equal(restored, true, 'precondition: the restore ran');
      assert.deepEqual(await pg.evaluate(() => root.children.map(n => n.text)), [LONG], 'precondition: the earlier version is on screen');
      await pg.evaluate(() => document.activeElement?.blur?.());
      const texts = () => pg.evaluate(() => root.children.map(n => n.text));
      await pg.keyboard.press('Control+z');
      assert.deepEqual(await texts(), [LONG], 'Ctrl+Z after a restore must not replay an edit recorded against the replaced tree');
      await pg.keyboard.press('Control+Shift+z');
      assert.deepEqual(await texts(), [LONG], 'nor may redo');
      // The row cursor may legitimately land on a restored point afterwards; what it must never do is
      // keep naming one this document does not contain (#1522: the arrows then move nothing).
      const sel = await pg.evaluate((id) => {
        const ids = [...pointSelection.ids(), pointSelection.anchor, pointSelection.cursor].filter(x => x != null);
        return { gone: !nodeById(id), stale: ids.filter(x => !nodeById(x)) };
      }, extraId);
      assert.deepEqual(sel, { gone: true, stale: [] }, 'no selection id outlives the restore as a reference to a missing point');
      assert.deepEqual(pg.__errs, []);
    } finally { await ctx.close(); }
  });

  test('doc-swap: a shared snapshot never writes the browser slot the user\'s own document lives in', { skip: skip() }, async () => {
    const MINE = 'My own document, only in this browser';
    const SNAP = 'Received snapshot point';
    const shell = readFileSync(fileURLToPath(new URL('../../index.html', import.meta.url)), 'utf8');
    const island = '<script type="application/xml" id="pl-embedded-doc"></script>';
    assert.ok(shell.includes(island), 'precondition: the shell ships an empty island');
    const snapHtml = shell.replace(island, '<script type="application/xml" id="pl-embedded-doc">' +
      '<?xml version="1.0"?><opml version="2.0"><head><title>Snap</title></head><body><outline text="' + SNAP + '"/></body></opml></script>');
    const dir = mkdtempSync(join(tmpdir(), 'pl-docswap-'));
    const snapFile = join(dir, 'snapshot.html');
    writeFileSync(snapFile, snapHtml);
    const ctx = await newTestContext();   // ONE context: the app and the snapshot share an origin's storage
    try {
      const app = await bootIn(ctx);
      await seedBrowserDoc(app, MINE);
      await app.close();

      const snap = await bootIn(ctx, 'file://' + snapFile);
      assert.equal(await snap.evaluate(() => loadedFromEmbed), true, 'precondition: booted from the island');
      const stored = () => snap.evaluate(async () => USE_DOCUMENT_REVISIONS
        ? (await readBrowserCopies()).candidates.map(c => c.raw).join('') : localStorage.getItem('pointliner_autosave') || '');
      assert.ok((await stored()).includes(MINE),
        'precondition: the snapshot page sees the same storage the app wrote');
      // One edit (a pill click is one markDirty), and the debounced autosave tick runs to completion.
      await snap.evaluate(() => { root.children[0].text += ' clicked'; markDirty(); });
      await waitFn(snap, () => autosaveTimer === null && !_savePending);
      await snap.evaluate(() => flushPendingAutosave());   // the pagehide path too
      assert.equal(await snap.evaluate(() => unsavedToDisk()), true, 'the dirty snapshot still reads as unsaved (UXP-102)');
      const slot = await stored();
      assert.ok(slot.includes(MINE) && !slot.includes(SNAP), 'the snapshot\'s edit must not land in the user\'s autosave slot');
      await snap.close();

      const back = await bootIn(ctx);
      if (await back.evaluate(() => USE_DOCUMENT_REVISIONS)) {
        await back.reload();
        await back.locator('.browser-copy summary').click({ timeout: 5000 });
        await back.getByRole('button', { name: 'Continue', exact: true }).click({ timeout: 5000 });
        await waitFn(back, () => !_welcomeOpen);
      }
      assert.deepEqual(await back.evaluate(() => root.children.map(n => n.text)), [MINE],
        'the next normal launch boots into the user\'s own document, not the snapshot');
      assert.deepEqual(back.__errs, []);
    } finally { await ctx.close(); rmSync(dir, { recursive: true, force: true }); }
  });

  test('doc-swap: a second tab saving a different document keeps the overwritten one restorable', { skip: skip() }, async () => {
    const X = 'Tab A document', Y = 'Tab B, a different document';
    const ctx = await newTestContext();   // ONE context: both tabs share the origin's one autosave slot
    try {
      const a = await bootIn(ctx);
      await seedBrowserDoc(a, X);
      const b = await bootIn(ctx);
      // Tab B starts a different document (File > New) and its autosave takes the shared slot.
      await b.evaluate(async t => {
        await adoptDocWithRestorePoint(mkRoot(), { fileName: 'other' });
        root.children = [mkNode(t)]; buildIndex(root, null); markDirty(); render();
      }, Y);
      await slotHas(b, Y);
      // Tab A types on, and its autosave writes over tab B's document.
      await a.evaluate(() => { root.children[0].text += ' edited'; markDirty(); });
      await slotHas(a, X + ' edited');
      if (await a.evaluate(() => USE_DOCUMENT_REVISIONS)) {
        const ids = [await a.evaluate(() => root.docId), await b.evaluate(() => root.docId)];
        assert.notEqual(ids[0], ids[1]);
        const inspect = pg => pg.evaluate(async ids => {
          const heads = [...recoveryHeads(await readBrowserCopies())];
          return ids.map(id => JSON.parse(heads.find(c => c.docId === id).raw).root.children[0].text);
        }, ids);
        for (const pg of [a, b]) {
          assert.deepEqual(await inspect(pg), [X + ' edited', Y]);
          assert.equal(await pg.evaluate(() => earlierVersionForCurrentDoc()?.root.docId !== undefined &&
            earlierVersionForCurrentDoc().root.docId !== root.docId), false);
        }
      } else {
        await waitFn(a, t => hasEarlierVersion() && earlierVersionForCurrentDoc().root.children.some(n => n.text === t), Y);
        await waitFn(a, () => (document.getElementById('flash-hint')?.textContent || '').startsWith('Another tab is saving a different document'));
      }
      assert.deepEqual([a.__errs, b.__errs], [[], []]);
    } finally { await ctx.close(); }
  });
}
