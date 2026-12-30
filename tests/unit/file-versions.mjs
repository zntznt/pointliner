import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

export function registerFileVersionsTests({ test, fnBody, _src, between, c }) {
  // ─── workspace sync-safety batch (#840/#842/#845 items 1+2) ───────────────────
  const _fSync = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  test('#840 — the size fingerprint is anchored wherever the mtime anchor is set', () => {
    const anchor = fnBody(_src, 'anchorWorkspaceFile');
    assert.match(anchor, /if \(!fileBinding\.folderHandle\) \{ fileVersions\.clearFolder\(\); return; \}/);
    assert.match(anchor, /const f = await handle\.getFile\(\);\s*if \(fileBinding\.folderHandle !== wf\) return;\s*fileVersions\.observe\(f\);/);
    for (const fn of ['connectAdoptExisting', 'switchWorkspaceDoc', 'handleExternalChange', 'reopenWorkspaceDoc']) {
      assert.ok(fnBody(_src, fn).includes('fileVersions.observe(file);'), fn + ' captures the version read, not a later read');
    }
    assert.ok(fnBody(_src, 'stopWorkspaceWatch').includes('fileVersions.clearFolder();'));
  });
  const VERSION_OWNER = between(_src, 'const fileVersions = (() => {', '\n})();') + '\n})();';
  const freshVersions = () => new Function(VERSION_OWNER + 'return fileVersions;')();
  test('fileVersions: the folder snapshot, reconnect and detached handle have independent lifetimes', () => {
    const v = freshVersions(), handle = {};
    const file = { lastModified: 17, size: 84 };
    v.observe(file);
    file.size = 91;
    v.rememberLoss('one.opml', 'a');
    v.detach(handle);
    v.clearFolder();
    assert.deepEqual(v.folder, { modified: 0, size: 0 });
    v.observe(file);
    assert.deepEqual(v.folder, { modified: 17, size: 91 });
    assert.deepEqual(v.standalone(handle), { modified: 17, size: 84 });
    assert.deepEqual(v.takeLoss(), { name: 'one.opml', docId: 'a', mod: 17 });
    assert.equal(v.takeLoss(), null, 'only the next reconnect consumes it');
    v.recordText(handle, '');
    assert.deepEqual(v.standalone(handle), { text: '' });
    assert.equal(v.standalone({}), undefined, 'an unrelated handle has no version');
    assert.deepEqual(v.folder, { modified: 17, size: 91 });
  });
  test('fileVersions: clients cannot mutate the captured versions or bypass the owner', () => {
    const v = freshVersions(), handle = {};
    v.observe({ lastModified: 4, size: 8 });
    v.recordText(handle, 'copy');
    assert.throws(() => { v.folder.size = 0; }, TypeError);
    assert.throws(() => { v.standalone(handle).text = 'bogus'; }, TypeError);
    assert.throws(() => { v.observe = null; }, TypeError);
    assert.doesNotMatch(_src, /\b(?:_wsKnownModified|_wsKnownSize|_wsLostAnchor|standaloneVersions)\b/);
    assert.doesNotMatch(_src, /\bfileVersions\.folder(?:\.\w+)?\s*=(?![=>])/);
  });

  test('#840 — the flush pre-write gate and the change detector pass both fingerprints', () => {
    for (const name of ['writeCurrentWorkspaceFile', 'checkExternalChange']) {
      assert.match(fnBody(_src, name), /reconcileAction\(\{ diskModified: disk\.lastModified, knownModified: fileVersions\.folder\.modified,\s*diskSize: disk\.size, knownSize: fileVersions\.folder\.size, dirty/);
    }
  });
  test('#842 — taking the disk version preserves the local copy in a file or a restore point', () => {
    const fn = fnBody(_src, 'handleExternalChange');
    const copy = fn.indexOf('await safeWriteOpml(dir, copyName,');
    const capture = fn.indexOf('localPayload = copyName ? null : capturePayloadOf(root)');
    const adopt = fn.indexOf('adoptDoc(incoming,');
    const verified = fn.indexOf('await stashPayloadAsPrev(localPayload, localId)');
    const stash = fn.lastIndexOf('await stashPayloadAsPrev(localPayload, localId)');
    assert.ok(capture < verified && verified < adopt && fn.slice(verified, adopt).includes('if (!kept)'));
    assert.ok(copy !== -1 && copy < adopt && capture !== -1 && capture < adopt && adopt < stash);
    assert.match(fn, /Your previous copy: File menu, Restore earlier version/);
  });
  test('#845 item 1 — every boot losing-copy path flashes, honestly, whether or not the stash stuck', () => {
    const fn = between(_fSync, 'async function reopenWorkspaceDoc(', 'function unmarkedFilesNote(');
    // sameDocDiverged: the old code gated the whole hint on stash success — silence exactly when storage is full
    assert.ok(!fn.includes('sameDocDiverged && stashPayloadAsPrev'), 'the success-gated hint must be gone');
    // (the stash is awaited since #846 made stashPayloadAsPrev async under the prev-store lock)
    assert.match(fn, /if \(sameDocDiverged\) \{\s*\n\s*const stashed = await stashPayloadAsPrev\(livePayload \|\| localPayload, localId\);/, 'sameDocDiverged must stash then branch the flash');
    // three honest failure variants (sameDocDiverged, identity-unknown, provably-different)
    const failures = fn.split('could not be kept as a restore point; storage may be full.').length - 1;
    assert.equal(failures, 3, 'all three losing-copy paths must name a failed stash');
    // the provably-different-document branch (flashed nothing at all before) now speaks
    assert.match(fn, /const keepOtherDocument = async \(\) => \{\s*\n\s*const stashed = await stashPayloadAsPrev\(localPayload, localId\);[\s\S]{0,300}The document open before was kept; open it and use File menu, Restore earlier version\./,
      'the different-document copy is stashed, and the flash says where it went');
    assert.match(fn, /\} else if \(localId\) await keepOtherDocument\(\);/, 'the local-newer branch keeps a different document');
    // the file-newer branch replaced a different document with no restore point and no word
    assert.match(fn, /\} else if \(otherDocumentLoses\(localId, fileRoot\.docId, restoreFocusId && restoreFocusId\.docId\)\) \{\s*\n\s*await keepOtherDocument\(\);/,
      'and so does the file-newer branch');
  });
  test('otherDocumentLoses: only a different, known document whose autosave we hold', () => {
    assert.equal(c.otherDocumentLoses('a', 'b', 'a'), true);
    assert.equal(c.otherDocumentLoses('a', 'a', 'a'), false, 'the same document is the diverged case, handled apart');
    assert.equal(c.otherDocumentLoses('a', null, 'a'), false, 'a file with no identity mark');
    assert.equal(c.otherDocumentLoses(null, 'b', null), false, 'nothing identified on screen');
    assert.equal(c.otherDocumentLoses('a', 'b', 'z'), false, 'a first-run blank document the autosave slot never held: no false "could not be kept"');
    assert.equal(c.otherDocumentLoses('a', 'b', null), false);
  });
  // The "picker refused" message sends the user to drag a file onto the page, and nothing opened one:
  // a document file fell through to the browser, which navigated away from the app to show it.
  test('a dropped document opens, anywhere on the page (pure pick + src pins)', () => {
    const f = (name, type = '') => ({ name, type });
    const doc = f('notes.opml');
    assert.equal(c.droppedDocFile([f('a.png', 'image/png'), doc]), doc, 'the document among the dropped files');
    assert.equal(c.droppedDocFile([f('NOTES.OPML')]).name, 'NOTES.OPML');
    assert.equal(c.droppedDocFile([f('export.xml', 'text/xml')]).name, 'export.xml', 'the names the Open file input accepts');
    assert.equal(c.droppedDocFile([f('x', 'text/x-opml')]).name, 'x');
    assert.equal(c.droppedDocFile([f('a.pdf', 'application/pdf'), f('opml.txt', 'text/plain')]), null);
    assert.equal(c.droppedDocFile(null), null);
    const pd = fnBody(_src, 'handlePageFileDrop');
    assert.match(pd, /^\s*if \(e\.defaultPrevented \|\| !\[\.\.\.\(e\.dataTransfer\?\.types \|\| \[\]\)\]\.includes\('Files'\) \|\| e\.target\.closest\?\.\('input\[type=file\]'\)\) return;\n\s*e\.preventDefault\(\);/m,
      'every unclaimed file drag is cancelled, so the browser never replaces the app with the file');
    assert.ok(_src.includes("document.addEventListener('dragover', handlePageFileDrop);") && _src.includes("document.addEventListener('drop', handlePageFileDrop);"),
      'wired on the document, for both events (a drop only fires after a cancelled dragover)');
    const od = fnBody(_src, 'openDroppedFile');
    assert.ok(/if \(unsavedToDisk\(\) && !await openConfirmDialog\(/.test(od), 'the same UXP-103 confirm gate as File > Open');
    assert.ok(od.includes('await adoptDocWithRestorePoint(fromOpml(text), { fileName: file.name });') && !/\badoptDoc\(/.test(od),
      'and the same restore point for the outgoing document');
  });
  test('#845 item 2 — unmarkedFilesNote (pure): the no-docId scan skip is named, not silent', () => {
    assert.equal(c.unmarkedFilesNote(0), '');
    assert.equal(c.unmarkedFilesNote(null), '');
    assert.equal(c.unmarkedFilesNote(-2), '');
    assert.equal(c.unmarkedFilesNote(1), '1 file in the folder carries no identity mark yet, so links and search skip it; open it to stamp it.');
    assert.equal(c.unmarkedFilesNote(3), '3 files in the folder carry no identity mark yet, so links and search skip them; open one to stamp it.');
    assert.ok(!c.unmarkedFilesNote(1).includes('—') && !c.unmarkedFilesNote(2).includes('—'), 'user-facing copy carries no em dash');
  });
  test('#845 item 2 — scanWorkspace counts the skips and the broken-links report surfaces them', () => {
    // §5.2: the count is now tallied from the cache states ('unmarked' = parsed, no docId), still
    // riding the returned index; a 'bad' (unreadable) entry stays a silent skip like the old catch.
    assert.match(_fSync, /else if \(c\.state === 'unmarked'\) unmarked\+\+;/, 'the scan must count an unmarked (no-docId) file, not silently continue');
    assert.match(_fSync, /r\.docId \?[^:]*state: 'doc'[\s\S]*?\{ lastModified, size, state: 'unmarked' \}/, 'a parsed file with no docId caches as unmarked');
    assert.match(_fSync, /const idx = buildWorkspaceIndex\(docs\);\s*\n\s*idx\.unmarked = unmarked;\s*\n\s*return idx;/, 'the count must ride the returned index');
    assert.match(_fSync, /const unmarkedMsg = unmarkedFilesNote\(workspaceIndex \? workspaceIndex\.unmarked : 0\);/, 'the broken-links report must consume the count');
  });
}
