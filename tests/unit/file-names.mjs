import assert from 'node:assert/strict';

export function registerFileNamesTests({ test, c, host }) {
  // ── sync-safety: tmpWriteName (atomic-write temp filename) ────────────────────
  test('tmpWriteName — produces a hidden per-write .pltmp sibling, not a .opml (HARD-10)', () => {
    // WAVE-2 HARD-10: the temp name is now per-write-unique (a monotonic suffix) so two racing writers
    // on one file can't collide on a fixed temp. Shape: starts '.', ends '.pltmp', carries the base.
    const t1 = c.tmpWriteName('notes.opml');
    assert.match(t1, /^\.notes\.\d+\.pltmp$/, `hidden .pltmp sibling of the base, got "${t1}"`);
    assert.ok(!/\.opml$/i.test(t1), 'never ends in .opml (would be doc-listed)');
    assert.notEqual(c.tmpWriteName('notes.opml'), t1, 'each call is unique (no fixed-temp collision)');
    assert.match(c.tmpWriteName('Daily Log.opml'), /^\.Daily Log\.\d+\.pltmp$/);
  });
  // ── file-name display / normalize ────────────────────────────────────────────
  test('displayName — strips .opml and maps the unsaved sentinel', () => {
    assert.equal(c.displayName('notes.opml'), 'notes');
    assert.equal(c.displayName('Notes.OPML'), 'Notes');
    assert.equal(c.displayName('unsaved'), 'Untitled');
    assert.equal(c.displayName(''), 'Untitled');
    assert.equal(c.displayName('no-extension'), 'no-extension');
  });
  test('toFileName — sanitizes and ensures a single .opml', () => {
    assert.equal(c.toFileName('Project notes'), 'Project notes.opml');
    assert.equal(c.toFileName('already.opml'), 'already.opml');
    assert.equal(c.toFileName('  spaced  '), 'spaced.opml');
    assert.equal(c.toFileName(''), 'outline.opml');
    assert.equal(c.toFileName('a/b:c*?'), 'a-b-c--.opml');   // illegal path chars -> dashes
  });
  test('tmpWriteName — the temp name is NOT listed as a document', () => {
    // critical: a stray/interrupted temp must never appear in the workspace doc list
    const listed = host(c.workspaceDocList(['notes.opml', c.tmpWriteName('notes.opml')]));
    assert.deepEqual(listed, ['notes.opml']);
  });
}
