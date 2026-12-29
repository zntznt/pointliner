import assert from 'node:assert/strict';

export function registerWorkspaceFileOperationsTests({ test, fnBody, _src }) {
  // ── workspace file-op data-safety (#839 / #841 / #843 / #848 — src pins) ──────
  // The FSA paths aren't reachable from the vm sandbox; the pure decisions are pinned
  // above (docIsBlank / connectWriteDecision), these pin the wiring + ordering.
  test('connectWorkspace decides before it touches the folder; the adopt path never writes (#839, src pins)', () => {
    const fn = fnBody(_src, 'connectWorkspace');
    const decide = fn.indexOf('connectWriteDecision(');
    const create = fn.indexOf('reserveWorkspaceFile(dir, base, current)');
    assert.ok(decide !== -1, 'connectWorkspace must route through the pure decision core');
    assert.ok(create !== -1 && decide < create, 'the decision must run BEFORE any create-capable handle is taken');
    assert.ok(fn.includes('connectAdoptExisting(dir, decision.name)'), 'the adopt action opens the existing document');
    assert.ok(fn.includes('_showingExamples'), 'the first-run Examples doc counts as blank (it is not the user\'s doc)');
    assert.ok(fn.includes('already exists and was left untouched'), 'a collision rename is announced (P4)');
    const adopt = fnBody(_src, 'connectAdoptExisting');
    assert.ok(adopt.length > 0, 'connectAdoptExisting must exist');
    assert.ok(!adopt.includes('createWritable') && !adopt.includes('writeH(') && !adopt.includes('safeWriteOpml('),
      'the adopt path must be read-only on the folder (never writes or truncates)');
    assert.ok(!adopt.includes('create: true'), 'the adopt path must never take a create-capable handle');
  });

  test('deleteWorkspaceDoc neutralizes the write target after a successful delete (#841, src pins)', () => {
    const fn = fnBody(_src, 'deleteWorkspaceDoc');
    const remove = fn.indexOf('removeEntry(name)');
    const stash = fn.indexOf('stashPayloadAsPrev(');
    const cleart = fn.indexOf('cancelPendingAutosave()');   // #1888: the timer AND the idle-time write
    const clean = fn.indexOf('markClean()');
    const nullify = fn.indexOf('fileBinding.release()');
    const stopw = fn.indexOf('stopWorkspaceWatch()');
    const swtch = fn.indexOf('switchWorkspaceDoc(');
    // order: delete succeeds → stash the restore point → neutralize → only then switch/new.
    // (Both switchWorkspaceDoc and newWorkspaceDoc open with a pre-swap flush that would
    // RECREATE the deleted file if fileBinding.folderHandle/dirty still pointed at it — the zombie bug.)
    assert.ok(remove !== -1 && stash > remove, 'the stash comes after a SUCCESSFUL delete (a failed delete keeps its save target)');
    assert.ok(cleart > stash && clean > stash && nullify > stash && stopw > stash, 'the restore point is stashed BEFORE neutralizing');
    assert.ok(swtch > nullify && swtch > clean && swtch > stopw, 'the switch/new fallthrough runs only after the write machinery is neutral');
    assert.ok(fn.includes('name === docLocation.name && fileBinding.folderHandle'), 'neutralization is scoped to the folder-backed current doc');
    assert.ok(fn.includes('was kept as a restore point'), 'the stash is mentioned in the delete flash (P4)');
    // #1843: the live document, not the slot, which lags the debounce and freezes past its ceiling
    assert.ok(fn.includes('stashPayloadAsPrev(capturePayloadOf(root), root?.docId)') && !fn.includes('getItem(AUTOSAVE_KEY)'),
      'the restore point is the document as it is on screen');
  });

  test('a deleted or unopenable document leaves the tab strip (#843, src pins)', () => {
    const del = fnBody(_src, 'deleteWorkspaceDoc');
    assert.ok(/openTabs = openTabs\.filter\(n => n !== name\)/.test(del), 'delete prunes the tab');
    assert.ok(del.includes('persistOpenTabs()') && del.includes('renderDocTabs()'), 'delete persists + re-renders the strip');
    const sw = fnBody(_src, 'switchWorkspaceDoc');
    const fail = sw.indexOf('Could not open');
    const prune = sw.indexOf('openTabs = openTabs.filter(n => n !== name)');
    assert.ok(fail !== -1 && prune > fail, 'a tab that fails to open removes itself (self-healing against external deletions)');
  });

  test('reconcileDuplicateDocIds re-checks the mtime before writing back a loser file (#848, src pin)', () => {
    const fn = fnBody(_src, 'reconcileDuplicateDocIds');
    const recheck = fn.indexOf('.lastModified !== readFile.lastModified');
    const write = fn.indexOf('safeWriteOpml(dir, name, toOpml(r))');
    assert.ok(recheck !== -1 && write !== -1 && recheck < write,
      'the read → mutate → write loop must re-check the mtime and skip on an external change');
  });
}
