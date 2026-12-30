import assert from 'node:assert/strict';
import vm from 'node:vm';

export function registerPreviousVersionsTests({ test, c, host, fnBody, _src, loadCores }) {
  test('recovery payload: live writes agree byte for byte and restore points omit file authority', () => {
    const ctx = loadCores()._context;
    const writes = [];
    ctx.performance = { timeOrigin: 0 };
    ctx.localStorage.setItem = (key, value) => { if (key === 'pointliner_autosave') writes.push(value); };
    const view = {
      focusedId: 'focus', fileName: 'draft.opml', showDone: false, showNotes: true, verbosity: 'lean',
      forcedTheme: 'dark', fullWidth: true, accentId: 'teal', agendaView: 'week', agendaShowRunning: false,
      agendaShowDone: true, agendaOverdueOnly: true, agendaSort: 'priority', agendaFolderScope: true, ganttNamesW: 318,
    };
    const root = { docId: 'same', children: [{ id: 'focus', text: 'open buffer' }] };
    ctx.input = { view, root };
    vm.runInContext(`
      Date.now = () => 456;
      root = input.root;
      ({ showDone, showNotes, verbosity, forcedTheme, fullWidth, accentId, agendaView, agendaShowRunning,
         agendaShowDone, agendaOverdueOnly, agendaSort, agendaFolderScope, ganttNamesW } = input.view);
      zoomRoot.to(input.view.focusedId);
      docLocation.rename(input.view.fileName);
      docLocation.restoreKeys({ folderKey: 'dir/draft.opml' });
      fileBinding.folder({});
      fileVersions.observe({ lastModified: 123, size: 80 });
      writeDocumentRevision = async text => { input.revision = text; return true; };
      withFoldedActive = fn => {
        const node = root.children[0], old = node.text;
        node.text = 'folded';
        try { return fn(); } finally { node.text = old; }
      };
      writeAutosavePayloadNow();
      writeLocalAutosave();
      input.snapshot = capturePayloadOf(root);
      fileBinding.release();
      docLocation.restoreKeys({ standaloneKey: 'manual' });
      writeLocalAutosave();
    `, ctx);
    const shared = { root: { docId: 'same', children: [{ id: 'focus', text: 'folded' }] }, ...view, savedAt: 456 };
    const folder = JSON.stringify({ ...shared, standaloneKey: null, folderKey: 'dir/draft.opml', fileModified: 123 });
    assert.equal(ctx.input.revision, folder);
    assert.deepEqual(writes, [folder, JSON.stringify({ ...shared, standaloneKey: 'manual', folderKey: null, fileModified: 0 })]);
    assert.equal(ctx.input.snapshot, JSON.stringify({ ...shared, fileModified: 0 }));
    assert.equal(root.children[0].text, 'open buffer');
  });

  // The prev-version store is now PER-DOC (a { [docId]: {prev, at} } map), so switching documents no
  // longer discards a doc's restore point. evictPrevVersions bounds it: keep the newest N by `at`, then
  // drop oldest until under a byte cap, always keeping at least the newest one.
  test('evictPrevVersions: keeps the newest N docs, byte-capped, at least one', () => {
    const e = (prev, at) => ({ prev, at });
    // 7 docs, keepN=5 → the 5 newest by `at` survive; the 2 oldest are dropped
    const map = {};
    for (let i = 1; i <= 7; i++) map['doc' + i] = e('x'.repeat(10), i * 100); // doc7 newest
    const kept = c.evictPrevVersions(map, 5, 1_000_000);
    const ids = Object.keys(kept);
    assert.equal(ids.length, 5, 'keeps exactly keepN');
    assert.ok(ids.includes('doc7') && ids.includes('doc3'), 'keeps the 5 newest (doc3..doc7)');
    assert.ok(!ids.includes('doc1') && !ids.includes('doc2'), 'drops the 2 oldest');

    // byte cap: three 1000-byte snapshots, cap 1500 → newest fits, then the cap stops further ones
    const big = { a: e('a'.repeat(1000), 300), b: e('b'.repeat(1000), 200), c: e('c'.repeat(1000), 100) };
    const capped = c.evictPrevVersions(big, 5, 1500);
    assert.equal(Object.keys(capped).length, 1, 'the byte cap drops entries past the budget');
    assert.ok(capped.a, 'the newest (highest at) is the one kept');

    // always keep at least one even if a single snapshot exceeds the cap (a lost restore point is worse)
    const huge = { z: e('z'.repeat(5000), 1) };
    assert.equal(Object.keys(c.evictPrevVersions(huge, 5, 100)).length, 1, 'never evicts to empty');

    // garbage in → {} out, and entries without a string prev are filtered
    assert.deepEqual(host(c.evictPrevVersions(null)), {});
    assert.deepEqual(host(c.evictPrevVersions({ bad: { at: 5 } })), {}, 'an entry with no prev string is dropped');
  });

  // src-pins: the read + write paths use the per-doc map, not the old single global slot.
  test('prev-version store is per-doc (src pins)', () => {
    const w = fnBody(_src, 'writeLocalAutosave');
    assert.ok(w.includes('readPrevVersions()') && w.includes('evictPrevVersions('),
      'the write path stashes into the per-doc map and evicts');
    assert.ok(/store\[\w+\]\s*=\s*\{\s*prev/.test(w), 'the outgoing snapshot is keyed by its own docId');
    const r = fnBody(_src, 'earlierVersionForCurrentDoc');
    assert.ok(r.includes('readPrevVersions()[root.docId]'), 'restore looks up THIS document\'s entry by docId');
    // legacy single-slot format still migrates so an existing restore point survives the upgrade
    // (the migration lives in the pure parsePrevStore; readPrevVersions is its localStorage wrapper)
    const rp = fnBody(_src, 'parsePrevStore');
    assert.ok(rp.includes('d.root') && rp.includes('docId'), 'parsePrevStore migrates the legacy single-slot value by docId');
    assert.ok(fnBody(_src, 'readPrevVersions').includes('parsePrevStore(raw)'), 'readPrevVersions delegates to the pure parser');
  });

  test('parsePrevStore: structural legacy sniff — a docId literally named "root" no longer wipes the store (#733)', () => {
    // Legacy single-slot payload: the whole value IS a snapshot ({root: <tree>, …}) — migrates by docId.
    const legacy = JSON.stringify({ root: { docId: 'abc123', children: [] }, focusedId: null });
    const migrated = host(c.parsePrevStore(legacy));
    assert.ok(migrated.abc123 && migrated.abc123.prev === legacy && migrated.abc123.at === 0, 'legacy migrates under its docId');
    // Legacy payload with NO docId → nothing to key by → {}.
    assert.deepEqual(host(c.parsePrevStore(JSON.stringify({ root: { children: [] } }))), {});
    // The #733 wipe: a NEW-format map containing a doc whose id is literally "root" — d.root is an
    // object, but it carries a string .prev, so it must be recognized as the map it is, not legacy.
    const newFmt = { root: { prev: '{"root":{}}', at: 5 }, other: { prev: 'x', at: 9 } };
    assert.deepEqual(host(c.parsePrevStore(JSON.stringify(newFmt))), newFmt, 'a map with a "root" key survives intact');
    // Garbage in → {} out.
    assert.deepEqual(host(c.parsePrevStore('not json')), {});
    assert.deepEqual(host(c.parsePrevStore('')), {});
    assert.deepEqual(host(c.parsePrevStore('42')), {});
  });

  test('evictPrevVersions: strict mode + serialized cost — the quota-budgeted stash never keeps an over-budget snapshot (#733)', () => {
    const e = (prev, at) => ({ prev, at });
    // strict: a single snapshot larger than the cap is DROPPED (the live autosave write it
    // would crowd out matters more than a restore point) — the exemption applies only to the
    // static-cap path (non-strict), pinned above as "never evicts to empty".
    const huge = { z: e('z'.repeat(5000), 1) };
    assert.deepEqual(host(c.evictPrevVersions(huge, 5, 100, true)), {}, 'strict drops what the budget cannot fit');
    assert.equal(Object.keys(c.evictPrevVersions(huge, 5, 100)).length, 1, 'non-strict keeps the exemption');
    // strict keeps whatever DOES fit, newest first
    const mix = { a: e('a'.repeat(1000), 300), b: e('b'.repeat(1000), 200), c: e('c'.repeat(1000), 100) };
    const kept = host(c.evictPrevVersions(mix, 5, 1200, true));
    assert.deepEqual(Object.keys(kept), ['a'], 'the newest fits the strict budget; the rest are dropped');
    // cost counts the SERIALIZED size: a quote-heavy snapshot escapes to ~2x its raw length,
    // so a raw-length cap would under-count and overshoot the real setItem write.
    const quoted = { q: e('"'.repeat(600), 1) };   // 600 raw chars → ~1202 serialized
    assert.deepEqual(host(c.evictPrevVersions(quoted, 5, 800, true)), {}, 'escaping is counted against the budget');
    assert.equal(Object.keys(c.evictPrevVersions(quoted, 5, 1400, true)).length, 1, 'and fits once the budget covers the escaped size');
  });

  test('writeLocalAutosave stash: throttle-on-attempt + strict quota budget (src pins, #733)', () => {
    const w = fnBody(_src, 'writeLocalAutosave');
    // the interval stamp precedes the try — a failing stash (full store, pre-docId payload) backs
    // off for SNAPSHOT_EVERY_MS instead of re-running the multi-MB parse+stringify every autosave
    assert.ok(w.indexOf('_lastSnapshotAt = now') < w.indexOf('const outId'),
      'the snapshot throttle advances on attempt, not only on success');
    // the prev store is budgeted against the headroom under the live payload, strictly
    assert.ok(/Math\.min\(PREV_BYTE_CAP, budget\), true\)/.test(w),
      'the stash evicts with the strict quota budget');
    assert.ok(/LS_TOTAL_BUDGET - payload\.length/.test(w),
      'the budget is the quota headroom remaining under the live payload');
  });
}
