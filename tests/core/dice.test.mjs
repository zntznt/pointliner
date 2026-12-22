import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DICE_TERM_SRC, parseDice } from '../../src/core/dice.mjs';

test('the shared dice term preserves all eight captures for the expression engine', () => {
  const term = new RegExp('^' + DICE_TERM_SRC + '$');
  assert.deepEqual(term.exec('4d6r1kh3').slice(1),
    ['4', '6', undefined, '1', 'kh', '3', undefined, undefined]);
  assert.deepEqual(term.exec('d8!>=7').slice(1),
    ['', '8', '!', undefined, undefined, undefined, '>=', '7']);
  assert.deepEqual(parseDice('d8!>=7')[0].success, { op: '>=', target: 7 });
});

test('dice terms resolve signed modifiers and rounded numeric variables', () => {
  const [die, offset, bonus] = parseDice('4d6r1dl1 - 2 + STR_mod', { str_mod: 2.7 });
  assert.deepEqual(die, {
    sign: 1, kind: 'dice', count: 4, sides: 6, exploding: false,
    reroll: 1, keepMode: 'kh', keepCount: 3, success: undefined,
  });
  assert.deepEqual(offset, { sign: -1, kind: 'mod', value: 2 });
  assert.deepEqual(bonus, { sign: 1, kind: 'mod', value: 3 });
  for (const vars of [{}, { bonus: '3' }, { bonus: Infinity }])
    assert.equal(parseDice('d20+bonus', vars), null);
});

test('dice parser enforces count, sides, reroll and keep boundaries', () => {
  assert.equal(parseDice('d1')[0].count, 1);
  const [max] = parseDice('999d100000r99999kh999');
  assert.equal(max.count, 999);
  assert.equal(max.sides, 100000);
  for (const bad of ['0d6', '1000d6', 'd0', 'd100001', 'd6r0', 'd6r6', '2d6kh3', '2d6dl2'])
    assert.equal(parseDice(bad), null, bad);
});

test('malformed input and incompatible dice modifiers are rejected, not truncated', () => {
  for (const bad of ['', '42', '+5-3', 'd6+', '4d6d1', 'd6*2', 'd1!', 'dF!', 'd8!r1', 'd6>3+1'])
    assert.equal(parseDice(bad), null, bad);
});
