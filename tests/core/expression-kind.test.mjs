import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isDateExpr, isChooserExpr, isMoonExpr, isConvertExpr, isBooleanResult } from '../../src/core/expression-kind.mjs';

test('0 and 1 are quantities for both chooser forms, verdicts only for tests', () => {
  for (const value of [0, 1]) {
    for (const expr of ['IF (a>b, 1, 0)', 'a <= b ? 0 : 1', '2 * if(x == y, 1, 0)']) {
      assert.equal(isChooserExpr(expr), true, expr);
      assert.equal(isBooleanResult(value, expr), false, expr);
    }
    for (const expr of ['a>b', 'a<b', 'a>=b', 'a<=b', 'a==b', 'a!=b', 'and(a,b)', 'OR (a,b)', 'not(a)', 'xor(a,b)'])
      assert.equal(isBooleanResult(value, expr), true, expr);
    for (const expr of ['0', '1', 'a+b', 'floor(x)', 'asdate(a>b)', 'moonphase(a>b,28,0)', null])
      assert.equal(isBooleanResult(value, expr), false, expr);
  }
  assert.equal(isBooleanResult(2, '(a>b)+2'), false);
  assert.equal(isBooleanResult('1', 'a>b'), false);
  assert.equal(isChooserExpr('gif(a)'), false);
});

test('conversion and moon display hints preserve nesting and distinguish composition', () => {
  assert.equal(isConvertExpr(' CONVERT (convert(x, g, kg), kg, lb) '), true);
  for (const expr of ['convert(x, kg, lb) * price', '2 * convert(1, mi, km)', 'round(convert(x, kg, lb))', null])
    assert.equal(isConvertExpr(expr), false, expr);
  assert.equal(isMoonExpr(' MOONPHASE (d,28,0) '), true);
  assert.equal(isMoonExpr('moonphase(d,28,0) * 8'), false);
  assert.equal(isDateExpr(' AsDate (d) + 1'), true, 'date uses the original prefix rule');
  assert.equal(isDateExpr('1 + asdate(d)'), false);
});
