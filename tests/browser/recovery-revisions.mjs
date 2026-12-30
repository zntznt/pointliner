import assert from 'node:assert/strict';

export function registerRecoveryRevisionTests({ test, skip, swOrigin, waitFn, newTestContext }) {
  async function pages(t, count = 1) {
    const origin = swOrigin(), url = await origin.listen();
    t.after(() => origin.close());
    const ctx = await newTestContext(), tabs = [];
    for (let i = 0; i < count; i++) {
      const pg = await ctx.newPage();
      await pg.goto(url);
      await waitFn(pg, () => _opfsReconciled && _welcomeOpen, null, 10000);
      tabs.push(pg);
    }
    return tabs;
  }

  test('browser drafts: collapse only verified history, preserving duplicate names and competing branches', { skip: skip() }, async t => {
    const [pg] = await pages(t);
    await pg.setViewportSize({ width: 320, height: 740 });
    const fixture = await pg.evaluate(async () => {
      const revision = (docId, slot, text, parentRevisionId = null) => {
        const doc = mkRoot(); doc.docId = docId; doc.children = [mkNode(text)];
        return { docId, sources: [{ store: 'v2-local', kind: 'live', slot }],
          raw: JSON.stringify({ root: doc, savedAt: 400, fileName: 'Notes.opml' }),
          envelope: JSON.stringify({ parentRevisionId }) };
      };
      const inventory = { candidates: [
        revision('a', 'a1', 'Old itinerary'), revision('a', 'a2', 'New itinerary', 'a1'),
        revision('b', 'b1', 'Ticket prices'), revision('c', 'c1', 'Left branch'),
        revision('c', 'c2', 'Right branch')], issues: [] };
      await openBrowserCopies(true, inventory);
      return inventory;
    });
    const rows = pg.locator('.browser-copy');
    const old = rows.filter({ hasText: 'Old itinerary' });
    assert.equal(await rows.count(), 5);
    assert.equal(await old.isVisible(), false);
    for (const text of ['New itinerary', 'Ticket prices', 'Left branch', 'Right branch']) {
      const row = rows.filter({ hasText: text });
      assert.equal(await row.isVisible(), true, text);
      assert.equal(await row.locator('button').filter({ hasText: /^Continue$/ }).count(), text.includes('branch') ? 0 : 1);
    }
    const toggle = pg.locator('.draft-history > summary');
    await toggle.focus();
    await pg.keyboard.press('Enter');
    assert.equal(await old.isVisible(), true);
    await old.locator('summary').click();
    assert.equal(await old.getByRole('button', { name: 'Download copy' }).isVisible(), true);
    await toggle.click();
    await waitFn(pg, () => !document.querySelector('.draft-history .browser-copy').open);
    assert.equal(await old.isVisible(), false);
    assert.equal(await pg.evaluate(() => ioCard.scrollWidth <= ioCard.clientWidth), true);
    await pg.evaluate(data => openBrowserCopies(false, data), fixture);
    assert.equal(await rows.locator('button').filter({ hasText: /^Continue$/ }).count(), 0);
    await pg.evaluate(data => openBrowserCopies(true, { ...data, issues: [{ store: 'opfs', reason: 'unavailable' }] }), fixture);
    assert.equal(await pg.locator('.browser-copy:visible').count(), 5);
    assert.equal(await rows.locator('button').filter({ hasText: /^Continue$/ }).count(), 0);
  });

  test('Welcome Continue rejects a listed draft after another tab advances its head', { skip: skip() }, async t => {
    const [reader, writer] = await pages(t, 2);
    const publish = (revisionId, parentRevisionId, text) => writer.evaluate(async args => {
      const doc = mkRoot(); doc.docId = 'notes'; doc.children = [mkNode(args.text)];
      const record = { version: 2, docId: doc.docId, lineageId: 'session', kind: 'live',
        revisionId: args.revisionId, parentRevisionId: args.parentRevisionId, payload: capturePayloadOf(doc) };
      const result = await publishRecoveryRevision(record);
      if (!result.ok) throw Error(result.reason);
      return JSON.stringify(record);
    }, { revisionId, parentRevisionId, text });

    const first = await publish('first', null, 'Listed notes');
    const blank = await reader.evaluate(async () => {
      await openBrowserCopies(true);
      return root.docId;
    });
    const row = reader.locator('.browser-copy.draft-head').filter({ hasText: 'Listed notes' });
    await row.locator('summary').click({ timeout: 5000 });
    // The listed bytes still exist, but only their successor is safe to continue.
    const next = await publish('next', 'first', 'Newer notes');
    await row.getByRole('button', { name: 'Continue', exact: true }).click({ timeout: 5000 });
    await waitFn(reader, () => document.getElementById('flash-hint')?.textContent.includes('browser copies changed'));
    assert.deepEqual(await reader.evaluate(() =>
      [_welcomeOpen, root.docId, docIsBlank(root), resumedRevision, diskTargetOpen()]), [true, blank, true, null, false]);
    assert.deepEqual(await writer.evaluate(async () => {
      const { candidates, issues } = await readBrowserCopies();
      return { issues, records: candidates.map(c => c.envelope).sort() };
    }), { issues: [], records: [first, next].sort() });
  });

  test('#1923 independent opens with the same document id keep separate histories across older tab writes', { skip: skip() }, async t => {
    const tabs = await pages(t, 2);
    const legacy = (pg, text) => pg.evaluate(text => {
      const doc = mkRoot(); doc.docId = 'shared'; doc.children = [mkNode(text)];
      localStorage.setItem(AUTOSAVE_KEY, capturePayloadOf(doc));
    }, text);
    await legacy(tabs[0], 'legacy first');
    const migrate = () => tabs[1].evaluate(() => importRecoveryCopies());
    assert.deepEqual(await migrate(), { ok: true, imported: 1 });
    const histories = await Promise.all(tabs.map((pg, i) => pg.evaluate(async i => {
      const doc = mkRoot(); doc.docId = 'shared';
      const save = documentRevisionQueue(doc.docId, publishRecoveryRevision, newRecoveryId);
      const revisions = [];
      for (const version of ['first', 'last']) {
        doc.children = [mkNode(i + ' ' + version)];
        const result = await save(capturePayloadOf(doc));
        if (!result.ok) throw Error(result.reason);
        revisions.push(result.revisionId);
      }
      return revisions;
    }, i)));
    await legacy(tabs[0], 'legacy second');
    assert.deepEqual(await migrate(), { ok: true, imported: 1 });
    assert.deepEqual(await migrate(), { ok: true, imported: 0 });
    const records = await tabs[1].evaluate(async () => {
      const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle(RECOVERY_FOLDER);
      const records = {};
      for await (const [name, file] of folder.entries()) {
        const r = JSON.parse(await (await file.getFile()).text());
        records[name] = [r.lineageId, r.parentRevisionId, JSON.parse(r.payload).root.children[0].text];
      }
      return records;
    });
    assert.equal(Object.keys(records).length, 6);
    assert.deepEqual(Object.values(records).map(r => r[2]).sort(),
      ['0 first', '0 last', '1 first', '1 last', 'legacy first', 'legacy second']);
    const lines = histories.map(([first, last], i) => {
      const [line] = records[first + '.json'];
      assert.deepEqual(records[first + '.json'], [line, null, i + ' first']);
      assert.deepEqual(records[last + '.json'], [line, first, i + ' last']);
      return line;
    });
    assert.notEqual(lines[0], lines[1]);
  });

  test('#1923 concurrent publication never replaces a different revision, retries verify identical bytes', { skip: skip() }, async t => {
    const [a, b] = await pages(t, 2);
    const record = text => ({ version: 2, docId: 'doc', lineageId: 'line', revisionId: 'same', parentRevisionId: null,
      kind: 'live', payload: JSON.stringify({ root: { docId: 'doc', text, children: [] } }) });
    const save = (pg, rec) => pg.evaluate(rec => publishRecoveryRevision(rec), rec);
    const records = [record('one'), record('two')];
    const acks = await Promise.all([save(a, records[0]), save(b, records[1])]);
    const winner = acks.findIndex(r => r.ok);
    assert.ok(winner >= 0);
    assert.deepEqual(acks[winner], { ok: true, store: 'v2-opfs' });
    assert.deepEqual(acks[1 - winner], { ok: false, reason: 'revision conflict' });
    assert.deepEqual(await save(b, records[winner]), acks[winner]);
    for (const patch of [{ revisionId: '../escape' }, { docId: 'other' }, { payload: '{' }]) {
      assert.deepEqual(await save(a, { ...records[0], ...patch }), { ok: false, reason: 'invalid revision' });
    }
    const inventory = await b.evaluate(() => readBrowserCopies());
    assert.deepEqual(inventory.issues, []);
    assert.deepEqual(inventory.candidates.map(c => c.raw), [records[winner].payload]);
  });

  test('#1923 blocked stores and failed writes cannot report an unverified save', { skip: skip() }, async t => {
    const [pg] = await pages(t);
    const seen = await pg.evaluate(async () => {
      const blocked = () => { throw new Error('blocked'); };
      const save = id => publishRecoveryRevision({ version: 2, docId: 'doc', lineageId: 'line',
        revisionId: id, parentRevisionId: null, kind: 'live',
        payload: JSON.stringify({ root: { docId: 'doc', text: id, children: [] } }) });
      const original = window.localStorage;
      Object.defineProperty(window, 'localStorage', { configurable: true, get: blocked });
      const opfs = await save('opfs');
      const originalWrite = FileSystemFileHandle.prototype.createWritable;
      FileSystemFileHandle.prototype.createWritable = blocked;
      const neither = await save('neither');
      Object.defineProperty(window, 'localStorage', { configurable: true, value: original });
      const fallback = await save('fallback');
      FileSystemFileHandle.prototype.createWritable = originalWrite;
      Object.defineProperty(navigator.storage, 'getDirectory', { configurable: true, value: blocked });
      const local = await save('local');
      const originalSet = Storage.prototype.setItem;
      Storage.prototype.setItem = () => {};
      const dropped = await save('dropped');
      Storage.prototype.setItem = originalSet;
      delete navigator.storage.getDirectory;
      const { candidates, issues } = await readBrowserCopies();
      return { opfs, neither, fallback, local, dropped, issues, visible: candidates.map(c => JSON.parse(c.raw).root.text).sort() };
    });
    assert.deepEqual(seen.opfs, { ok: true, store: 'v2-opfs' });
    assert.equal(seen.neither.ok, false);
    assert.deepEqual(seen.fallback, { ok: true, store: 'v2-local' });
    assert.deepEqual(seen.local, seen.fallback);
    assert.deepEqual(seen.dropped, { ok: false, reason: 'verification failed' });
    assert.deepEqual(seen.issues, []);
    assert.deepEqual(seen.visible, ['fallback', 'local', 'opfs']);
  });

  test('#1923 failed staging never cleans up another file or crowds out the live save', { skip: skip() }, async t => {
    const [pg] = await pages(t);
    const result = await pg.evaluate(async () => {
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(RECOVERY_FOLDER, { create: true });
      await dir.getFileHandle('retained.pending', { create: true });
      const doc = mkRoot(); doc.docId = 'quota'; doc.children = [mkNode('latest')];
      const payload = capturePayloadOf(doc);
      const record = { version: 2, lineageId: 'L', revisionId: 'one', parentRevisionId: null, kind: 'live', docId: 'quota', payload };
      localStorage.setItem(AUTOSAVE_KEY, 'x'.repeat(Math.ceil(LS_TOTAL_BUDGET / 2)));
      const move = FileSystemFileHandle.prototype.move;
      FileSystemFileHandle.prototype.move = async () => { throw new Error('quota'); };
      const ack = await publishRecoveryRevision(record);
      FileSystemFileHandle.prototype.move = move;
      const files = [];
      for await (const key of dir.keys()) files.push(key);
      const reserve = localStorage.getItem(AUTOSAVE_KEY).length;
      const untouched = localStorage.getItem(RECOVERY_PREFIX + 'one') === null;
      return { ack, files, live: untouched && reserve === Math.ceil(LS_TOTAL_BUDGET / 2) };
    });
    assert.deepEqual(result, { ack: { ok: false, reason: 'live save reserve' }, files: ['retained.pending'], live: true });
  });

  test('#1923 incomplete discovery and changed sources cannot certify an import', { skip: skip() }, async t => {
    const [pg] = await pages(t);
    const result = await pg.evaluate(async () => {
      const snap = text => serializeRecovery({ docId: 'doc', text, children: [] }, {}, 42);
      const first = snap('first'), next = snap('next');
      localStorage.setItem(AUTOSAVE_KEY, first);
      localStorage.setItem(AUTOSAVE_PREV_KEY, '{');
      const incomplete = await importRecoveryCopies();
      localStorage.setItem(AUTOSAVE_PREV_KEY, '{}');
      const publish = publishRecoveryRevision;
      publishRecoveryRevision = async record => {
        const ack = await publish(record);
        localStorage.setItem(AUTOSAVE_KEY, next);
        return ack;
      };
      const changed = await importRecoveryCopies();
      publishRecoveryRevision = publish;
      const retry = await importRecoveryCopies();
      const all = await readBrowserCopies();
      Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined });
      const noLock = await importRecoveryCopies();
      return { incomplete, changed, retry, noLock, live: localStorage.getItem(AUTOSAVE_KEY) === next,
        preserved: all.candidates.map(c => JSON.parse(c.raw).root.text).sort() };
    });
    assert.deepEqual(result.incomplete, { ok: false, imported: 0, reason: 'incomplete scan' });
    assert.deepEqual(result.changed, { ok: false, imported: 1, reason: 'inventory changed' });
    assert.deepEqual(result.retry, { ok: true, imported: 1 });
    assert.deepEqual(result.noLock, { ok: false, imported: 0, reason: 'lock unavailable' });
    assert.equal(result.live, true);
    assert.deepEqual(result.preserved, ['first', 'next']);
  });

  test('#1923 interrupted import resumes after reload without duplicate or destructive writes', { skip: skip() }, async t => {
    const [a, b] = await pages(t, 2);
    const seed = await a.evaluate(async () => {
      const snap = text => serializeRecovery({ docId: 'doc', text, children: [] }, {}, 10);
      const local = snap('first'), opfs = snap('second'), previous = JSON.stringify({ doc: { prev: snap('earlier') } });
      localStorage.setItem(AUTOSAVE_KEY, local);
      localStorage.setItem(AUTOSAVE_PREV_KEY, previous);
      const file = await opfsHandle(true), writer = await file.createWritable();
      await writer.write(opfs); await writer.close();
      const publish = publishRecoveryRevision;
      let calls = 0;
      publishRecoveryRevision = r => ++calls === 2 ? { ok: false, reason: 'interrupted' } : publish(r);
      return { local, opfs, previous, first: await importRecoveryCopies() };
    });
    assert.deepEqual(seed.first, { ok: false, reason: 'interrupted', imported: 1 });
    await a.reload();
    await waitFn(a, () => _opfsReconciled, null, 10000);
    const resumed = await a.evaluate(async () => (await readBrowserCopies()).candidates
      .filter(c => c.sources.some(s => s.kind === 'imported')).map(c => JSON.parse(c.raw).root.text).sort());
    assert.deepEqual(resumed, ['earlier', 'first', 'second'], 'startup completed both missing imports');
    const results = await Promise.all([a, b].map(pg => pg.evaluate(() => importRecoveryCopies())));
    assert.deepEqual(results.map(r => r.imported), [0, 0], 'neither tab duplicates the automatic import');
    assert.ok(results.every(r => r.ok));
    const final = await b.evaluate(async () => {
      const { candidates, issues } = await readBrowserCopies();
      const ids = candidates.flatMap(c => c.sources.filter(s => s.kind === 'imported').map(s => s.slot));
      return { local: localStorage.getItem(AUTOSAVE_KEY), opfs: (await readOpfsAutosave()).text,
        previous: localStorage.getItem(AUTOSAVE_PREV_KEY), issues, ids };
    });
    assert.equal(final.local, seed.local);
    assert.equal(final.opfs, seed.opfs);
    assert.equal(final.previous, seed.previous);
    assert.deepEqual(final.issues, []);
    assert.equal(final.ids.length, 3);
    assert.equal(new Set(final.ids).size, 3);
    // A legacy tab writes again after boot. Only one new tab may import these two changes.
    await b.evaluate(() => {
      const snap = text => serializeRecovery({ docId: 'doc', text, children: [] }, {}, 20);
      localStorage.setItem(AUTOSAVE_KEY, snap('later'));
      localStorage.setItem(AUTOSAVE_PREV_KEY, JSON.stringify({ doc: { prev: snap('later previous') } }));
    });
    const raced = await Promise.all([a, b].map(pg => pg.evaluate(() => importRecoveryCopies())));
    assert.ok(raced.every(r => r.ok));
    assert.deepEqual(raced.map(r => r.imported).sort(), [0, 2]);
  });
}
