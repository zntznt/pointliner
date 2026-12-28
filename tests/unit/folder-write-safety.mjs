import assert from 'node:assert/strict';
import vm from 'node:vm';

export function registerFolderWriteSafetyTests({ test, c, fnBody, _src }) {
  // ── boot keeps a newer local copy of a folder document: it must not look saved ────────────────
  // reopenWorkspaceDoc's "local autosave is newer" branch kept the local copy and rebound the handle
  // but left it clean, so nothing wrote it to the file; a tab switch then skipped the pre-swap flush
  // and coming back loaded the stale file. The case: type, close the tab inside the 800 ms debounce
  // (pagehide reaches localStorage, the async folder write does not), reopen.
  test('sameSavedOpml: two serializations of one document match, a later save included (#1266: no clock)', () => {
    const r = c.mkRoot(); r.docId = 'd1'; r.children.push(c.mkNode('kept'));
    const a = c.toOpml(r);
    // A save a minute later: toOpml once stamped <dateModified>, so every save rewrote a line and
    // every two-branch git merge conflicted on it.
    const b = vm.runInContext('(() => { const D = Date; Date = class extends D { constructor(...a) { super(...(a.length ? a : [D.now() + 60000])); } }; try { return toOpml(__r); } finally { Date = D; } })()', Object.assign(c._context, { __r: r }));
    assert.equal(a, b, 'a later save of the same document is byte-identical');
    assert.equal(c.sameSavedOpml(a, b), true, 'nothing to write');
    r.children[0].text = 'kept and edited';
    assert.equal(c.sameSavedOpml(a, c.toOpml(r)), false, 'a real edit differs');
  });

  test('reopenWorkspaceDoc marks a kept, newer local copy dirty, after the anchor (src pins)', () => {
    const fn = fnBody(_src, 'reopenWorkspaceDoc');
    const keep = fn.indexOf('localAhead = !sameSavedOpml(toOpml(root), toOpml(fileRoot));');
    const anchor = fn.indexOf('fileVersions.observe(file);');
    const mark = fn.indexOf('if (localAhead) markDirty();');
    assert.ok(keep !== -1 && keep < fn.indexOf('} else {', keep), 'the keep-local branch decides whether the file lacks the local copy');
    assert.ok(anchor !== -1 && mark > anchor, 'markDirty only after the external-change anchor exists, so the write it schedules is checked against it');
    assert.ok(!_src.includes('so the next edit reconverges the two'), 'the boot comment no longer promises an edit will do it');
  });

  // ── #1785 / #1786: reopening a folder doc must not invent a divergence nor drop the live copy ───
  // The slot stamps the mtime from BEFORE the folder write it triggers, so after any edit the file
  // reads newer at boot; every reload then stashed the slot over the rolling restore point and said
  // "updated elsewhere". And a reconnect after lost access compared against that slot, frozen once a
  // doc passes the localStorage ceiling, so edits made while the folder was unreachable were dropped.
  test('#1785 bootCopyDiverged: a newer mtime over the same content is not a divergence', () => {
    const r = c.mkRoot(); r.docId = 'd1'; r.children.push(c.mkNode('v1'));
    const same = c.toOpml(r);
    const base = { knownFileMod: 500, localId: 'd1', fileId: 'd1', localOpml: same, fileOpml: same };
    assert.equal(c.bootCopyDiverged(base), false, 'the file holds what this browser holds: nothing to stash, nothing to say');
    r.children[0].text = 'v1 edited elsewhere';
    assert.equal(c.bootCopyDiverged({ ...base, fileOpml: c.toOpml(r) }), true, 'different content of the same document diverged');
    assert.equal(c.bootCopyDiverged({ ...base, fileOpml: c.toOpml(r), fileId: 'd2' }), false, 'a different document is otherDocumentLoses, not this');
    assert.equal(c.bootCopyDiverged({ ...base, fileOpml: c.toOpml(r), knownFileMod: 0 }), false, 'no recorded mtime keeps the legacy path');
    assert.equal(c.bootCopyDiverged({ ...base, fileOpml: c.toOpml(r), localId: null }), false);
  });

  test('#1786 reopenKnownFileMod: a reconnect compares against the anchor lost access left, not a frozen slot', () => {
    const lost = { name: 'a.opml', docId: 'd1', mod: 900 };
    assert.equal(c.reopenKnownFileMod({ lost, name: 'a.opml', docId: 'd1', slotMod: 400 }), 900);
    assert.equal(c.reopenKnownFileMod({ lost, name: 'b.opml', docId: 'd1', slotMod: 400 }), 400, 'another file: the slot');
    assert.equal(c.reopenKnownFileMod({ lost, name: 'a.opml', docId: 'd2', slotMod: 400 }), 400, 'another document on screen: the slot');
    assert.equal(c.reopenKnownFileMod({ lost: { ...lost, mod: 0 }, name: 'a.opml', docId: 'd1', slotMod: 400 }), 400);
    assert.equal(c.reopenKnownFileMod({ lost: { ...lost, docId: null }, name: 'a.opml', docId: null, slotMod: 400 }), 400);
    assert.equal(c.reopenKnownFileMod({ lost: null, name: 'a.opml', docId: 'd1', slotMod: 400 }), 400, 'a cold boot: the slot');
  });

  test('#1785 #1786 the reopen wiring: lost anchor kept, live copy stashed, first-run capture gated (src pins)', () => {
    const dg = fnBody(_src, 'degradeWorkspace');
    const keep = dg.indexOf('fileVersions.rememberLoss(docLocation.name, root && root.docId)');
    assert.ok(keep !== -1 && keep < dg.indexOf('stopWorkspaceWatch()'), 'the anchor is kept before stopWorkspaceWatch zeroes it');
    const fn = fnBody(_src, 'reopenWorkspaceDoc');
    assert.ok(fn.includes('const lost = fileVersions.takeLoss();'), 'read once, so a later reopen falls back to the slot');
    assert.ok(fn.includes('const knownFileMod = reopenKnownFileMod({ lost, name, docId: root && root.docId, slotMod: lastAutosaveFileModified() });'));
    const cap = fn.indexOf('const livePayload = capturePayloadOf(root);');
    const dec = fn.indexOf('const sameDocDiverged = bootCopyDiverged({');
    const adopt = fn.indexOf('adoptDoc(fileRoot', dec);
    assert.ok(cap !== -1 && dec !== -1 && cap < adopt && dec < adopt, 'captured and compared before adoptDoc replaces root');
    assert.ok(fn.includes('await stashPayloadAsPrev(livePayload || localPayload, localId);'), 'the losing copy is the one in memory');
    const rs = fnBody(_src, 'reopenStoredWorkspace');
    assert.ok(rs.includes('const firstRunTyped = !_restoredFromAutosave && !docIsBlank(root) ? capturePayloadOf(root) : null;'),
      'a returning user\'s restored document is not "text you just started"');
    assert.ok(rs.includes('if (firstRunTyped && typedId !== root.docId) {'), 'nor is a copy of the folder doc itself');
  });

  // ── data-safety: switching/creating a folder doc must PERSIST the outgoing one first ──
  // (the tab-switch data-loss regression: the debounced folder write was orphaned by the
  // swap, so recent edits to the doc you left never reached disk). Src pins — the FS path
  // isn't reachable from the vm sandbox.
  test('#1745 manual Save, Switch and New await the shared folder conflict check', () => {
    assert.match(fnBody(_src, 'writeH'), /if \(!saveAs && docLocation\.directory && h === fileBinding\.folderHandle\) return await writeCurrentWorkspaceFile\(\{ explicit: true, creating \}\);/);
    for (const name of ['switchWorkspaceDoc', 'newWorkspaceDoc']) {
      const fn = fnBody(_src, name);
      assert.match(fn, /if \(fileBinding\.folderHandle && documentEdits\.dirty\) \{\s*try \{\s*if \(!await writeCurrentWorkspaceFile\(\{ explicit: true \}\)\) return/);
      assert.doesNotMatch(fn, /safeWriteOpml\(/);
    }
    const ad = fnBody(_src, 'adoptDoc');
    assert.match(ad, /cancelPendingAutosave\(\)/);   // #1888: the timer AND the idle-time write
    assert.match(ad, /_lastSnapshotAt = 0/);
  });

  test('#1745 only an empty new folder file can be initialized without a conflict decision', () => {
    for (const dirty of [false, true]) {
      const previousDoc = { knownModified: 100, knownSize: 10, dirty, creating: true };
      assert.equal(c.reconcileAction({ ...previousDoc, diskModified: 200, diskSize: 0 }), 'write');
      assert.equal(c.reconcileAction({ ...previousDoc, diskModified: 100, diskSize: 10 }), 'prompt');
      assert.equal(c.reconcileAction({ ...previousDoc, diskModified: 0 }), 'prompt');
    }
  });
}
