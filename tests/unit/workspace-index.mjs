import assert from 'node:assert/strict';
import vm from 'node:vm';

export function registerWorkspaceIndexTests({ test, loadCores }) {
  function setup() {
    const ctx = loadCores()._context;
    const run = code => vm.runInContext(code, ctx);
    run(`
      fromOpml = id => ({ docId: id, children: [] });
      setTimeout = callback => { globalThis.trailing = callback; return 1; };
      clearTimeout = () => { globalThis.trailing = null; };
    `);
    const connect = dir => { ctx.dir = dir; run('docLocation.resume(dir)'); };
    const scan = () => run('refreshWorkspaceIndex()');
    const index = () => run('workspaceIndex');
    const ids = () => [...index().roots.keys()];
    return { run, connect, scan, index, ids };
  }

  function folder(id) {
    return {
      id, reads: 0,
      async *entries() { yield ['same.opml', { kind: 'file' }]; },
      async getFileHandle() {
        const id = this.id;
        return { getFile: async () => ({
          size: 20, lastModified: 1,
          text: async () => { this.reads++; return id; },
        }) };
      },
    };
  }

  function pause(dir, lastModified = 2) {
    let started, finish;
    const reading = new Promise(resolve => { started = resolve; });
    const text = new Promise(resolve => { finish = resolve; });
    const get = dir.getFileHandle;
    dir.getFileHandle = async () => {
      dir.getFileHandle = get;
      return { getFile: async () => ({
        size: 20, lastModified, text: () => { started(); return text; },
      }) };
    };
    return { reading, finish };
  }

  test('workspace index: a late folder scan cannot replace the new index or its cache', async () => {
    const { connect, scan, index, ids } = setup();
    const a = folder('a'), b = folder('b');
    connect(a);
    const gate = pause(a, 1);
    const old = scan();
    await gate.reading;
    connect(b);
    await scan();
    assert.deepEqual(ids(), ['b']);
    const current = index();
    gate.finish('a');
    await old;
    assert.equal(index(), current);
    await scan();
    assert.deepEqual(ids(), ['b']);
    assert.equal(b.reads, 1, 'B reused its own cache');
  });

  test('workspace index: disconnect and loss of permission invalidate reads even on same-handle reconnect', async () => {
    for (const action of ['disconnect()', 'awaitPermission(dir)', 'unavailable()']) {
      const { connect, scan, index, run } = setup();
      const dir = folder('first');
      connect(dir);
      await scan();
      const gen = index().gen;
      const gate = pause(dir);
      const old = scan();
      await gate.reading;
      run('docLocation.' + action);
      assert.equal(index(), null);
      connect(dir);
      gate.finish('late');
      await old;
      assert.equal(index(), null);
      await scan();
      assert.ok(index().gen > gen);
      assert.equal(dir.reads, 2);
    }
  });

  test('workspace index: latest scan wins in one folder and a failed listing preserves it', async () => {
    const { connect, scan, index, ids } = setup();
    const dir = folder('latest');
    connect(dir);
    const gate = pause(dir);
    const old = scan();
    await gate.reading;
    await scan();
    gate.finish('old');
    await old;
    assert.deepEqual(ids(), ['latest']);
    const before = index();
    dir.entries = () => { throw new Error('temporary'); };
    await scan();
    assert.equal(index(), before);
  });

  test('workspace index: a successful save wins over an in-flight disk snapshot', async () => {
    const { connect, scan, index, run } = setup();
    const dir = folder('own');
    connect(dir);
    await scan();
    const gen = index().gen;
    const gate = pause(dir);
    const old = scan();
    await gate.reading;
    run("fileBinding.folder({}); docLocation.folderFile('same.opml'); root.docId = 'own'; refreshOwnDocInIndex()");
    assert.ok(index().gen > gen);
    gate.finish('own');
    await old;
    assert.equal(index().roots.get('own'), run('root'));
  });

  test('workspace index: first scan retains both a concurrent save and another file', async () => {
    const { connect, scan, index, run, ids } = setup();
    const dir = folder('other');
    connect(dir);
    const gate = pause(dir);
    const first = scan();
    await gate.reading;
    run("fileBinding.folder({}); docLocation.folderFile('new.opml'); root.docId = 'new'; refreshOwnDocInIndex()");
    gate.finish('other');
    await first;
    assert.deepEqual(ids(), ['other', 'new']);
    assert.equal(index().roots.get('new'), run('root'));
  });

  test('workspace index: the trailing refresh uses the saved tree, not a later standalone document', async () => {
    const { connect, scan, index, run, ids } = setup();
    connect(folder('a'));
    await scan();
    run("fileBinding.folder({}); docLocation.folderFile('same.opml'); root.docId = 'a'; refreshOwnDocInIndex()");
    const gen = index().gen;
    const saved = run("root = mkRoot(); root.docId = 'a'; refreshOwnDocInIndex(); root");
    assert.equal(index().gen, gen);
    run("fileBinding.release(); root = mkRoot(); root.docId = 'standalone'; trailing()");
    assert.ok(index().gen > gen);
    assert.deepEqual(ids(), ['a']);
    assert.equal(index().roots.get('a'), saved);
  });

  test('workspace index: a rebuild error cannot turn a successful write into folder access loss', async () => {
    const { connect, scan, index, run } = setup();
    connect(folder('a'));
    await scan();
    const before = index();
    run("fileBinding.folder({}); docLocation.folderFile('same.opml'); root.docId = 'a'");
    run("buildWorkspaceIndex = () => { throw new Error('bad index'); }; refreshOwnDocInIndex()");
    assert.equal(index(), before);
  });

  test('workspace index: a trailing save cannot run in a different folder', async () => {
    const { connect, scan, index, run } = setup();
    connect(folder('a'));
    await scan();
    run("fileBinding.folder({}); docLocation.folderFile('same.opml'); root.docId = 'a'; refreshOwnDocInIndex(); refreshOwnDocInIndex()");
    const stale = run('trailing');
    assert.equal(typeof stale, 'function');
    connect(folder('b'));
    assert.equal(index(), null);
    await scan();
    const before = index();
    stale();
    assert.equal(index(), before);
  });
}
