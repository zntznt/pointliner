import assert from 'node:assert/strict';
import vm from 'node:vm';

export function registerDocumentRestoreTests({ test, fnBody, _src, between, c, loadCores }) {
  test('document initialization: restored tasks use incoming sequence keywords, never the outgoing cache', () => {
    const ctx = loadCores()._context;
    const run = code => vm.runInContext(code, ctx);
    run(`
      const restoreTask = declared => {
        const r = mkRoot(); r.docId = 'task-doc'; r.seed = 42;
        const task = mkNode('#BACKLOG draft the intro', 'todo');
        if (declared) {
          const decl = mkNode('states [[seq:s1]]');
          decl.seq = [{ key: 's1', name: 'Flow', states: ['BACKLOG', 'SHIPPED'], doneFrom: 1 }];
          r.children.push(decl);
        }
        r.children.push(task);
        knownStates(); // warm the outgoing document's caches
        if (!applyAutosaveData({ root: r })) throw Error('restore failed');
        return nodeById(task.id).text;
      };
    `);
    assert.equal(run('restoreTask(true)'), '#BACKLOG draft the intro');
    assert.equal(run('restoreTask(false)'), '- [ ] #BACKLOG draft the intro');
    assert.equal(run('restoreTask(true)'), '#BACKLOG draft the intro');
  });

  test('recovery read: legacy views, partial restores and snapshot ownership', () => {
    const ctx = loadCores()._context;
    const run = code => vm.runInContext(code, ctx);
    run(`
      applyWidth = () => {}; // Skip the DOM redraw, not the preference change.
      const savedRoot = () => ({ ...mkRoot(), docId: 'local' });
      const prefs = () => [showDone, showNotes, verbosity, agendaView, agendaShowRunning, agendaShowDone,
        agendaOverdueOnly, agendaSort, agendaFolderScope, ganttNamesW, accentId, forcedTheme, fullWidth];
    `);
    assert.equal(run(`applyAutosaveData({ root: savedRoot(), showDone: false, showNotes: true, verbosity: 'lean',
      agendaBars: { timeline: true, calendar: true }, agendaShowRunning: false, agendaShowDone: true,
      agendaOverdueOnly: false, agendaSort: 'priority', agendaFolderScope: true, ganttNamesW: 9999,
      accentId: 'teal', forcedTheme: 'dark', fullWidth: true })`), true);
    const expected = [false, true, 'lean', 'timeline', false, true, false, 'priority', true, 360, 'teal', 'dark', true];
    assert.deepEqual([...run('prefs()')], expected);
    assert.equal(run(`applyAutosaveData({ root: savedRoot(), showDone: 'yes', showNotes: 0, verbosity: 'bad',
      agendaView: '', agendaBars: { timeline: true }, agendaShowRunning: 'false', agendaSort: 'bad',
      ganttNamesW: -1, accentId: 'bad', forcedTheme: null, fullWidth: false })`), true);
    expected[3] = '';
    expected[11] = null;
    expected[12] = false;
    assert.deepEqual([...run('prefs()')], expected);
    run(`
      const entry = { owner: restoreOwner, prev: JSON.stringify({ root: savedRoot() }) };
      readPrevVersions = () => ({ local: entry });
      revisionWriter = { id: 'local', get owner() { return entry.owner; }, get earlier() { return entry.prev; } };
    `);
    assert.equal(run('earlierVersionForCurrentDoc().sameDocument'), true);
    assert.equal(run("entry.owner = 'other'; earlierVersionForCurrentDoc()"), null,
      'another writer cannot supply this document’s earlier version');
    assert.equal(run("decodeRestorePoint(entry, 'local', restoreOwner).sameDocument"), false);
    assert.equal(run(`entry.owner = restoreOwner;
      entry.prev = JSON.stringify({ root: savedRoot(), replacedDocId: null });
      earlierVersionForCurrentDoc().sameDocument`), false);
    assert.equal(run("entry.prev = JSON.stringify({ root: { docId: 'other' } }); earlierVersionForCurrentDoc()"), null);
  });

  test('Restore earlier version is doc-scoped: only the current document\'s snapshot (UXP-165, src pins)', () => {
    // the shared gate parses the prev snapshot and compares its root.docId to the live root.docId,
    // so a snapshot rolled while editing another doc is neither offered nor applied.
    const gate = fnBody(_src, 'earlierVersionForCurrentDoc');
    assert.ok(gate.includes('decodeRestorePoint(readPrevVersions()[root.docId], root.docId, restoreOwner)'));
    assert.ok(fnBody(_src, 'decodeRestorePoint').includes('data.root.docId !== docId'));
    // both hasEarlierVersion and restoreEarlierVersion route through the one gate (no second raw read).
    assert.ok(_src.includes('function hasEarlierVersion() { return earlierVersionForCurrentDoc() !== null; }'),
      'hasEarlierVersion must delegate to the doc-scoped gate');
    const rest = fnBody(_src, 'restoreEarlierVersion');
    assert.ok(rest.includes('earlierVersionForCurrentDoc()'), 'restore must apply only the current doc\'s snapshot');
  });

  // File → New used to be unrecoverable data loss. Three facts made it so: the confirm was gated on
  // unsavedToDisk(), which is FALSE in pure default mode on the premise "autosave keeps the doc safe";
  // adoptDoc mints a fresh root.docId; and the prev snapshot is keyed by the OUTGOING docId, so
  // earlierVersionForCurrentDoc could never find it again. Measured before the fix: autosave
  // overwritten in place 5665 → 1002 bytes, one localStorage key, IndexedDB kv empty, and Restore
  // hidden in every state, answering "No earlier version to restore".
  test('File → New leaves the outgoing document a restore point (data-loss regression)', () => {
    const nf = fnBody(_src, 'newFile');
    // (a) the confirm fires on any document worth losing, not only a file-bound one. docIsBlank, not
    // `dirty`: a doc restored from autosave and untouched is clean, and New destroys it just the same.
    assert.ok(/if \(!docIsBlank\(root\) && !await openConfirmDialog\(/.test(nf),
      'New must confirm whenever the current document is not blank');
    assert.ok(!/if \(unsavedToDisk\(\) && !await openConfirmDialog/.test(nf),
      'the old unsavedToDisk() gate (false in default mode) must be gone');
    assert.ok(/Restore earlier version/.test(nf), 'the default-mode message names the recovery door');
    // (b) the stash, in the one order that works, now in the helper New and both Open paths share.
    assert.ok(nf.includes('await adoptDocWithRestorePoint(mkRoot(), { fileName: fname });'),
      'New must swap through the restore-point helper');
    assert.ok(!/\badoptDoc\(/.test(nf), 'and must not reach adoptDoc around it');
    const h = fnBody(_src, 'adoptDocWithRestorePoint');
    const iFlush = h.indexOf('flushPendingAutosave()');
    const iGet   = h.indexOf('localStorage.getItem(AUTOSAVE_KEY)');
    const iAdopt = h.indexOf('adoptDoc(newRoot, opts)');
    const iStash = h.indexOf('stashPayloadAsPrev(');
    assert.ok(iFlush > -1 && iGet > -1 && iAdopt > -1 && iStash > -1, 'all four steps present');
    assert.ok(iFlush < iGet, 'flush BEFORE capture, or the payload is up to 800ms stale');
    assert.ok(iGet < iAdopt, 'capture BEFORE adoptDoc, whose scheduleAutosave overwrites AUTOSAVE_KEY');
    assert.ok(iAdopt < iStash, 'stash AFTER adoptDoc, so root.docId is the new identity');
    assert.ok(/rekeyPayloadDocId\(outgoing, root\.docId\)/.test(h),
      'the payload must be rekeyed to the new docId, or the mis-keyed-entry guard rejects it');
    // A snapshot never writes AUTOSAVE_KEY, so its outgoing copy comes from memory, before the adopt.
    assert.ok(/if \(loadedFromEmbed\) outgoing = capturePayloadOf\(root\);/.test(h) && h.indexOf('capturePayloadOf(root)') < iAdopt,
      'a shared snapshot must be captured from memory, or New/Open stashes the user\'s own document in its place');
  });

  // File > Open had the same hole New had: no stash, so a browser-only document was overwritten in
  // AUTOSAVE_KEY by the opened file's first autosave and keyed nowhere Restore looks. Driven in
  // tests/browser.mjs ("doc-swap: File > Open"); these pin that BOTH branches use the helper.
  test('File > Open leaves the outgoing document a restore point on both branches (doc-swap)', () => {
    const of = fnBody(_src, 'openFile');
    assert.ok(of.includes('await adoptDocWithRestorePoint(fromOpml(text), { fileName: file.name, fileHandle: newHandle });'),
      'the File System Access branch must swap through the restore-point helper');
    assert.ok(of.includes('try { await adoptDocWithRestorePoint(fromOpml(await file.text()), { fileName: file.name }); }'),
      'the <input type=file> branch must swap through the restore-point helper');
    assert.ok(!/\badoptDoc\(/.test(of), 'no bare adoptDoc is left in openFile');
    // UXP-103: the confirm stays gated on a real loss risk; the restore point is what makes skipping it safe.
    assert.ok(/if \(unsavedToDisk\(\) && !await openConfirmDialog\(/.test(of), 'Open keeps its UXP-103 confirm gate');
  });

  // Restore earlier version swaps `root` through applyAutosaveData, which (unlike adoptDoc) leaves the
  // undo history alone: Ctrl+Z then wrote a stale text entry into the restored point, and autosaved it.
  test('Restore earlier version drops the history and selection of the replaced tree (doc-swap)', () => {
    const rest = fnBody(_src, 'restoreEarlierVersion');
    const iApply = rest.indexOf('if (!applyAutosaveData(data))');
    const iClear = rest.indexOf('undoStack.length = 0; redoStack.length = 0;');
    const iSel = rest.indexOf('pointSelection.clear();');
    const iRender = rest.indexOf('render();');
    assert.ok(iApply > -1 && iClear > iApply, 'both stacks are cleared after a successful restore');
    assert.ok(iSel > iApply && iSel < iRender, 'the selection is reset before the repaint (#1522)');
  });

  // A shared snapshot's autosave tick wrote AUTOSAVE_KEY and the OPFS copy, which only the user's own
  // launch of the app can ever read: the embed wins every reload of the snapshot itself.
  test('a shared snapshot does not write the browser autosave slot (doc-swap)', () => {
    const body = fnBody(_src, 'writeAutosavePayloadNow');
    const gated = between(body, 'if (!loadedFromEmbed) {', '}');
    assert.ok(gated.includes('writeDocumentRevision(payload)') && gated.includes('writeOpfsAutosave(payload)') && gated.includes('writeLocalAutosave(payload)'),
      'all browser writes sit inside the snapshot gate');
    assert.equal((body.match(/write(?:(?:Opfs|Local)Autosave|DocumentRevision)\(/g) || []).length, 3, 'and there is no ungated copy of either');
    assert.ok(!gated.includes('flushWorkspaceFile') && /if \(fileBinding\.folderHandle && documentEdits\.dirty\) flushWorkspaceFile\(\)/.test(body),
      'a folder the user connected from the snapshot is their own target and still gets written');
  });

  test('rekeyPayloadDocId + the prev store make an adopted document restorable', () => {
    // The pure half of the fix, end to end: a payload from the OLD document, rekeyed to the NEW id,
    // is what earlierVersionForCurrentDoc's guard will accept.
    const oldPayload = JSON.stringify({ root: { docId: 'oldid', children: [{ text: 'Hippocampus' }] }, fileName: 'notes' });
    const rekeyed = c.rekeyPayloadDocId(oldPayload, 'newid');
    assert.ok(rekeyed, 'a well-formed payload rekeys');
    const parsed = JSON.parse(rekeyed);
    assert.equal(parsed.root.docId, 'newid', 'the embedded id becomes the new identity');
    assert.equal(parsed.root.children[0].text, 'Hippocampus', 'the content is preserved verbatim');
    // the guard earlierVersionForCurrentDoc applies: store key must equal the embedded id
    const store = { newid: { prev: rekeyed, at: 1 } };
    assert.equal(JSON.parse(store.newid.prev).root.docId, 'newid', 'entry key and embedded id agree');
    // and without the rekey it would be rejected
    const unkeyed = JSON.parse(oldPayload).root.docId;
    assert.notEqual(unkeyed, 'newid', 'an unrekeyed payload carries the OLD id, which the guard rejects');
    // malformed input fails closed rather than corrupting the store
    assert.equal(c.rekeyPayloadDocId('not json', 'newid'), null);
    assert.equal(c.rekeyPayloadDocId(oldPayload, ''), null);
  });

  test('docIsBlank decides whether New needs to confirm', () => {
    // a genuinely blank canvas must NOT prompt, so a first-run New stays frictionless
    assert.equal(c.docIsBlank({ children: [{ text: '', children: [] }] }), true);
    assert.equal(c.docIsBlank({ children: [] }), true);
    // anything worth losing must prompt
    assert.equal(c.docIsBlank({ children: [{ text: 'Hippocampus', children: [] }] }), false);
    assert.equal(c.docIsBlank({ children: [{ text: '', note: 'a note', children: [] }] }), false);
    assert.equal(c.docIsBlank({ children: [{ text: '', props: [{ key: 'cost', val: '5' }], children: [] }] }), false);
    assert.equal(c.docIsBlank({ children: [{ text: '', children: [{ text: 'nested', children: [] }] }] }), false,
      'content nested anywhere counts');
  });
}
