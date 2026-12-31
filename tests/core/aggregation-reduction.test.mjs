import assert from 'node:assert/strict';
import test from 'node:test';
import { reduceResolvedAgg, reduceResolvedColumn } from '../../src/core/aggregation-reduction.mjs';
import { snappedSum } from '../../src/core/precision.mjs';

const matcher = /^b\.[a-z0-9_]+\.cost$/;
const column = (fn, vars) => reduceResolvedColumn(fn, vars, matcher, snappedSum);

test('no matching key leaves the column unresolved, even for count', () => {
  const other = Object.create({ 'b.inherited.cost': 1 });
  other['b.a.price'] = 2;
  other['b.a.b.cost'] = 3;
  for (const vars of [null, {}, other]) {
    for (const fn of ['count', 'min', 'max', 'sum', 'avg']) assert.equal(column(fn, vars), null);
  }
});

test('empty inputs, blank cells and text-only columns share identities', () => {
  const empty = { count: 0, min: Infinity, max: -Infinity, sum: 0, avg: 0 };
  for (const [fn, expected] of Object.entries(empty)) {
    assert.equal(reduceResolvedAgg(fn, [], snappedSum), expected);
    for (const value of ['', null, undefined, '12', 'n/a', NaN, Infinity, -Infinity]) {
      assert.equal(column(fn, { 'b.x.cost': value }), expected);
    }
  }
});

test('only finite numeric cells contribute to column values and their count', () => {
  const vars = Object.freeze({
    'b.x.cost': 4, 'b.y.cost': -1, 'b.z.cost': 0, 'b.w.cost': 4,
    'b.t.cost': '7', 'b.n.cost': NaN, 'b.i.cost': Infinity, 'b.j.cost': -Infinity,
    'b.f.cost': false, 'b.other.price': 99, 'other.a.cost': 8,
  });
  for (const [fn, expected] of Object.entries({ count: 4, min: -1, max: 4, sum: 7, avg: 1.75 })) {
    assert.equal(column(fn, vars), expected);
    assert.equal(reduceResolvedAgg(fn, [4, -1, 0, 4], snappedSum), expected);
  }
});

test('sum and average retain source order and snap cancellation before division', () => {
  for (const fn of ['sum', 'avg']) {
    const divisor = fn === 'avg' ? 3 : 1;
    for (const [vals, total] of [
      [[0.1, 0.2, -0.3], 0],
      [[1e16, 1, 1], 1e16],
      [[1, 1, 1e16], 1e16 + 2],
    ]) {
      const vars = { 'b.z.cost': vals[0], 'b.y.cost': vals[1], 'b.x.cost': vals[2] };
      assert.equal(reduceResolvedAgg(fn, Object.freeze(vals), snappedSum), total / divisor);
      assert.equal(column(fn, vars), total / divisor);
    }
  }
});

test('an unknown reducer returns zero for ordinary rollups but null for columns', () => {
  for (const vals of [[], [2]]) assert.equal(reduceResolvedAgg('median', vals, snappedSum), 0);
  for (const value of ['n/a', 2]) assert.equal(column('median', { 'b.x.cost': value }), null);
});
