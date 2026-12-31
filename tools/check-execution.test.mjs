import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { anchoredRecord, scopeAnchor, validateAnchor, checkEvidence, compareScope, parseRecord, pending, preflight } from './check-execution.mjs';

const base = {
  id: 'sample', issue: 1, pr: 42, branch: 'fix/sample', base: 'a'.repeat(40),
  objective: 'Preserve results', exclusions: ['No new UI'], blockers: [], reviews: ['logic', 'storage'],
  next: 'Test persistence',
  items: [
    { id: 'A', owner: 'writer', requires: [], accept: 'Keeps precision', evidence: ['a.mjs: exact'] },
    { id: 'B', owner: 'editor', requires: ['A'], accept: 'Reopens', evidence: [] }
  ]
};
const parse = r => parseRecord('```json\n' + JSON.stringify(r) + '\n```', r.id);
const complete = structuredClone(base);
complete.items[1].evidence.push('b.mjs: reloaded');
const live = {
  number: 42, state: 'OPEN', isDraft: false, baseRefName: 'main', headRefName: base.branch,
  headRefOid: 'b'.repeat(40), mergeStateStatus: 'CLEAN',
  statusCheckRollup: ['node-tests', 'drift-guards', 'mutation', 'browser-smoke', 'mutation-browser']
    .map(name => ({ name, status: 'COMPLETED', conclusion: 'SUCCESS' }))
};
const receipts = base.reviews.map(role => ({
  role, reviewer: role + '-reader', evidence: 'verified saved value', head: live.headRefOid, base: base.base, verdict: 'pass'
}));

test('the actual pilot cannot ship precision alone, even with passing CI', () => {
  const file = new URL('../guidance/execution/math-engine.md', import.meta.url);
  const pilot = parseRecord(readFileSync(file, 'utf8'), 'math-engine');
  for (const i of pilot.items) if (i.id !== 'P') i.evidence = [];
  assert.deepEqual(pending(pilot).filter(id => /^[A-E]$/.test(id)).sort(), ['A', 'B', 'C', 'D', 'E']);
  assert.throws(() => preflight(pilot, { ...live, number: pilot.pr, headRefName: pilot.branch }, receipts, base.base), /unfinished/);
});

test('progress can be partial without blocking an unrelated fix', () => {
  compareScope([base], [parse(base)], 10);
  assert.throws(() => compareScope([base], [complete], 10), /progress belongs/);
  assert.throws(() => compareScope([base], [base], 42), /unfinished/);
  compareScope([base], [parse(complete)], 42);
  checkEvidence(complete, new Set(['a.mjs', 'b.mjs']));
  assert.throws(() => checkEvidence(complete, new Set(['a.mjs'])), /tracked file/);
});

test('dropping a record, shrinking scope or changing acceptance cannot produce a pass', () => {
  assert.throws(() => compareScope([base], [], 42), /removed/);
  for (const alter of [r => r.items.pop(), r => r.items[0].accept = 'Different', r => r.reviews.pop()]) {
    const r = structuredClone(complete);
    alter(r);
    assert.throws(() => compareScope([base], [r], 42), /scope changed/);
  }
});

test('reject ambiguous records, invalid dependencies and missing owners', () => {
  assert.throws(() => parseRecord('', 'sample'), /JSON block/);
  for (const alter of [
    r => r.items[0].requires.push('B'), r => r.items[1].requires.push('unknown'),
    r => r.items[0].evidence.pop(), r => r.items[1].id = 'A', r => r.items[0].owner = '',
    r => r.next = 'TBD', r => r.status = 'complete'
  ]) {
    const r = structuredClone(complete);
    alter(r);
    assert.throws(() => parse(r));
  }
});

test('release requires clean current checks and separate, current reviews', () => {
  preflight(complete, live, receipts, base.base);
  assert.throws(() => preflight(complete, live, receipts, 'd'.repeat(40)), /stale/);
  assert.throws(() => preflight({ ...complete, blockers: ['open finding'] }, live, receipts, base.base), /unfinished/);
  for (const change of [{ headRefOid: 'c'.repeat(40) }, { state: 'MERGED' }, { isDraft: true },
    { statusCheckRollup: live.statusCheckRollup.slice(0, -1) },
    { statusCheckRollup: [...live.statusCheckRollup, { name: 'extra', status: 'QUEUED' }] },
    { statusCheckRollup: [...live.statusCheckRollup, { name: 'extra', status: 'COMPLETED', conclusion: 'FAILURE' }] }]) {
    assert.throws(() => preflight(complete, { ...live, ...change }, receipts, base.base));
  }
  for (const review of [[], receipts.slice(1), ...[{ reviewer: 'writer' }, { reviewer: receipts[1].reviewer },
    { verdict: 'fail' }, { evidence: '' }].map(diff => [{ ...receipts[0], ...diff }, receipts[1]])]) {
    assert.throws(() => preflight(complete, live, review, base.base));
  }
});

test('one unedited owner pin binds planning scope to the PR and branch', () => {
  const pin = { author_association: 'OWNER', created_at: 't1', updated_at: 't1',
    body: 'Pointliner scope: sample #42 ' + 'c'.repeat(40) + '\n\nScope review passed.' };
  const anchor = scopeAnchor([pin], 42);
  assert.deepEqual(anchor, { id: 'sample', sha: 'c'.repeat(40) });
  assert.equal(scopeAnchor([], 42), null);
  assert.equal(scopeAnchor([{ ...pin, author_association: 'CONTRIBUTOR' }], 42), null);
  assert.throws(() => scopeAnchor([pin, pin], 42), /ambiguous/);
  assert.throws(() => scopeAnchor([{ ...pin, updated_at: 't2' }], 42), /edited/);
  assert.throws(() => scopeAnchor([pin], 43), /foreign/);
  assert.equal(anchoredRecord([], [], null), null);
  assert.throws(() => anchoredRecord([], [complete], null), /missing external/);
  assert.throws(() => anchoredRecord([], [], anchor), /missing or unexpected/);
  assert.throws(() => anchoredRecord([base], [complete], anchor), /cannot be replaced/);
  assert.equal(anchoredRecord([], [complete], anchor), complete);
  const plan = structuredClone(base);
  plan.items[0].evidence = [];
  const files = ['guidance/execution/sample.md', 'guidance/plans/sample.md', 'guidance/execution.md'];
  validateAnchor(anchor, plan, 42, plan.branch, files);
  assert.throws(() => validateAnchor(anchor, plan, 42, 'other', files), /match/);
  assert.throws(() => validateAnchor(anchor, complete, 42, plan.branch, files), /evidence/);
  assert.throws(() => validateAnchor(anchor, plan, 42, plan.branch, [...files, 'index.html']), /documentation/);
});

test('preflight recognizes only the successful dependency ratchet commit status', () => {
  const accepted = { __typename: 'StatusContext', context: 'dependency-ratchet', state: 'SUCCESS' };
  const verify = patch => preflight(complete, { ...live,
    statusCheckRollup: [...live.statusCheckRollup, { ...accepted, ...patch }] }, receipts, base.base);
  verify({});
  for (const patch of [{ state: 'FAILURE' }, { state: 'PENDING' }, { context: 'other' }])
    assert.throws(() => verify(patch));
});
