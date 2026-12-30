import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  decodeBootCopy, recoveryTreeIssue, serializeRecovery, recoveryView, decodeRestorePoint, parsePrevStore, rekeyPayloadDocId, evictPrevVersions, isForeignAutosave, inventoryLegacyRecovery, planRecoveryImports,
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

test('view migration preserves explicit choices and ignores invalid or unrelated fields', () => {
  const read = data => recoveryView(data, ['guided', 'standard', 'lean'], [{ id: 'blue' }]);
  assert.deepEqual(read({}), {});
  assert.deepEqual(read({ agendaBars: { calendar: true } }), { agendaView: 'month' });
  assert.deepEqual(read({ agendaView: 'bad', agendaBars: { timeline: true, calendar: true } }), { agendaView: 'timeline' });
  assert.deepEqual(read({ agendaView: '', agendaBars: { timeline: true } }), { agendaView: '' });
  assert.deepEqual(read({ showDone: 1, showNotes: 'true', verbosity: 'verbose', agendaSort: 'name',
    agendaShowRunning: null, agendaShowDone: 0, agendaOverdueOnly: {}, agendaFolderScope: 'yes',
    ganttNamesW: 0, accentId: 'missing', fullWidth: 1, fileName: 'a', root: {}, sameDocument: true }), {});
  for (const agendaView of ['week', 'month', 'timeline']) {
    const valid = { agendaView, showDone: false, verbosity: 'guided', agendaShowDone: false,
      forcedTheme: null, fullWidth: false, ganttNamesW: 80, accentId: 'blue' };
    assert.deepEqual(read(Object.freeze(valid)), valid);
  }
});

test('restore lookup checks document id and recomputes ownership instead of trusting stored flags', () => {
  const root = { docId: 'a' };
  const decode = (data, owner) => decodeRestorePoint({ prev: JSON.stringify(data), owner }, 'a', 'session');
  assert.equal(decodeRestorePoint({ prev: '{' }, 'a', 'session'), null);
  assert.equal(decode({}, 'session'), null);
  assert.equal(decode({ root: { docId: 'b' } }, 'session'), null);
  assert.equal(decode({ root, sameDocument: false }, 'session').sameDocument, true);
  for (const owner of [undefined, null, 'other'])
    assert.equal(decode({ root, sameDocument: true }, owner).sameDocument, false);
  for (const replacedDocId of [null, 'a', 'b'])
    assert.equal(decode({ root, replacedDocId }, 'session').sameDocument, false);
  assert.equal(decodeRestorePoint({ prev: JSON.stringify({ root }) }, 'a').sameDocument, false);
});

test('boot accepts untimed local copies but durable copies must be positive and at least as new', () => {
  const root = { children: [] };
  const raw = savedAt => JSON.stringify({ root, savedAt });
  assert.deepEqual(decodeBootCopy(raw()), { root });
  for (const bad of ['{', 'null', '{}', '{"root":null}']) assert.equal(decodeBootCopy(bad), null);
  for (const time of [undefined, null, -1, 0, '20']) assert.equal(decodeBootCopy(raw(time), 0), null);
  assert.equal(decodeBootCopy(raw(9), 10), null);
  for (const time of [10, 11]) assert.deepEqual(decodeBootCopy(raw(time), 10), { root, savedAt: time });
});

test('recovery rejects broken child lists separately from excessive depth', () => {
  const tree = { text: '', children: [{ text: 'a', children: [] }] };
  assert.equal(recoveryTreeIssue(tree, 2), null);
  assert.equal(recoveryTreeIssue(tree, 1), 'deep');
  for (const child of [null, {}, 42, { text: 'a', children: {} }, { text: 'a', children: 'abc' }, { type: 'h1', text: null, children: [] }])
    assert.equal(recoveryTreeIssue({ text: '', children: [child] }, 1000), 'corrupt');
});

test('#1923 inventory keeps divergent variants of one id, including a timestamp tie', () => {
  const snap = text => serializeRecovery({ docId: 'a', text, children: [] }, {}, 10);
  const a = snap('first'), b = snap('other');
  const sources = { local: a, opfs: b, previous: JSON.stringify({ a: { prev: a, owner: 'x' } }) };
  const run = () => inventoryLegacyRecovery(sources, 10);
  const inventory = run();
  assert.deepEqual(run(), inventory, 'the same bytes plan the same import after an interruption');
  assert.deepEqual(inventory.issues, []);
  assert.deepEqual(inventory.candidates.map(c => c.raw), [a, b]);
  assert.deepEqual(inventory.candidates[0].sources, [{ store: 'local' }, { store: 'previous', slot: 'a' }]);
  assert.deepEqual(inventoryLegacyRecovery({ local: null, opfs: null, previous: a }, 10).candidates[0].raw, a);
});

test('#1923 a missing or malformed source never hides the other recoverable copies', () => {
  const a = serializeRecovery({ docId: 'A', text: '', children: [] }, {}, 10);
  const displaced = rekeyPayloadDocId(a, 'root');
  const previous = JSON.stringify({ root: { prev: displaced }, B: { prev: a }, C: { prev: '{' } });
  const result = inventoryLegacyRecovery({ local: undefined, opfs: '{', previous }, 10);
  assert.deepEqual(result.candidates, [{ raw: displaced, docId: 'A', displaced: true, sources: [{ store: 'previous', slot: 'root' }] }]);
  assert.deepEqual(result.issues.map(r => r.reason), ['unavailable', 'corrupt', 'slot mismatch', 'corrupt']);
  const only = inventoryLegacyRecovery({ local: a, previous: 'bad' }, 10);
  const partial = inventoryLegacyRecovery({ local: null, opfs: null,
    previous: JSON.stringify({ root: { prev: null }, A: { prev: a } }) }, 10);
  assert.equal(partial.candidates[0].raw, a, 'a bad slot named root does not hide a healthy sibling');
  assert.equal(only.candidates[0].raw, a);
  assert.equal(only.issues[0].raw, undefined, 'no export offered for unavailable bytes');
  assert.equal(only.issues[1].raw, 'bad');
  assert.equal(result.issues[2].raw, a);
  assert.equal(result.issues[3].raw, '{');
  assert.deepEqual(only.issues.map(r => r.reason), ['unavailable', 'corrupt']);
});

test('#1923 dry-run migration skips only a verified source and exact payload', () => {
  const local = serializeRecovery({ docId: 'a', text: 'first', children: [] }, {}, 10);
  const other = serializeRecovery({ docId: 'a', text: 'second', children: [] }, {}, 10);
  const legacy = { local, opfs: local, previous: null };
  const scan = revisions => inventoryLegacyRecovery({ ...legacy, revisions }, 10);
  const initial = planRecoveryImports(scan([]));
  assert.equal(initial.blocked, false);
  assert.deepEqual(initial.copies.map(c => c.importedFrom.store), ['local', 'opfs']);
  const rev = { version: 2, revisionId: 'r', lineageId: 'l', parentRevisionId: null, ...initial.copies[0] };
  const record = (patch = {}, store = 'v2-local') => ({ store, slot: 'r', raw: JSON.stringify({ ...rev, ...patch }) });
  const after = scan([record()]);
  assert.equal(after.candidates.length, 1);
  assert.equal(after.candidates[0].sources.at(-1).kind, 'imported');
  assert.deepEqual(planRecoveryImports(after).copies, initial.copies.slice(1));
  assert.deepEqual(planRecoveryImports(scan([record({ payload: other })])), initial);
  const conflict = scan([record(), record({ payload: other }, 'v2-opfs')]);
  assert.equal(conflict.candidates.length, 2, 'a revision collision keeps both variants visible');
  assert.deepEqual(planRecoveryImports(conflict), { blocked: true, copies: [] });
  for (const bad of [{ raw: '{' }, record({ revisionId: 'other' }), record({ docId: 'b' }),
    record({ importedFrom: null }), record({ importedFrom: { store: 'previous', slot: 'b' } }), record({ parentRevisionId: 'r' }), record({ version: 3 })]) {
    const result = scan([bad]);
    assert.equal(result.issues.length, 1);
    assert.equal(result.issues[0].raw, bad.raw, 'preserve the whole rejected envelope for explicit export');
    assert.equal(planRecoveryImports(result).blocked, true);
  }
});
