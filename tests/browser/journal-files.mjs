import assert from 'node:assert/strict';

export function registerJournalFilesTests({ test, skip, fresh, swOrigin, bootIn, newTestContext }) {
  test('journal file: a refused switch never writes into the current point or clears the draft', { skip: skip() }, async () => {
    const pg = await fresh();
    const result = await pg.evaluate(async () => {
      const n = mkNode('Other document');
      root.children = [n]; buildIndex(root);
      root.journal = { mode: 'file' };
      docLocation.connect({});
      listWorkspaceNames = async () => [journalFileName(todayISO())];
      switchWorkspaceDoc = async () => false;
      openJournalStrip();
      journalDraft = 'Private note';
      const before = undoStack.length;
      await doJournalAdd();
      await new Promise(requestAnimationFrame);
      return [n.children.length, journalDraft, journalOpen, undoStack.length - before];
    });
    assert.deepEqual(result, [0, 'Private note', true, 0]);
    await pg.close();
  });

  test('journal file: a changed folder cannot receive a pending creation', { skip: skip() }, async () => {
    const pg = await fresh();
    const result = await pg.evaluate(async () => {
      root.journal = { mode: 'file' };
      docLocation.connect({});
      let writes = 0, switches = 0;
      listWorkspaceNames = async () => { docLocation.connect({}); return []; };
      safeWriteOpml = async () => { writes++; };
      switchWorkspaceDoc = async () => { switches++; return false; };
      refreshWorkspaceIndex = () => {};
      await openJournalEntry();
      return [writes, switches];
    });
    assert.deepEqual(result, [0, 0]);
    await pg.close();
  });

  test('journal file: a detached document with the day filename is not the journal', { skip: skip() }, async () => {
    const pg = await fresh();
    const result = await pg.evaluate(async () => {
      const n = mkNode('Detached');
      root.children = [n]; buildIndex(root);
      root.journal = { mode: 'file' };
      docLocation.connect({});
      docLocation.rename(journalFileName(todayISO()));
      listWorkspaceNames = async () => [docLocation.name];
      openJournalStrip();
      journalDraft = 'Keep';
      await doJournalAdd();
      await new Promise(requestAnimationFrame);
      return [n.children.length, journalDraft, journalOpen];
    });
    assert.deepEqual(result, [0, 'Keep', true]);
    await pg.close();
  });
}
