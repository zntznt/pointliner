import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveScopeDepth, collectScoped } from '../../src/core/aggregation-scope.mjs';

test('scope keywords ignore case and whitespace; positive decimal integers set a depth limit', () => {
  assert.equal(resolveScopeDepth(' SELF '), 0);
  assert.equal(resolveScopeDepth('Children'), 1);
  assert.equal(resolveScopeDepth(' subtree '), Infinity);
  assert.equal(resolveScopeDepth(' 0012 '), 12);
  assert.equal(resolveScopeDepth(2), 2);
});

test('invalid scopes return null rather than falling back to self or a partial number', () => {
  for (const token of [null, undefined, '', '  ', 'child', 0, '00', '-1', '+2', '1.5', '2x', '1e2', Infinity])
    assert.equal(resolveScopeDepth(token), null, String(token));
});

test('depth limits prune each branch while preserving preorder and original node identities', () => {
  const leaf = { id: 'leaf' };
  const middle = { id: 'middle', children: [leaf] };
  const first = { id: 'first', children: [middle] };
  const last = { id: 'last', children: [] };
  const root = { children: [first, last] };
  for (const [scope, expected] of [
    ['self', []],
    ['children', [first, last]],
    ['2', [first, middle, last]],
    ['subtree', [first, middle, leaf, last]],
  ]) {
    const actual = collectScoped(root, resolveScopeDepth(scope));
    assert.ok(!actual.includes(root), scope);
    assert.equal(actual.length, expected.length, scope);
    expected.forEach((node, i) => assert.equal(actual[i], node, scope));
  }
  assert.deepEqual(collectScoped(leaf, Infinity), []);
});
