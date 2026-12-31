import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkRoot, uid, ensureDocId, mkNode } from '../../src/core/document-factories.mjs';

test('root and point IDs use the same draw, separate from lazy document identity', t => {
  const random = t.mock.method(Math, 'random', () => 0.5);
  const root = mkRoot();
  assert.equal(root.id, 'i');
  assert.equal(mkNode().id, 'i');
  assert.equal(uid(), 'i');
  assert.equal(root.docId, null);
  assert.equal(ensureDocId(root, () => 'portable'), 'portable');
  assert.equal(ensureDocId(root), 'portable');
  assert.equal(root.docId, 'portable');
  assert.equal(random.mock.callCount(), 3);
  assert.equal(ensureDocId(mkRoot()), 'i');
  assert.equal(random.mock.callCount(), 5);
});

test('root settings and point sidecars start fresh on every call', () => {
  const root = mkRoot(), point = mkNode('# literal', 'para');
  root.children.push(point);
  root.appearance.tags.red = 'warm';
  root.journal.targetId = point.id;
  point.props.push({ key: 'a', val: '1' });
  point.dice.push({});
  assert.equal(point.text, '# literal');
  assert.equal(point.type, 'para');
  const { id: rootId, ...freshRoot } = mkRoot();
  const { id: pointId, ...freshPoint } = mkNode();
  const common = {
    text: '', note: '', type: 'ul', children: [], checked: false, collapsed: false,
    footnotes: [], dice: [], markov: [], math: [], vars: [], grammar: [], est: [],
  };
  assert.deepEqual(freshPoint, { ...common, folded: false, seq: [], props: [], query: [], baseRows: null });
  assert.deepEqual(freshRoot, {
    ...common, savedSearches: [], templates: [], inboxes: [], plugins: [], docId: null, seed: null,
    journal: { mode: 'append', targetId: null }, rollLog: { on: false, targetId: null },
    appearance: { tags: {}, props: {} }, calendar: null, calendars: {}, gamelog: null, allowWebImages: false,
  });
});
