import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collectScoped } from '../../src/core/aggregation-scope.mjs';
import { findSkippedChildTerm } from '../../src/core/aggregation-skips.mjs';

const cost = { prop: 'Cost', depth: 1 };
const child = val => ({ props: [{ key: ' cost ', val }] });

test('only local scopes walk rows; the first skipped term wins in expression order', () => {
  const excluded = ['search', 'folder', 'document', 'self'].map(scopeLabel => ({ ...cost, scopeLabel }));
  const explicit = { ...cost, scopeLabel: 'children' };
  const node = { children: [child('12o')] };
  const find = terms => findSkippedChildTerm(node, terms, collectScoped, () => null);
  assert.equal(findSkippedChildTerm(node, excluded, assert.fail, assert.fail), null);
  assert.equal(find([...excluded, explicit, cost]), explicit);
  assert.equal(find([cost, explicit]), cost);
});

test('missing and blank first matches never request conversion', () => {
  const duplicate = child('  ');
  duplicate.props.push({ key: 'Cost', val: 'bad' });
  const node = { children: [{}, { props: [{ key: 'other', val: 'bad' }] }, duplicate] };
  assert.equal(findSkippedChildTerm(node, [cost], collectScoped, assert.fail), null);
});

test('conversion decides validity, including zero and date-shaped values', () => {
  const zero = child('0'), date = child('2026-01-01');
  const values = new Map([[zero, 0], [date, 20454]]);
  const calls = [];
  const result = findSkippedChildTerm({ children: [zero, date] }, [cost], collectScoped, (row, prop) => {
    calls.push([row, prop]);
    return values.get(row);
  });
  assert.equal(result, null);
  assert.deepEqual(calls, [[zero, 'Cost'], [date, 'Cost']]);
});

test('an unlabeled deeper scope can skip a value outside direct children', () => {
  const node = { children: [{ children: [child('bad')] }] };
  const deep = { ...cost, depth: 2 };
  assert.equal(findSkippedChildTerm(node, [cost, deep], collectScoped, () => null), deep);
});
