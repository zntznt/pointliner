import assert from 'node:assert/strict';

export function registerStandaloneSaveTests({ test, skip, fresh }) {
  test('standalone saves close in request order and keep the latest edit', { skip: skip() }, async () => {
    const pg = await fresh();
    const result = await pg.evaluate(async () => {
      let release, started, disk, reads = 0, opened = 0;
      const first = new Promise(resolve => { started = resolve; });
      const gate = new Promise(resolve => { release = resolve; });
      fileBinding.standalone({ async getFile() { reads++; return new Blob([disk || '']); }, async createWritable() {
        const n = ++opened;
        let data;
        return {
          async write(bytes) { data = bytes; },
          async close() {
            if (n === 1) { started(); await gate; }
            disk = data;
          },
        };
      } });
      fileVersions.recordText(fileBinding.handle, '');
      root.children[0].text = 'old snapshot'; markDirty();
      const a = saveFile();
      await first;
      root.children[0].text = 'new snapshot'; markDirty();
      const b = saveFile();
      // The first operation inside the queue is getFile. Count its start, not
      // the completion of Blob.text(), which can lose a race with a timer.
      await Promise.resolve();
      const during = [reads, opened];
      release();
      await Promise.all([a, b]);
      return [during, opened, fromOpml(disk).children[0].text, documentEdits.dirty];
    });
    assert.deepEqual(result, [[1, 1], 2, 'new snapshot', false]);
  });

  test('failed Save As keeps the folder binding and a retry commits only after close', { skip: skip() }, async () => {
    const pg = await fresh();
    const result = await pg.evaluate(async () => {
      const dir = {}; docLocation.resume(dir);
      const old = { name: 'old.opml' };
      fileBinding.folder(old);
      docLocation.rename(old.name);
      markClean();
      let fail = true, remembered = null, during;
      saveLastFileHandle = async h => { remembered = h.name; };
      const target = { name: 'copy.opml', async createWritable() {
        return { async write() {}, async close() {
          during = state();
          if (fail) throw new Error('disk full');
        } };
      } };
      window.showSaveFilePicker = async () => target;
      const state = () => [docLocation.name, fileBinding.handle === old, fileBinding.folderHandle === old, docLocation.directory === dir, remembered, documentEdits.dirty];
      await saveAsFile();
      const failed = state();
      fail = false;
      await saveAsFile();
      return [failed, during, state(), fileBinding.handle === target];
    });
    const original = ['old.opml', true, true, true, null, false];
    assert.deepEqual(result, [original, original, ['copy.opml', false, false, false, 'copy.opml', false], true]);
  });

  test('#2083 stale rename success and failure cannot affect a different activation', { skip: skip() }, async () => {
    for (const rejectMove of [false, true]) {
      for (const revisit of [false, true]) {
        const pg = await fresh();
        const result = await pg.evaluate(async ({ rejectMove, revisit }) => {
          const writes = [], moves = [];
          let release, started;
          const entered = new Promise(resolve => { started = resolve; });
          const gate = new Promise((resolve, reject) => {
            release = () => rejectMove ? reject(new Error('A move failed')) : resolve();
          });
          const make = key => {
            const doc = mkRoot();
            doc.children = [mkNode(`Only ${key}`)];
            const name = 'Notes.opml';
            const handle = {
              name, kind: 'file',
              async move(next) { moves.push([key, next]); started(); await gate; },
              async getFile() { return new File([disk], name); },
              async queryPermission() { return 'granted'; },
              async requestPermission() { return 'granted'; },
              async createWritable() {
                let bytes = '';
                return {
                  async write(data) { bytes += data; },
                  async close() { disk = bytes; writes.push([key, bytes]); },
                };
              },
            };
            let disk = toOpml(doc);
            fileVersions.recordText(handle, disk);
            return { doc, handle };
          };
          const adopt = ({ doc, handle }) => adoptDoc(doc, { fileName: handle.name, fileHandle: handle });
          const a = make('A');
          adopt(a);
          const b = make('B');
          b.doc.docId = a.doc.docId;
          const pending = commitFileName('Moved A');
          const queued = commitFileName('Never move');
          await Promise.race([entered, pending.then(() => { throw new Error('move never started'); })]);
          adopt(b);
          if (revisit) adopt(a);
          const active = revisit ? a : b;
          pushUndo();
          root.children[0].text += ' edited';
          if (!revisit) markDirty();
          render();
          const state = () => ({
            toast: document.getElementById('flash-hint')?.textContent, live: document.getElementById('a11y-live').textContent,
            sameRoot: root === active.doc, sameHandle: fileBinding.handle === active.handle,
            name: docLocation.name, title: document.title,
            header: document.getElementById('file-name').textContent,
            dirty: documentEdits.dirty, generation: documentEdits.generation,
            history: JSON.stringify([undoStack, redoStack]), bytes: toOpml(root),
          });
          const paint = () => new Promise(resolve => requestAnimationFrame(() => resolve()));
          await paint();
          const before = state(), undoCount = undoStack.length;
          release();
          await Promise.all([pending, queued]); await paint();
          const after = state(), earlyWrites = writes.slice();
          if (!revisit) await saveFile();
          return { before, after, undoCount, moves, earlyWrites, writes, dirty: documentEdits.dirty };
        }, { rejectMove, revisit });
        assert.deepEqual(result.moves, [['A', 'Moved A.opml']]);
        assert.equal(result.before.sameRoot && result.before.sameHandle, true);
        assert.equal(result.before.title, 'Notes · Pointliner');
        assert.equal(result.before.header, 'Notes');
        assert.equal(result.undoCount, 1);
        assert.match(result.before.bytes, revisit ? /Only A edited/ : /Only B edited/);
        assert.deepEqual(result.after, result.before);
        assert.deepEqual(result.earlyWrites, []);
        assert.deepEqual(result.writes, revisit ? [] : [['B', result.before.bytes]]);
        assert.equal(result.dirty, false);
        await pg.close();
      }
    }
  });

  test('#2083 standalone moves run one at a time and preserve the reopen key', { skip: skip() }, async () => {
    const pg = await fresh();
    const result = await pg.evaluate(async () => {
      const calls = [], remembered = [];
      let start, finish;
      const started = new Promise(r => { start = r; }), gate = new Promise(r => { finish = r; });
      const handle = { name: 'A.opml', async move(name) {
        calls.push(name);
        if (calls.length === 1) { start(); await gate; }
        this.name = name;
      } };
      fileBinding.standalone(handle);
      docLocation.rename(handle.name);
      const key = docLocation.markStandalone();
      idbSet = async (k, v) => {
        if (k === LASTFILE_KEY) remembered.push([v.handle === handle, v.name, v.standaloneKey === key]);
      };
      const first = commitFileName('First');
      await started;
      const second = commitFileName('Second');
      await Promise.resolve();
      const during = calls.slice();
      root.children[0].text = 'new edit'; markDirty();
      finish(); await Promise.all([first, second]);
      await new Promise(r => requestAnimationFrame(() => r()));
      return [during, calls, remembered, handle.name, docLocation.name, document.title,
        root.children[0].text, documentEdits.dirty, document.getElementById('a11y-live').textContent];
    });
    assert.deepEqual(result, [['First.opml'], ['First.opml', 'Second.opml'],
      [[true, 'First.opml', true], [true, 'Second.opml', true]], 'Second.opml', 'Second.opml',
      'Second · Pointliner', 'new edit', true, 'Renamed to “Second”']);
  });

  test('#2083 failed move reports the error, stays clean and allows retry', { skip: skip() }, async () => {
    const pg = await fresh();
    const result = await pg.evaluate(async () => {
      let attempts = 0;
      fileBinding.standalone({ async move() { if (++attempts === 1) throw new Error('busy'); } });
      docLocation.rename('A.opml'); markClean();
      const gen = documentEdits.generation;
      await commitFileName('New');
      await new Promise(r => requestAnimationFrame(() => r()));
      const before = [docLocation.name, documentEdits.generation === gen, documentEdits.dirty,
        document.getElementById('a11y-live').textContent];
      await commitFileName('New');
      return [before, attempts, docLocation.name, documentEdits.dirty];
    });
    assert.deepEqual(result, [['A.opml', true, false, 'Could not rename the file: busy'], 2, 'New.opml', true]);
  });

  test('#2083 pending Save As invalidates a queued rename only on successful rebind', { skip: skip() }, async () => {
    const pg = await fresh();
    const result = await pg.evaluate(async () => {
      const cases = [];
      for (const fail of [false, true]) {
        let start, finish;
        const started = new Promise(r => { start = r; }), gate = new Promise(r => { finish = r; });
        const moves = [];
        const old = { name: 'A.opml', async move(name) { moves.push(name); } };
        const copy = { name: 'copy.opml', async isSameEntry() { return false; }, async createWritable() {
          return { async write() {}, async close() { start(); await gate; if (fail) throw new Error('full'); } };
        } };
        fileBinding.standalone(old); docLocation.rename(old.name);
        window.showSaveFilePicker = async () => copy;
        const saving = saveAsFile();
        await started;
        const rename = commitFileName('Later');
        await Promise.resolve();
        const count = moves.length;
        finish(); await Promise.all([saving, rename]);
        cases.push([count, moves.slice(), docLocation.name, fileBinding.handle === copy]);
      }
      runPicker = async () => ({ ok: false, outcome: 'cancelled' });
      await saveAsFile();
      await commitFileName('After cancel');
      return [cases, docLocation.name];
    });
    assert.deepEqual(result, [[[0, [], 'copy.opml', true], [0, ['Later.opml'], 'Later.opml', false]], 'After cancel.opml']);
  });

  test('#2083 moves and saves share request order without losing edits or conflict protection', { skip: skip() }, async () => {
    const pg = await fresh();
    for (const moveFirst of [true, false]) {
      const result = await pg.evaluate(async moveFirst => {
        let start, finish, disk = '';
        const started = new Promise(r => { start = r; }), gate = new Promise(r => { finish = r; });
        const log = [];
        const handle = {
          name: 'A.opml',
          async move(name) {
            log.push('moving');
            if (moveFirst) { start(); await gate; }
            this.name = name; log.push('moved');
          },
          async getFile() { log.push('read'); return new Blob([disk]); },
          async createWritable() {
            let snapshot;
            log.push('open');
            return { async write(data) { snapshot = data; }, async close() {
              if (!moveFirst) { start(); await gate; }
              disk = snapshot; log.push('closed');
            } };
          },
        };
        fileBinding.standalone(handle); docLocation.rename(handle.name);
        fileVersions.recordText(handle, disk);
        root.children[0].text = 'snapshot'; markDirty();
        const move = () => commitFileName('New');
        const first = moveFirst ? move() : saveFile();
        await started;
        const second = moveFirst ? saveFile() : move();
        await Promise.resolve();
        const during = log.slice();
        root.children[0].text = 'later'; markDirty();
        finish(); await Promise.all([first, second]);
        const after = [log.slice(), fromOpml(disk).children[0].text, documentEdits.dirty, docLocation.name];
        const saved = disk;
        disk = 'external';
        await saveFile();
        const conflict = [disk, log.at(-1), documentEdits.dirty];
        disk = saved;
        await saveFile();
        return [during, after, conflict, fromOpml(disk).children[0].text, documentEdits.dirty];
      }, moveFirst);
      const saving = ['read', 'open', 'closed'], moving = ['moving', 'moved'];
      assert.deepEqual(result, [moveFirst ? ['moving'] : ['read', 'open'],
        [moveFirst ? moving.concat(saving) : saving.concat(moving), 'snapshot', true, 'New.opml'],
        ['external', 'read', true], 'later', false]);
    }
  });

  test('#2083 a late move leaves the next filename edit and caret alone', { skip: skip() }, async () => {
    const pg = await fresh();
    await pg.evaluate(() => {
      docLocation.rename('A.opml');
      fileBinding.standalone({ move: () => new Promise(resolve => { window.finishMove = resolve; }) });
      openFileMenu();
      window.renaming = commitFileName('New');
    });
    await pg.click('#file-name', { timeout: 4000 });
    await pg.keyboard.type('Another');
    await pg.keyboard.press('ArrowLeft');
    const editing = () => pg.evaluate(() => [document.activeElement.id, document.getElementById('file-name').textContent, getSelection().anchorOffset]);
    const before = await editing();
    assert.deepEqual(before, ['file-name', 'Another', 6]);
    await pg.evaluate(() => { window.finishMove(); return window.renaming; });
    assert.deepEqual(await editing(), before);
    await pg.keyboard.press('Escape');
    assert.equal(await pg.textContent('#file-name'), 'New');
  });

  test('#2083 download-only rename keeps the chosen filename', { skip: skip() }, async () => {
    const pg = await fresh();
    const result = await pg.evaluate(async () => {
      fileBinding.release();
      await commitFileName('Draft');
      const state = [docLocation.name, documentEdits.dirty];
      let downloaded;
      HTMLAnchorElement.prototype.click = function () { downloaded = this.download; };
      dlOpml();
      return [...state, downloaded];
    });
    assert.deepEqual(result, ['Draft.opml', true, 'Draft.opml']);
  });

  test('#2083 leaving an untouched filename cannot reverse a completed move', { skip: skip() }, async () => {
    const pg = await fresh();
    await pg.evaluate(() => {
      docLocation.rename('A.opml');
      window.moves = [];
      fileBinding.standalone({ async move(name) {
        window.moves.push(name);
        if (window.moves.length === 1) await new Promise(r => { window.releaseMove = r; });
      } });
      openFileMenu();
      window.renaming = commitFileName('New');
    });
    await pg.click('#file-name', { timeout: 4000 });
    assert.equal(await pg.textContent('#file-name'), 'A');
    await pg.evaluate(() => { window.releaseMove(); return window.renaming; });
    await pg.keyboard.press('Tab');
    const read = () => pg.evaluate(async () => {
      await standaloneWrites;
      const el = document.getElementById('file-name');
      return [window.moves, docLocation.name, el.textContent, el.isContentEditable];
    });
    assert.deepEqual(await read(), [['New.opml'], 'New.opml', 'New', false]);
    await pg.click('#file-name', { timeout: 4000 });
    await pg.keyboard.type('Final');
    await pg.keyboard.press('Enter');
    assert.deepEqual(await read(), [['New.opml', 'Final.opml'], 'Final.opml', 'Final', false]);
  });
}
