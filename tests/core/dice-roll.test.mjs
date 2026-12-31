import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDice } from '../../src/core/dice.mjs';
import { rollDiceTerms } from '../../src/core/dice-roll.mjs';

function roll(expr, draws) {
  const terms = parseDice(expr);
  assert.ok(terms, expr);
  let i = 0;
  const result = rollDiceTerms(terms, () => {
    assert.ok(i < draws.length, expr + ': unexpected draw');
    return draws[i++];
  });
  assert.equal(i, draws.length, expr + ': unused draws');
  return result;
}

test('mixed terms consume draws in order, skipping signed modifiers', () => {
  const { total, parts } = roll('d8-3-4dF+2', [.5, 0, 1 / 3, 2 / 3, .99]);
  assert.equal(total, 3);
  assert.deepEqual(parts[0].rolls, [[5]]);
  assert.deepEqual(parts[1], { sign: -1, kind: 'mod', value: 3 });
  assert.deepEqual(parts[2].rolls, [[-1], [0], [1], [1]]);
  assert.equal(parts[2].sign, -1);
  assert.deepEqual(parts[3], { sign: 1, kind: 'mod', value: 2 });
});

test('reroll once at or below threshold before breaking keep ties in roll order', () => {
  const { total, parts } = roll('4d6r2kh2', [.2, 0, .5, 0, .5, .99]);
  assert.equal(total, 10);
  assert.deepEqual(parts[0].rolls, [[1], [4], [4], [6]]);
  assert.deepEqual(parts[0].rerolledFrom, [2, null, 1, null]);
  assert.deepEqual(parts[0].kept, [false, true, false, true]);
});

test('explosion cap includes the first draw and resets for the next die', () => {
  const { total, parts } = roll('2d6!', [...Array(101).fill(.99), 0]);
  assert.deepEqual(parts[0].rolls, [Array(100).fill(6), [6, 1]]);
  assert.equal(total, 607);
});

test('exploding success pools count faces, not chains', () => {
  const { total, parts } = roll('2d6!>=5', [.99, .75, .5]);
  assert.deepEqual(parts[0].hits, [[true, true], [false]]);
  assert.equal(total, 2);
});
