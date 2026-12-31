import assert from 'node:assert/strict';
import vm from 'node:vm';

export function registerDocumentEditsTests({ test, between, _src, fnBody, nonEmpty, c, _browserSrc }) {
  // ── a write that awaited across an edit must not mark the document clean ──────────────────────
  // flushWorkspaceFile used to serialize, await the write, then markClean() unconditionally. A
  // keystroke landing during the await set dirty, the resolving write cleared it, and the debounce
  // 800 ms later skipped the folder write (`fileBinding.folderHandle && dirty`), as did the pre-swap flush: the
  // chip said saved and the file lacked the keystroke. The decision is pure; the race is replayed
  // below with controlled promises, no timers.
  const EDITS = between(_src, 'const documentEdits = (() => {', '\n})();') + '\n})();';
  function loadDocumentEdits(state) {
    return vm.runInNewContext(EDITS + '\ndocumentEdits', state);
  }

  test('document update: recording an edit needs only document state', () => {
    const state = { _varsVer: 10 };
    const edits = loadDocumentEdits(state);
    assert.ok(Object.isFrozen(edits));
    assert.deepEqual([edits.dirty, edits.generation], [false, 0]);
    edits.edit();
    assert.deepEqual([edits.dirty, edits.generation, state._varsVer], [true, 1, 11]);
  });

  test('document update: saved and missing-from-file change the flag alone, whatever it was', () => {
    for (const [name, want] of [['saved', false], ['missingFromFile', true]]) for (const dirty of [false, true]) {
      const state = { _varsVer: 10 };
      const edits = loadDocumentEdits(state);
      edits.edit();
      if (!dirty) edits.saved();
      edits[name]();
      assert.deepEqual([edits.dirty, edits.generation, state._varsVer], [want, 1, 11], name);
    }
  });

  test('document update: markClean records first, then refreshes the dot and the save status', () => {
    const said = [], state = { _varsVer: 0, updateDirtyDot() { said.push(['dot', edits.dirty]); }, updateSaveStatus() { said.push(['status', edits.dirty]); } };
    const edits = loadDocumentEdits(state);
    edits.edit();
    vm.runInNewContext('(function markClean() ' + fnBody(_src, 'markClean') + ')()', state);
    assert.deepEqual(said, [['dot', false], ['status', false]]);
  });

  test('document update: nothing else assigns the dirty flag or the edit count, in the app or in a browser test', () => {
    const locals = nonEmpty(['normalizeGrSrcSpans', 'resolveVariableDefinitions'], 'functions with a `dirty` of their own');
    let rest = _src.replace(EDITS, '');
    for (const name of locals) {
      const body = fnBody(_src, name);
      assert.ok(body.includes('dirty ='), name + ' still needs its exemption');
      assert.match(body, /\blet dirty =/, name + ' has its own variable');
      rest = rest.replace(body, '');
    }
    const write = /\b_editGen\b|(?<![\w.$-])(?:dirty|documentEdits\.(?:dirty|generation))\s*(?:=(?![=>])|\+\+|--|[-+|&?]+=)|(?:\+\+|--)\s*(?:dirty|documentEdits\.(?:dirty|generation))\b/;
    const writes = text => text.split('\n').filter(line => !/^\s*\/\//.test(line) && write.test(line));
    assert.deepEqual(writes(rest), []);
    assert.deepEqual(writes(_browserSrc), [], 'fixtures use documentEdits.saved()');
    // The two that need more than "it is assigned somewhere": this one runs before the status can be drawn.
    assert.match(between(_src, '(function restoreEmbeddedDoc() {', '})();'), /loadedFromEmbed = true;\s*documentEdits\.saved\(\);\s*\} catch/);
    assert.match(fnBody(_src, 'applyAutosaveData'), /\n  documentEdits\.saved\(\);/);
  });

  test('document update: each edit invalidates once before status and autosave, even when already dirty', () => {
    const events = [];
    const state = {
      _varsVer: 19,
      _showingExamples: true, _blankInviteReady: true, _warnAction: 'startblank',
      hideExamplesBanner() { events.push('examples'); },
      syncBlankInvite() { events.push('invite'); },
      updateDirtyDot() { events.push(['status', edits.dirty, edits.generation, state._varsVer]); },
      scheduleAutosave() { events.push(['save', state._showingExamples, edits.generation, state._varsVer]); },
      scheduleVarPanelUpdate() { events.push('variables'); },
      scheduleAgendaRender() { events.push('agenda'); },
    };
    const edits = loadDocumentEdits(state);
    const edit = vm.runInNewContext(['refreshEditIndicators', 'markDirty']
      .map(name => 'function ' + name + '() ' + fnBody(_src, name)).join('\n') + '\nmarkDirty', state);
    edit();
    state._warnAction = 'blankexamples';
    edit();
    assert.deepEqual(events, [
      'examples', ['status', true, 1, 20], ['save', false, 1, 20], 'variables', 'agenda',
      'invite', ['status', true, 2, 21], ['save', false, 2, 21], 'variables', 'agenda',
    ]);
  });

  test('writeOutcome: only a write that holds every edit of the open document marks it clean', () => {
    assert.equal(c.writeOutcome(4, 4, 'docA', 'docA'), 'clean');
    assert.equal(c.writeOutcome(4, 5, 'docA', 'docA'), 'edited', 'an edit during the await is not in the file');
    assert.equal(c.writeOutcome(4, 4, 'docA', 'docB'), 'swapped', 'a swap during the await: the write says nothing about the doc on screen');
    assert.equal(c.writeOutcome(4, 9, 'docA', 'docB'), 'swapped', 'a swap wins over an edit: touch nothing of the new doc');
  });

  test('writeOutcome: the race replayed with a controlled write promise', async () => {
    // A miniature of flushWorkspaceFile's shape: capture, serialize, await, decide.
    let gen = 0, docId = 'A', dirty = false, text = 'one', release;
    const disk = [];
    const markDirty = () => { dirty = true; gen++; };
    const flush = async () => {
      const gen0 = gen, doc0 = docId, opml = text;
      await new Promise(r => { release = r; });
      disk.push(opml);
      if (c.writeOutcome(gen0, gen, doc0, docId) === 'clean') dirty = false;
    };
    markDirty();
    const w = flush();
    text = 'one two'; markDirty();          // the keystroke lands while the write is in flight
    release(); await w;
    assert.deepEqual(disk, ['one']);
    assert.equal(dirty, true, 'the document must stay dirty: the file lacks "two"');
    const w2 = flush(); release(); await w2; // the debounce gate (`fileBinding.folderHandle && dirty`) lets the next write through
    assert.deepEqual(disk, ['one', 'one two']);
    assert.equal(dirty, false, 'a write that holds everything marks clean');
  });

  test('the serialize-await-markClean sites gate markClean on writeOutcome (src pins)', () => {
    assert.match(fnBody(_src, 'markDirty'), /^\{\s*documentEdits\.edit\(\);/);
    assert.match(EDITS, /edit\(\) \{\s*dirty = true;\s*generation\+\+;/,
      'record the edit before any save or UI work');
    const fl = fnBody(_src, 'writeCurrentWorkspaceFile');
    const cap = fl.indexOf('const gen0 = documentEdits.generation, doc0 = root.docId;');
    const ser = fl.indexOf('withFoldedActive(() => toOpml(root))');
    const wr = fl.indexOf('await safeWriteOpml(dir, name, opml)');
    const dec = fl.indexOf('writeOutcome(gen0, documentEdits.generation, doc0, root.docId)');
    assert.ok(cap !== -1 && cap < ser && ser < wr && wr < dec);
    assert.match(fl, /if \(outcome === 'clean'\) markClean\(\);/);
    assert.match(fl, /await safeWriteOpml\(dir, name, opml\);\s*try \{\s*if \(!current\(\)\) return 'swapped';/);
    assert.ok(dec < fl.indexOf('await anchorWorkspaceFile()'), 'an edit during a write still re-anchors it');
    const standalone = fnBody(_src, 'writeH');
    const close = standalone.indexOf('await w.close()');
    const done = standalone.indexOf('await write;');
    assert.ok(close >= 0 && done > close);
    assert.match(standalone.slice(done), /if \(writeOutcome\(gen0, documentEdits\.generation, doc0, root.docId\) === 'clean'\) markClean\(\);/);
  });
}
