import assert from 'node:assert/strict';

export function registerWorkspaceCoordinationTests({ test, c, fnBody, _src, host }) {
  // ── #846: cross-tab prev-store lock ───────────────────────────────────────────
  test('withPrevStoreLock — no-locks fallback runs the RMW synchronously and never throws (#846)', () => {
    // In this Node sandbox navigator.locks is absent ('locks' in the stub → false), so the
    // fallback path runs fn inline — pinning that a boot without Web Locks keeps today's
    // synchronous behavior instead of silently skipping the write.
    let ran = false;
    const p = c.withPrevStoreLock(() => { ran = true; });
    assert.equal(ran, true, 'fn runs synchronously when navigator.locks is unavailable');
    assert.ok(p && typeof p.then === 'function', 'always returns a Promise so async callers can await');
    // a throwing fn is swallowed: best-effort store maintenance must never break the caller
    assert.doesNotThrow(() => c.withPrevStoreLock(() => { throw new Error('boom'); }));
  });

  test('the prev-store RMW sites route through the lock, read INSIDE it (#846, src pins)', () => {
    const stash = fnBody(_src, 'stashPayloadAsPrev');
    assert.ok(stash.includes('withPrevStoreLock('), 'stashPayloadAsPrev runs its RMW under the cross-tab lock');
    assert.ok(stash.indexOf('readPrevVersions()') > stash.indexOf('withPrevStoreLock('),
      'the READ happens inside the locked fn, so it merges over the other tab\'s newest entries');
    const wla = fnBody(_src, 'writeLocalAutosave');
    assert.ok(wla.includes('withPrevStoreLock('), 'the autosave prev-roll RMW runs under the lock');
    assert.ok(wla.indexOf('readPrevVersions()') > wla.indexOf('withPrevStoreLock('),
      'the autosave prev-roll READ happens inside the locked fn too');
    const lockFn = fnBody(_src, 'withPrevStoreLock');
    assert.ok(lockFn.includes("'locks' in navigator"), 'feature-detected: boots without Web Locks fall back');
    assert.ok(lockFn.includes("'pl-prev-store'"), 'one shared lock name across every RMW site');
  });

  // ── #847: multi-tab presence pure cores ───────────────────────────────────────
  test('updatePeers — folds open/here/close into the peers map; malformed messages are inert (#847)', () => {
    let m = c.updatePeers({}, { type: 'open', tab: 'a', docId: 'd1' }, 1000);
    assert.deepEqual(host(m), { a: { docId: 'd1', at: 1000 } });
    m = c.updatePeers(m, { type: 'here', tab: 'b', docId: 'd2' }, 2000);
    assert.deepEqual(host(m), { a: { docId: 'd1', at: 1000 }, b: { docId: 'd2', at: 2000 } });
    m = c.updatePeers(m, { type: 'here', tab: 'a', docId: 'd3' }, 3000);
    assert.equal(m.a.docId, 'd3', 'a peer that switched docs is replaced, never duplicated');
    m = c.updatePeers(m, { type: 'close', tab: 'b' }, 4000);
    assert.equal('b' in m, false, 'close drops the peer');
    // malformed / unknown → the map is returned unchanged, never a throw
    const before = m;
    assert.equal(c.updatePeers(before, null, 5000), before);
    assert.equal(c.updatePeers(before, { type: 'open', tab: '', docId: 'x' }, 5000), before, 'no tab id → inert');
    assert.equal(c.updatePeers(before, { type: 'open', tab: 'z', docId: '' }, 5000), before, 'no docId → inert');
    assert.equal(c.updatePeers(before, { type: 'weird', tab: 'z', docId: 'x' }, 5000), before, 'unknown type → inert');
    assert.deepEqual(host(c.updatePeers(null, { type: 'open', tab: 'a', docId: 'd' }, 1)),
      { a: { docId: 'd', at: 1 } }, 'a null map is tolerated');
  });

  test('peerHoldsDoc — presence needs a fresh same-doc peer; the TTL ages a crashed tab out (#847)', () => {
    const peers = { a: { docId: 'd1', at: 1000 } };
    assert.equal(c.peerHoldsDoc(peers, 'd1', 6000, 90000), true, 'fresh same-doc peer → present');
    assert.equal(c.peerHoldsDoc(peers, 'd2', 6000, 90000), false, 'a peer on a different doc is not presence');
    assert.equal(c.peerHoldsDoc(peers, 'd1', 91001, 90000), false, 'stale beyond the TTL → aged out (a crashed tab cannot pin prompts forever)');
    assert.equal(c.peerHoldsDoc(peers, '', 2000, 90000), false, 'no docId → never present');
    assert.equal(c.peerHoldsDoc(null, 'd1', 2000, 90000), false, 'no peers map → never present');
  });

  // ── #844: shared io-card guard rails (src pins — the harness is DOM, pinned by wiring) ──
  test('#844 — background dialogs defer, wedge flags are finally-cleared, promise dialogs are supersede-safe (src pins)', () => {
    const hec = fnBody(_src, 'handleExternalChange');
    assert.match(hec, /withBgDialog\(\(\) =>[^\n]*openReconcileDialog\(/,
      'the reconcile prompt routes through the background-dialog queue, never wiping a user dialog');
    assert.ok(hec.includes("current() ? openReconcileDialog"),
      'a doc swap during the deferral voids the prompt (never asks about a file no longer open)');
    assert.match(hec, /finally\s*\{\s*_wsReconciling = false;/,
      '_wsReconciling is cleared in a finally (stuck true = folder auto-write silently dead)');
    const dup = fnBody(_src, 'reconcileDuplicateDocIds');
    assert.ok(dup.includes('withBgDialog(() => connected() ? openDupDocIdDialog('),
      'the dup-id prompt routes through the background-dialog queue');
    assert.match(dup, /finally\s*\{\s*_dupReconcileRunning = false;/,
      '_dupReconcileRunning is cleared in a finally');
    const q = fnBody(_src, 'withBgDialog');
    assert.ok(q.includes('while (ioCardBusy())'), 'a background open WAITS for a free card (defer + retry)');
    for (const name of ['openConfirmDialog', 'openReconcileDialog', 'openDupDocIdDialog']) {
      const fn = fnBody(_src, name);
      assert.ok(fn.includes('registerIoPending({ owner: finish'), name + ' registers for supersession dismissal');
      assert.ok(fn.includes('if (done) return; done = true;'), name + ' finish is idempotent');
      assert.ok(!fn.includes("ioBack.addEventListener('keydown'"), name + ' leaves the keyboard to the shell');
      assert.ok(fn.includes('if (_ioPending && _ioPending.owner === finish) _ioPending = null;'), name + ' releases its own pending choice');
    }
    assert.ok(_src.includes("if (e.key === 'Enter' && _ioPending?.enter && _ioPending.alive())"), 'only a mounted choice can take Enter');
  });

  test('#845 — dismissing the reconcile prompt defers; it never picks the destructive overwrite (src pins)', () => {
    const dlg = fnBody(_src, 'openReconcileDialog');
    assert.ok(dlg.includes("dialogSession.open(() => finish('later'));"), 'Escape/backdrop resolve later, not mine');
    assert.deepEqual([...dlg.matchAll(/addChoice\('(\w+)', '([^']+)', '([^']+)'/g)].map(m => m.slice(1)), [
      ['copy', 'io-btn primary', 'Save mine as a copy'],
      ['theirs', 'io-btn', 'Load the disk version'],
      ['mine', 'io-btn danger', 'Keep my version'],
    ], 'the choice that keeps both versions leads, and the overwrite is last');
    assert.ok(dlg.includes("dismiss: () => finish('later', true)"), 'a superseded prompt also resolves later');
    assert.ok(dlg.includes('press Escape to decide later'), 'the dialog copy states what dismissal does (P4)');
    const hec = fnBody(_src, 'handleExternalChange');
    assert.match(hec, /if \(choice === 'later'\) \{\s*_wsPromptSnooze = Date\.now\(\) \+ WS_PROMPT_SNOOZE_MS;\s*flashHint\([^)]+\);\s*return;/);
    assert.match(hec, /if \(choice !== 'mine'\) return;\s*\} catch/);
    assert.match(hec, /return await writeCurrentWorkspaceFile\(\{ explicit: true, overwriteText \}\)/);
    assert.ok(hec.includes('Date.now() < _wsPromptSnooze'), 'a snoozed prompt is not re-asked on the next tick');
  });

  test('#847 — presence suppresses the silent reload; announces ride the doc-swap chokepoint (src pins)', () => {
    const hec = fnBody(_src, 'handleExternalChange');
    const suppress = hec.indexOf('peerHasSameDoc()');
    const reload = hec.indexOf('adoptDoc(incoming,');
    assert.ok(suppress !== -1, 'the presence check exists');
    assert.ok(reload !== -1 && suppress < reload, 'the presence check runs BEFORE the silent-reload branch');
    const adopt = fnBody(_src, 'adoptDoc');
    assert.ok(adopt.includes("plAnnounce('open')"), 'every runtime doc swap announces which doc this tab holds');
    assert.ok(_src.includes("window.addEventListener('pagehide', () => plAnnounce('close'))"), 'presence clears on tab close');
    assert.ok(_src.includes("new BroadcastChannel('pointliner')"), 'the presence channel exists');
    assert.ok(_src.includes("typeof BroadcastChannel === 'undefined'"), 'feature-detected: inert where BroadcastChannel is absent');
  });
}
