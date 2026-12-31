import { test } from 'node:test';
import assert from 'node:assert/strict';
import { noiseSnap, snappedSum, roundHalfAway, snap15, roundToStep, compareMathNumbers } from '../../src/core/precision.mjs';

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

const operators = ['>', '>=', '<', '<=', '==', '!='];
function verdicts(left, right) {
  return operators.map(op => compareMathNumbers(left, op, right));
}

test('all comparison operators snap at 12 significant digits, independently of rounding', () => {
  const below = 1.000000000004;
  const above = 1.000000000006;
  assert.deepEqual(verdicts(below, 1), [0, 1, 0, 1, 1, 0]);
  assert.deepEqual(verdicts(above, 1), [1, 1, 0, 0, 0, 1]);
  assert.deepEqual(verdicts(1, above), [0, 0, 1, 1, 0, 1]);
  assert.equal(snap15(below), below);
  assert.equal(snap15(1.000000000000004), 1);
  assert.equal(snap15(1.000000000000006), 1.00000000000001);
});

test('comparison preserves integer digits, infinities and zero equality; NaN has no verdict', () => {
  assert.equal(compareMathNumbers(1000000000001, '>', 1000000000000), 1);
  assert.equal(compareMathNumbers(1000000000001.25, '==', 1000000000001), 1);
  assert.deepEqual(verdicts(-Infinity, Infinity), [0, 0, 1, 1, 0, 1]);
  assert.deepEqual(verdicts(Infinity, Infinity), [0, 1, 0, 1, 1, 0]);
  assert.deepEqual(verdicts(-0, 0), [0, 1, 0, 1, 1, 0]);
  for (const op of operators) {
    assert.equal(compareMathNumbers(NaN, op, 1), NaN);
    assert.equal(compareMathNumbers(1, op, NaN), NaN);
  }
});

test('rounding takes halves away from zero and clears negative zero', () => {
  assert.equal(roundHalfAway(-2.5), -3);
  assert.equal(roundHalfAway(-0.5), -1);
  assert.equal(roundHalfAway(0.5), 1);
  assert.equal(roundHalfAway(-0.4), 0);
  assert.equal(roundHalfAway(-0), 0);
  assert.equal(roundHalfAway(snap15(2.675 * 100)) / 100, 2.68);
});

test('roundto snaps the quotient before rounding and leaves zero-step inputs untouched', () => {
  assert.equal(roundToStep(0.15, 0.1), 0.2);
  assert.equal(roundToStep(-0.15, 0.1), -0.2);
  assert.equal(roundToStep(2.675, 0.01), 2.68);
  assert.equal(roundToStep(0.1, -1), 0);
  assert.equal(roundToStep(2.675, 0), 2.675);
  assert.equal(roundToStep(-0, -0), -0);
});
