import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseQBaseSort, qbaseNextSort, qbaseAriaSort, isQueryBase, qbaseSourceText, qbaseColList,
  qbaseFieldWritable, qbaseListScoped, qbaseMoveBlock, listMoveIndices, qbaseRowAfterDelete,
} from '../../src/core/query-base.mjs';

test('sort editor, header state and move warning use the same visible column', () => {
  const due = { field: 'deadline', name: 'Due date' };
  const cols = [null, { field: 'title' }, { field: ' ' }, due];
  assert.deepEqual(qbaseColList(cols), [cols[1], due]);
  const asc = qbaseNextSort(null, 1), desc = qbaseNextSort(asc, 1);
  assert.deepEqual(parseQBaseSort('deadline', cols), asc);
  assert.deepEqual(parseQBaseSort('DUE DATE desc', cols), desc);
  assert.equal(qbaseAriaSort(desc, 1), 'descending');
  assert.equal(qbaseAriaSort(desc, 0), null);
  assert.match(qbaseMoveBlock({ cols, sort: desc }), /Due date/);
  assert.equal(qbaseMoveBlock({ cols, sort: qbaseNextSort(desc, 1) }), null);
  assert.equal(parseQBaseSort('', cols), null);
  assert.equal(parseQBaseSort('unknown', cols), undefined);
});

test('list scope enables title editing, not computed cells', () => {
  const qbase = { scope: 'siblings', expr: '#ready' };
  assert.equal(isQueryBase({ type: 'base', qbase }), true);
  assert.equal(qbaseListScoped(qbase), true);
  assert.equal(qbaseSourceText(qbase, 'Inbox'), '#ready, in Inbox');
  assert.equal(qbaseFieldWritable('title', qbase.scope), true);
  assert.equal(qbaseFieldWritable('title', undefined), false);
  assert.equal(qbaseFieldWritable('=cost*2', qbase.scope), false);
});

test('row moves and deletion recovery use identities, not stale positions', () => {
  const ids = Object.freeze(['c', 'a', 'b']);
  assert.deepEqual(listMoveIndices(ids, 'b', 'c'), { from: 2, to: 0 });
  assert.equal(listMoveIndices(ids, 'missing', 'c'), null);
  assert.equal(listMoveIndices(ids, 'a', 'a'), null);
  assert.equal(qbaseRowAfterDelete(ids, 'a'), 'b');
  assert.equal(qbaseRowAfterDelete(ids, 'b'), 'a');
  assert.equal(qbaseRowAfterDelete(['b'], 'b'), null);
});
