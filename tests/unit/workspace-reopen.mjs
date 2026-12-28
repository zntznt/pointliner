import assert from 'node:assert/strict';

export function registerWorkspaceReopenTests({ test, fnBody, _src, c }) {
  // Cross-document write guard on reconnect (audit #2, the reload data-loss bug): reopenWorkspaceDoc's
  // "local autosave is newer" branch used to rebind the in-memory root to the reopened file handle
  // without checking they are the SAME document. On a fresh boot restoreAutosave loads the last-active
  // doc, which can differ from the WORKSPACE_KEY file — so it bound doc A's content to file B's handle
  // and the next autosave wrote A over B. The fix guards on docId: keep the local copy only when
  // root.docId === the reopened file's docId; on any mismatch the FILE wins (adoptDoc its content).
  test('reopenWorkspaceDoc: the local-newer branch guards on docId before rebinding (audit #2, src pin)', () => {
    const fn = fnBody(_src, 'reopenWorkspaceDoc');
    // it parses the reopened file to learn its identity in the local-newer branch (not just a blind rebind)
    assert.ok(/fromOpml\(await file\.text\(\)\)/.test(fn), 'the local-newer branch must read the file to compare identity');
    // the keep-local rebind is now gated on a docId MATCH
    assert.ok(/root\.docId\s*===\s*\w+\.docId/.test(fn), 'rebind (keep local) must be gated on root.docId === the file docId');
    // on mismatch it adopts the file, never leaving root bound to a different-doc handle
    assert.ok(fn.includes('adoptDoc('), 'on a docId mismatch the file wins (adoptDoc), never overwriting it with root');
    // an unreadable file in this branch detaches (pauses autosave) instead of rebinding (audit #1 invariant extended here)
    assert.ok(/if \(!fileRoot\) \{[^}]*fileBinding\.leaveFolder\(\);[^}]*return true;/.test(fn), 'a corrupt file in this branch must detach + pause auto-save, never rebind');
  });

  test('reopenWorkspaceDoc: the file-wins branch is loud and recoverable, never a silent loss (#729, src pins)', async () => {
    const fn = fnBody(_src, 'reopenWorkspaceDoc');
    // the losing local payload is captured BEFORE adoptDoc overwrites the autosave slot
    const cap = fn.indexOf('localPayload = localStorage.getItem(AUTOSAVE_KEY)');
    const adopt = fn.lastIndexOf('adoptDoc(fileRoot');
    assert.ok(cap !== -1 && cap < adopt, 'the local payload must be captured before the adopt');
    // stashed under the identity-appropriate key: the now-open doc when identity was unknown
    // (payload re-keyed to that identity so the restore path's mis-key guard accepts it),
    // the other doc's own id when provably different
    assert.ok(/stashPayloadAsPrev\(rekeyPayloadDocId\(localPayload, root\.docId\), root\.docId\)/.test(fn),
      'the identity-unknown copy is re-keyed and stashed under the now-open doc');
    assert.ok(/stashPayloadAsPrev\(localPayload, localId\)/.test(fn),
      'a provably different doc\'s copy is stashed under its own id');
    // the identity-unknown case says what happened (P4)
    assert.ok(/if \(unknownIdentity\) \{\s*\n\s*flashHint\(/.test(fn), 'identity-unknown flashes the notice');
    assert.ok(fn.includes('Restore earlier version'), 'the notice names the recovery door');
    // the stash helper guards its inputs (no payload / no id → no write, reported false).
    // #846: stashPayloadAsPrev is async now (the RMW runs under the cross-tab lock).
    assert.equal(await c.stashPayloadAsPrev(null, 'x'), false);
    assert.equal(await c.stashPayloadAsPrev('payload', null), false);
  });

  test('rekeyPayloadDocId — rewrites the embedded identity, preserving everything else (#729)', () => {
    const payload = JSON.stringify({ root: { docId: 'old-id', children: [{ id: 'n', text: 'kept' }] }, focusedId: 'n', savedAt: 5 });
    const out = c.rekeyPayloadDocId(payload, 'new-id');
    const d = JSON.parse(out);
    assert.equal(d.root.docId, 'new-id', 'the embedded id is rewritten');
    assert.equal(d.root.children[0].text, 'kept', 'content survives the round-trip');
    assert.equal(d.savedAt, 5, 'sibling fields survive');
    // the restore path's mis-key guard is exactly why this exists: key and embedded id must agree
    assert.equal(c.rekeyPayloadDocId('not json', 'x'), null, 'unreadable payload → null, never a throw');
    assert.equal(c.rekeyPayloadDocId(JSON.stringify({ noRoot: 1 }), 'x'), null, 'a payload with no root → null');
    assert.equal(c.rekeyPayloadDocId(null, 'x'), null);
    assert.equal(c.rekeyPayloadDocId(payload, null), null);
  });

  // #1208: the first-run reopen race. A brand-new user boots (no autosave), the Welcome chooser +
  // blank doc appear, they start typing — and the ASYNC workspace reopen (reopenStoredWorkspace) then
  // resolves and adoptDoc's the folder's doc over their words, wiping the undo stack too. The fix
  // captures the typed first-run content BEFORE the adopt and stashes it as a restore point, keyed to
  // the doc now on screen. Two arms: the pure capture core, and the wiring that calls it in order.
  test('#1208 capturePayloadOf: captures a rooted doc from memory (autosave slot may be empty at first run)', () => {
    // The whole point of a dedicated capture (vs. reading AUTOSAVE_KEY like every other losing-copy
    // path) is that a first-run typed doc never reached AUTOSAVE_KEY — autosave is suppressed under
    // the Welcome chooser. So it must serialize `root` itself.
    const p = c.capturePayloadOf({ docId: 'fr1', children: [{ id: 'a', text: 'my first sentence' }] });
    assert.ok(typeof p === 'string', 'a rooted doc captures to a payload string');
    const d = JSON.parse(p);
    assert.equal(d.root.docId, 'fr1', 'the payload embeds the doc identity (so it can be rekeyed + stashed)');
    assert.equal(d.root.children[0].text, 'my first sentence', 'the typed content is preserved verbatim');
    assert.equal(typeof d.savedAt, 'number', 'shaped like an autosave payload so applyAutosaveData/restore read it back');
    // fails closed: a doc with no identity cannot be keyed into the per-doc restore store, so no payload.
    assert.equal(c.capturePayloadOf({ children: [{ text: 'x' }] }), null, 'no docId → null, never an unkeyable payload');
    assert.equal(c.capturePayloadOf(null), null);
  });

  test('#1208 reopenStoredWorkspace preserves first-run typed text before adopting the folder doc (src pin)', () => {
    const fn = fnBody(_src, 'reopenStoredWorkspace');
    // (a) the guard fires only when there is real typed content to lose — docIsBlank, not `dirty`
    //     (a pristine first-run canvas has nothing to lose and must stay frictionless).
    assert.ok(/!docIsBlank\(root\)\s*\?\s*capturePayloadOf\(root\)\s*:\s*null/.test(fn),
      'the first-run content is captured (from memory) only when the doc is not blank');
    // (b) capture BEFORE the adopt, stash AFTER — the newFile/#729 ordering. adoptDoc replaces root
    //     and wipes undo, so a capture after it would read the folder doc, not the user\'s words.
    const iCap   = fn.indexOf('capturePayloadOf(root)');
    const iAdopt = fn.indexOf('reopenWorkspaceDoc(dir, name)');
    const iStash = fn.indexOf('stashPayloadAsPrev(');
    assert.ok(iCap > -1 && iAdopt > -1 && iStash > -1, 'capture, adopt, and stash are all present');
    assert.ok(iCap < iAdopt, 'capture BEFORE reopenWorkspaceDoc → adoptDoc replaces root');
    assert.ok(iAdopt < iStash, 'stash AFTER the adopt, so root.docId is the folder doc now on screen');
    // (c) rekeyed to the doc now on screen, or earlierVersionForCurrentDoc\'s mis-key guard rejects it
    assert.ok(/rekeyPayloadDocId\(firstRunTyped, root\.docId\)/.test(fn),
      'the captured payload is rekeyed to the adopted doc so Restore earlier version surfaces it');
    // (d) never silent (#845 doctrine): the user is told where their words went, and the storage-full
    //     variant is honest that the copy could NOT be kept.
    assert.ok(fn.includes('Restore earlier version'), 'the notice names the recovery door');
    assert.ok(/could not be kept as a restore point/.test(fn), 'a failed stash says so (never a silent loss)');
  });
}
