import assert from 'node:assert/strict';

export function registerDocumentLocationTests({ test, between, _src, fnBody }) {
  const LOCATION_OWNER = between(_src, 'const docLocation = (() => {', '\n})();') + '\n})();';
  function freshLocation() {
    let id = 0;
    return new Function('uid', LOCATION_OWNER + 'return docLocation;')(() => 'id' + ++id);
  }
  test('docLocation: folder provenance survives a permission gap, not a new folder or a copy', () => {
    const loc = freshLocation(), dir = {};
    loc.connect(dir);
    loc.adopt('a.opml', true);
    assert.equal(loc.folderKey, 'id1/a.opml');
    loc.awaitPermission(dir);
    assert.deepEqual([loc.directory, loc.pending], [null, dir]);
    loc.resume(dir);
    assert.deepEqual([loc.directory, loc.pending], [dir, null]);
    assert.equal(loc.folderKey, loc.keyFor('a.opml'));
    loc.folderFile('b.opml');
    assert.deepEqual([loc.name, loc.folderKey], ['b.opml', 'id1/b.opml']);
    loc.disconnect();
    assert.deepEqual([loc.directory, loc.pending, loc.folderKey, loc.name], [null, null, null, 'b.opml']);
    loc.connect({});
    loc.adopt('b.opml', true);
    assert.equal(loc.folderKey, 'id2/b.opml');
    loc.adopt('b.opml', false);
    assert.equal(loc.folderKey, null);
  });
  test('docLocation: stored identities round trip without matching unrelated handles by name', () => {
    const loc = freshLocation(), dir = {};
    loc.restoreKeys({ folderKey: 'stored/a.opml' });
    loc.awaitPermission(dir, 'stored');
    loc.resume(dir);
    assert.equal(loc.keyFor('a.opml'), loc.folderKey);
    loc.rename('copy.opml');
    const key = loc.markStandalone();
    loc.leaveFolderFile();
    assert.equal(loc.folderKey, null);
    loc.disconnect();
    assert.equal(loc.standaloneKey, key);
    loc.adopt('copy.opml', false);
    assert.equal(loc.standaloneKey, null);
    assert.notEqual(loc.markStandalone(), key);
    loc.restoreKeys({ standaloneKey: key });
    assert.equal(loc.standaloneKey, key);
    loc.clearKeys();
    assert.deepEqual([loc.standaloneKey, loc.folderKey], [null, null]);
  });
  test('docLocation: no direct writes or independent location globals', () => {
    const loc = freshLocation();
    for (const field of ['name', 'directory', 'pending', 'folderKey', 'standaloneKey']) {
      assert.throws(() => { loc[field] = null; }, TypeError);
    }
    assert.doesNotMatch(_src, /^let (?:workspaceDir|pendingDir|fileName|folderId|folderKey|standaloneKey)\s*=/m);
    assert.doesNotMatch(_src, /\bdocLocation\.\w+\s*=(?![=>])/);
  });

  // ── fileBinding: private save targets ──
  const BINDING = between(_src, 'const fileBinding = (() => {', '\n})();') + '\n})();';
  test('fileBinding: each change leaves Save and autosave on the right file', () => {
    const make = new Function(BINDING + 'return { to: fileBinding, at: () => [fileBinding.handle, fileBinding.folderHandle] };');
    assert.deepEqual(Object.keys(make().to), ['revision', 'handle', 'folderHandle', 'standalone', 'folder', 'release', 'leaveFolder']);
    assert.ok(Object.isFrozen(make().to));
    const binding = make().to;
    for (const change of ['standalone', 'standalone', 'folder', 'leaveFolder', 'release']) {
      const before = binding.revision;
      binding[change]('same handle');
      assert.equal(binding.revision, before + 1, change + ' retires earlier work even on the same file');
    }
    // From every state the app can be in: no file, a standalone file, a folder file.
    for (const from of [() => {}, b => b.standalone('old'), b => b.folder('old')]) {
      const after = (change, ...args) => { const b = make(); from(b.to); const was = b.at()[0]; b.to[change](...args); return [b.at(), was]; };
      assert.deepEqual(after('standalone', 'new')[0], ['new', null], 'Save writes it, autosave does not');
      assert.deepEqual(after('folder', 'new')[0], ['new', 'new'], 'Save and autosave write one file');
      assert.deepEqual(after('release')[0], [null, null], 'nothing is left to write to');
      const [left, was] = after('leaveFolder');
      assert.deepEqual(left, [was, null], 'Save keeps its file and autosave stops');
    }
  });
  test('fileBinding: nothing else assigns the save target, and folder questions are asked before it changes', () => {
    assert.equal(_src.split(BINDING).length, 2, 'one owner');
    assert.doesNotMatch(_src.replace(BINDING, ''), /\b(?:fileHandle|workspaceFile)\b(?!\s*:)/,
      'only option keys may use the old names outside fileBinding');
    assert.doesNotMatch(_src, /\bfileBinding\.(?:handle|folderHandle)\s*=(?![=>])/, 'use the owner methods');
    for (const [name, change] of [['writeH', 'fileBinding.standalone(h);'], ['restoreEarlierVersion', 'fileBinding.release();']]) {
      const fn = fnBody(_src, name);
      const asked = fn.indexOf('const inFolder = fileBinding.folderHandle || docLocation.pending;'), changed = fn.indexOf(change);
      assert.ok(asked !== -1 && asked < changed && changed < fn.indexOf('if (inFolder)'), name + ' must know about the folder before it lets go of the file');
    }
  });
}
