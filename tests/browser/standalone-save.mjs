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
}
