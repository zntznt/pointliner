import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveVariableDefinitions } from '../../src/core/variable-resolution.mjs';

const dict = entries => Object.assign(Object.create(null), entries);
const makeScope = (has, get) => ({ has, get });
function run(defs, { picks, props, prev, changed, calls = [] } = {}) {
  function evaluate(expr, { has, get }) {
    calls.push(expr);
    let total = 0;
    for (const term of expr.split('+')) {
      if (/^\d+$/.test(term)) total += Number(term);
      else if (has(term)) total += get(term);
      else return null;
    }
    return total;
  }
  return resolveVariableDefinitions(dict(defs), dict(picks), Object.keys(defs), dict(props),
    prev, changed, evaluate, makeScope);
}

function replay(defs, prev, changed, expectedCalls) {
  const calls = [];
  const next = run(defs, { prev, changed, calls });
  const fresh = run(defs);
  assert.deepEqual(calls, expectedCalls);
  assert.equal(next.rev, prev.rev);
  for (const key of ['resolved', 'memo', 'deps']) {
    assert.deepEqual(Object.keys(next[key]), Object.keys(fresh[key]));
    assert.deepEqual(next[key], fresh[key]);
  }
  assert.deepEqual([...next.cycles], [...fresh.cycles]);
  return next;
}

test('missing reads invalidate a forward diamond; replay preserves repeated read order', () => {
  const defs = { sum: 'left+right+left', left: 'base+1', right: 'base+2', other: '8' };
  const first = run(defs);
  assert.deepEqual(first.deps.left, { seen: ['base'], gets: [] });
  assert.deepEqual([...first.rev.base], ['left', 'right']);
  assert.deepEqual(first.memo, dict({ left: undefined, right: undefined, sum: undefined, other: 8 }));
  assert.deepEqual(first.resolved, dict({ other: 8 }));
  defs.base = '3';
  const next = replay(defs, first, ['base'], ['left+right+left', 'base+1', '3', 'base+2']);
  assert.deepEqual(Object.keys(next.resolved), ['base', 'left', 'right', 'sum', 'other']);
  assert.equal(next.resolved.sum, 13);
  assert.deepEqual(next.deps.sum, {
    seen: ['left', 'left', 'right', 'right', 'left', 'left'], gets: ['left', 'right', 'left'],
  });
  defs.other = '9';
  replay(defs, next, ['other'], ['9']);
});

test('replay flags only active loop members and retains old reverse edges after replacement', () => {
  const defs = { reader: 'a', a: 'b', b: 'a', self: 'self' };
  const first = run(defs);
  assert.deepEqual([...first.cycles], ['a', 'b', 'self']);
  assert.deepEqual(first.resolved, dict());
  defs.other = '5';
  const same = replay(defs, first, ['other'], ['5']);
  defs.b = '4';
  const fixed = replay(defs, same, ['b'], ['a', 'b', '4']);
  assert.deepEqual([...fixed.cycles], ['self']);
  assert.equal(fixed.resolved.reader, 4);
  assert.ok(fixed.rev.a.has('b'));
});

test('properties shadow case-insensitive names without creating dependencies', () => {
  const result = run({ total: 'Price+Constructor', price: '9', constructor: '3' },
    { props: { total: dict({ price: 0 }) } });
  for (const key of ['resolved', 'memo', 'deps', 'rev']) assert.equal(Object.getPrototypeOf(result[key]), null);
  assert.equal(result.resolved.total, 3);
  assert.deepEqual(result.deps.total, { seen: ['constructor', 'constructor'], gets: ['constructor'] });
  assert.deepEqual([...result.rev.constructor], ['total']);
  assert.ok(!('price' in result.rev));
});

test('frozen picks bypass evaluation on fresh and incremental passes; only finite nonblank numbers convert', () => {
  const picks = { roll: ' 02 ', text: 'blue', blank: ' ', inf: 'Infinity' };
  const defs = { total: 'roll+1', roll: 'dice', text: 'pick', blank: 'pick', inf: 'pick' };
  const calls = [];
  const prev = run(defs, { picks, calls });
  const next = run(defs, { picks, calls, prev, changed: ['roll'] });
  assert.deepEqual(calls, ['roll+1', 'roll+1']);
  assert.deepEqual(prev.resolved, dict({ ...picks, roll: 2, total: 3 }));
  assert.deepEqual(next.resolved, prev.resolved);
});
