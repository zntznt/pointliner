import assert from 'node:assert/strict';

export function registerWorkspaceNavigationTests({ test, c, host }) {
  // ── workspace folder (Phase 1, step 3) ───────────────────────────────────────
  // Pure cores only — the directory picker, IndexedDB persistence, and re-permission
  // flow are browser-side and verified manually (see the PR's manual checklist).

  test('workspaceAffordance: capability gate wins, then connected > pending > connect', () => {
    // gate first — !hasWorkspace → 'invite' (show informational row), even if connected/pending claim true
    assert.equal(c.workspaceAffordance({ hasWorkspace: false, connected: false, pending: false }), 'invite');
    assert.equal(c.workspaceAffordance({ hasWorkspace: false, connected: true, pending: true, backed: true }), 'invite');
    // connected + folder-backed beats a stale pending handle
    assert.equal(c.workspaceAffordance({ hasWorkspace: true, connected: true, pending: false, backed: true }), 'connected');
    assert.equal(c.workspaceAffordance({ hasWorkspace: true, connected: true, pending: true, backed: true }), 'connected');
    // a rehydrated-but-unpermissioned handle offers reconnect
    assert.equal(c.workspaceAffordance({ hasWorkspace: true, connected: false, pending: true }), 'reconnect');
    // nothing stored → offer to connect
    assert.equal(c.workspaceAffordance({ hasWorkspace: true, connected: false, pending: false }), 'connect');
  });

  test('workspaceAffordance: connected but not folder-backed → detached (Finding 8)', () => {
    // folder connected, current doc NOT in it (e.g. an external file was opened)
    assert.equal(c.workspaceAffordance({ hasWorkspace: true, connected: true, pending: false, backed: false }), 'connected-detached');
    assert.equal(c.workspaceAffordance({ hasWorkspace: true, connected: true, pending: true,  backed: false }), 'connected-detached');
    // backed flips it back to the plain connected state
    assert.equal(c.workspaceAffordance({ hasWorkspace: true, connected: true, pending: false, backed: true }), 'connected');
  });

  test('uniqueWorkspaceName: returns the base when free', () => {
    assert.equal(c.uniqueWorkspaceName([], 'outline.opml'), 'outline.opml');
    assert.equal(c.uniqueWorkspaceName(['other.opml'], 'outline.opml'), 'outline.opml');
  });

  test('uniqueWorkspaceName: inserts -2, -3, … before .opml on collision', () => {
    assert.equal(c.uniqueWorkspaceName(['outline.opml'], 'outline.opml'), 'outline-2.opml');
    assert.equal(c.uniqueWorkspaceName(['outline.opml', 'outline-2.opml'], 'outline.opml'), 'outline-3.opml');
    // a Set works as the existing-collection too
    assert.equal(c.uniqueWorkspaceName(new Set(['outline.opml']), 'outline.opml'), 'outline-2.opml');
  });

  test('uniqueWorkspaceName: case-insensitive collision detection', () => {
    assert.equal(c.uniqueWorkspaceName(['OUTLINE.OPML'], 'outline.opml'), 'outline-2.opml');
    assert.equal(c.uniqueWorkspaceName(['Notes.opml'], 'notes.opml'), 'notes-2.opml');
  });

  test('workspaceDocList: keeps only .opml, de-dupes, sorts case-insensitive', () => {
    assert.deepEqual(
      host(c.workspaceDocList(['b.opml', 'a.opml', 'readme.txt', 'C.OPML'])),
      ['a.opml', 'b.opml', 'C.OPML']
    );
    // de-dupe is case-insensitive, first spelling wins
    assert.deepEqual(host(c.workspaceDocList(['Doc.opml', 'doc.opml'])), ['Doc.opml']);
    // non-opml and empties filtered; empty input → []
    assert.deepEqual(host(c.workspaceDocList(['notes.md', 'x.opml'])), ['x.opml']);
    assert.deepEqual(host(c.workspaceDocList([])), []);
    assert.deepEqual(host(c.workspaceDocList(undefined)), []);
  });

  // ── document tabs: the pure list state machine (add / close / cycle) ──────────
  test('tabAdd: appends a new file, dedupes an already-open one', () => {
    assert.deepEqual(host(c.tabAdd([], 'a.opml')), ['a.opml']);
    assert.deepEqual(host(c.tabAdd(['a.opml'], 'b.opml')), ['a.opml', 'b.opml']);
    assert.deepEqual(host(c.tabAdd(['a.opml', 'b.opml'], 'a.opml')), ['a.opml', 'b.opml']); // already open → no dup
    assert.deepEqual(host(c.tabAdd(['a.opml'], '')), ['a.opml']);     // empty name is a no-op
  });
  test('tabClose: closing a BACKGROUND tab removes it, no switch', () => {
    const r = c.tabClose(['a.opml', 'b.opml', 'c.opml'], 'b.opml', 'a.opml');
    assert.deepEqual(host(r.tabs), ['a.opml', 'c.opml']);
    assert.equal(r.nextActive, null);   // active tab untouched → no switch
  });
  test('tabClose: closing the ACTIVE tab switches to the neighbor at that slot', () => {
    // close the active middle tab → the tab that slides into its index becomes active
    const r = c.tabClose(['a.opml', 'b.opml', 'c.opml'], 'b.opml', 'b.opml');
    assert.deepEqual(host(r.tabs), ['a.opml', 'c.opml']);
    assert.equal(r.nextActive, 'c.opml');
    // close the active LAST tab → falls back to the new last tab
    const r2 = c.tabClose(['a.opml', 'b.opml'], 'b.opml', 'b.opml');
    assert.deepEqual(host(r2.tabs), ['a.opml']);
    assert.equal(r2.nextActive, 'a.opml');
  });
  test('tabClose: closing the only tab leaves an empty strip, no switch target', () => {
    const r = c.tabClose(['a.opml'], 'a.opml', 'a.opml');
    assert.deepEqual(host(r.tabs), []);
    assert.equal(r.nextActive, null);
  });
  test('tabClose: closing a file that is not open is a no-op', () => {
    const r = c.tabClose(['a.opml'], 'z.opml', 'a.opml');
    assert.deepEqual(host(r.tabs), ['a.opml']);
    assert.equal(r.nextActive, null);
  });
  test('tabCycle: next/prev wrap; <2 tabs → null', () => {
    const t = ['a.opml', 'b.opml', 'c.opml'];
    assert.equal(c.tabCycle(t, 'a.opml', 1), 'b.opml');
    assert.equal(c.tabCycle(t, 'c.opml', 1), 'a.opml');   // wrap forward
    assert.equal(c.tabCycle(t, 'a.opml', -1), 'c.opml');  // wrap back
    assert.equal(c.tabCycle(['only.opml'], 'only.opml', 1), null);  // nothing to cycle to
    assert.equal(c.tabCycle([], 'x', 1), null);
    assert.equal(c.tabCycle(t, 'gone.opml', 1), 'a.opml'); // active not in list → first
  });

  test('firstLineTitle: first point\'s display text, first line, markdown-stripped', () => {
    const root = c.mkRoot();
    root.children.push(c.mkNode('**Project** Plan\nsecond line ignored'));
    assert.equal(c.firstLineTitle(root), 'Project Plan');
    // empty / missing first point → empty string (the workspaceFileName fallback then kicks in)
    assert.equal(c.firstLineTitle(c.mkRoot()), '');
    assert.equal(c.firstLineTitle({ children: [] }), '');
    assert.equal(c.firstLineTitle({}), '');
  });

  test('workspaceFileName: keeps a real current name, normalizes to a single .opml suffix', () => {
    const r = c.mkRoot();
    assert.equal(c.workspaceFileName(r, 'notes.opml'), 'notes.opml');   // no double suffix
    assert.equal(c.workspaceFileName(r, 'notes'), 'notes.opml');        // adds the suffix
    assert.equal(c.workspaceFileName(r, 'NOTES.OPML'), 'NOTES.opml');   // case-insensitive strip + normalize
  });

  test('workspaceFileName: derives from the title when unsaved, falls back to outline', () => {
    const titled = c.mkRoot(); titled.children.push(c.mkNode('My Campaign'));
    assert.equal(c.workspaceFileName(titled, 'unsaved'), 'My Campaign.opml');
    assert.equal(c.workspaceFileName(c.mkRoot(), 'unsaved'), 'outline.opml'); // empty document
    assert.equal(c.workspaceFileName(c.mkRoot(), ''), 'outline.opml');        // falsy current name
  });

  test('workspaceFileName: sanitizes path separators and reserved characters', () => {
    const r = c.mkRoot();
    assert.equal(c.workspaceFileName(r, 'a/b\\c'), 'a b c.opml');  // separators → space (never a nested path)
    assert.equal(c.workspaceFileName(r, 'a:b*c?'), 'abc.opml');    // reserved chars dropped
    const odd = c.mkRoot(); odd.children.push(c.mkNode('///'));    // a title that sanitizes to nothing
    assert.equal(c.workspaceFileName(odd, 'unsaved'), 'outline.opml');
  });

  // ── #839: connect-collision guard cores (connect must never overwrite a folder file) ──
  test('docIsBlank: a fresh doc is blank; any text, note, props, or doc config is not (#839)', () => {
    const blank = c.mkRoot(); blank.children.push(c.mkNode(''));
    assert.equal(c.docIsBlank(blank), true, 'the fresh-boot doc (one empty point) is blank');
    const ws = c.mkRoot(); ws.children.push(c.mkNode('   \n  '));
    assert.equal(c.docIsBlank(ws), true, 'whitespace-only text is still blank');
    assert.equal(c.docIsBlank(null), true);
    const texted = c.mkRoot(); texted.children.push(c.mkNode('real content'));
    assert.equal(c.docIsBlank(texted), false);
    const nested = c.mkRoot(); const p = c.mkNode(''); p.children.push(c.mkNode('deep')); nested.children.push(p);
    assert.equal(c.docIsBlank(nested), false, 'text anywhere in the tree counts');
    const noted = c.mkRoot(); const n = c.mkNode(''); n.note = 'a note'; noted.children.push(n);
    assert.equal(c.docIsBlank(noted), false, 'a per-point note counts');
    const propped = c.mkRoot(); const q = c.mkNode(''); q.props = [{ key: 'due', val: '2026-01-01' }]; propped.children.push(q);
    assert.equal(c.docIsBlank(propped), false, 'a property counts');
    const templated = c.mkRoot(); templated.templates = [{ name: 't', node: {} }];
    assert.equal(c.docIsBlank(templated), false, 'doc-level templates count');
    const saved = c.mkRoot(); saved.savedSearches = ['#tag'];
    assert.equal(c.docIsBlank(saved), false, 'saved searches count');
    const packed = c.mkRoot(); packed.plugins = [{ id: 'p1' }];
    assert.equal(c.docIsBlank(packed), false, 'data packs count');
  });

  test('connectWriteDecision: free name creates; taken + blank adopts; taken + content uniquifies (#839)', () => {
    assert.deepEqual(host(c.connectWriteDecision({ existing: [], name: 'outline.opml', blank: true })),
      { action: 'create', name: 'outline.opml' });
    assert.deepEqual(host(c.connectWriteDecision({ existing: ['other.opml'], name: 'outline.opml', blank: false })),
      { action: 'create', name: 'outline.opml' });
    // THE #839 kill case: blank doc + the folder already holds outline.opml → open it, write nothing
    assert.deepEqual(host(c.connectWriteDecision({ existing: ['outline.opml'], name: 'outline.opml', blank: true })),
      { action: 'adopt', name: 'outline.opml' });
    // real content + collision → collision-safe name; the existing file is never the target
    assert.deepEqual(host(c.connectWriteDecision({ existing: ['outline.opml'], name: 'outline.opml', blank: false })),
      { action: 'create', name: 'outline-2.opml' });
    // case-insensitive, like the rest of the filename layer
    assert.deepEqual(host(c.connectWriteDecision({ existing: ['OUTLINE.OPML'], name: 'outline.opml', blank: true })),
      { action: 'adopt', name: 'outline.opml' });
    assert.deepEqual(host(c.connectWriteDecision({ existing: undefined, name: 'x.opml', blank: true })),
      { action: 'create', name: 'x.opml' });
  });
}
