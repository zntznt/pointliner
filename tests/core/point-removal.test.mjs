import { test } from 'node:test';
import assert from 'node:assert/strict';
import { firstPointField, removalMessage } from '../../src/core/point-removal.mjs';

test('removal names the first persisted field and discounts only disposable stamps', () => {
  const stamps = new Set(['created', 'edited']);
  const fields = ['note', 'props', 'colW', 'xattrs'];
  const n = { note: ' ', props: [{ key: 'Created' }, { key: ' edited ' }], colW: [null] };
  assert.equal(firstPointField(n, fields), 'props');
  assert.equal(firstPointField(n, fields, stamps), null);
  n.xattrs = { _future: '' };
  assert.equal(firstPointField(n, fields, stamps), 'xattrs');
  n.colW.push(0);
  assert.equal(firstPointField(n, fields, stamps), 'colW');
  n.props.push({ key: 'cost', val: '0' });
  assert.equal(firstPointField(n, fields, stamps), 'props');
  n.note = 'Check breakfast';
  assert.equal(firstPointField(n, fields, stamps), 'note');
  assert.equal(removalMessage(null), null);
  assert.equal(removalMessage('link'), 'Point kept. Change the links to this point first.');
});
