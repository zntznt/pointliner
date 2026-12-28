import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  serializeRecovery, parsePrevStore, rekeyPayloadDocId, evictPrevVersions, isForeignAutosave,
} from '../../src/core/recovery.mjs';

test('recovery format admits only known view fields and explicit origin fields', () => {
  const root = { docId: 'a' };
  const view = { focusedId: 'p', showDone: false, folderKey: 'stale', savedAt: 5, fileModified: 8, extra: true };
  const shared = { root, focusedId: 'p', showDone: false, savedAt: 10 };
  assert.equal(serializeRecovery(root, view, 10), JSON.stringify({ ...shared, fileModified: 0 }));
  const origin = { standaloneKey: null, folderKey: 'dir/a', fileModified: 12 };
  assert.equal(serializeRecovery(root, view, 10, { ...origin, extra: true }), JSON.stringify({ ...shared, ...origin }));
});

test('legacy snapshots migrate once even when the document is named root', () => {
  const prev = serializeRecovery({ docId: 'root' }, {}, 10);
  const map = { root: { prev, at: 0 } };
  assert.deepEqual(parsePrevStore(prev), map);
  assert.deepEqual(parsePrevStore(JSON.stringify(map)), map);
  assert.deepEqual(parsePrevStore('{'), {});
});

test('only another document written since boot and not by this tab is foreign', () => {
  const prev = serializeRecovery({ docId: 'a' }, {}, 10);
  assert.equal(isForeignAutosave(prev, null, 'b', 9), true);
  assert.equal(isForeignAutosave(prev, prev, 'b', 9), false);
  assert.equal(isForeignAutosave(prev, null, 'a', 9), false);
  assert.equal(isForeignAutosave(prev, null, 'b', 10), false);
  assert.deepEqual(JSON.parse(rekeyPayloadDocId(prev, 'b')), {
    root: { docId: 'b' }, savedAt: 10, fileModified: 0, replacedDocId: 'a',
  });
});

test('strict eviction charges the owner and escaped text even for the newest entry', () => {
  const a = { prev: '"'.repeat(20), at: 2, owner: 'me' };
  const map = { b: { prev: 'old', at: 1 }, a };
  const cap = JSON.stringify(a.prev).length + 1 + 16 + a.owner.length + 11;
  assert.deepEqual(evictPrevVersions(map, 1), { a });
  assert.deepEqual(evictPrevVersions(map, 2, cap, true), { a });
  assert.deepEqual(evictPrevVersions(map, 2, cap - 1, true), {});
  assert.deepEqual(evictPrevVersions(map, 2, cap - 1), { a });
});
