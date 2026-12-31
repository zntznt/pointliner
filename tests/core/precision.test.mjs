import { test } from 'node:test';
import assert from 'node:assert/strict';
import { noiseSnap, snappedSum } from '../../src/core/precision.mjs';

test('cancellation includes the relative boundary, not the next larger magnitude', () => {
  for (const sign of [-1, 1]) {
    assert.equal(noiseSnap(sign * 1e-12, -1), 0);
    const above = sign * 1e-12 * (1 + Number.EPSILON);
    assert.equal(noiseSnap(above, 1), above);
    assert.equal(noiseSnap(sign * 1e-12, 2), 0);
  }
});

test('sums use the magnitude of all terms, preserving genuinely tiny quantities', () => {
  assert.equal(snappedSum([]), 0);
  assert.equal(snappedSum([0.1, 0.2, -0.3]), 0);
  assert.equal(snappedSum([1, -1, 1.5e-12]), 0);
  assert.equal(snappedSum([6.626e-34]), 6.626e-34);
});

test('nonfinite scales do not turn exceptional results into zero', () => {
  assert.equal(noiseSnap(1, Infinity), 1);
  assert.equal(snappedSum([Infinity]), Infinity);
  assert.equal(snappedSum([-Infinity, Infinity]), NaN);
});
