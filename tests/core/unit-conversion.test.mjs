import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  convertFailKind, convertUnitErrToken, convertUnits, splitArgsTopLevel, replaceConvert,
} from '../../src/core/unit-conversion.mjs';

const table = {
  step: { dim: 'distance', ratio: 1 },
  stride: { dim: 'distance', ratio: 2 },
  mile: { dim: 'distance', ratio: 1000 },
  hour: { dim: 'time', ratio: 1 },
};

test('nested conversion passes only the inner result to the outer evaluator', () => {
  const seen = [];
  const evaluate = value => {
    seen.push(value);
    return { 'max(3, 4)': 4, '(8)': 8 }[value];
  };
  const expr = '1 + convert(convert(max(3, 4), stride, step), step, mile)';
  assert.equal(replaceConvert(expr, evaluate, table), '1 + (0.008)');
  assert.deepEqual(seen, ['max(3, 4)', '(8)']);
  assert.deepEqual(splitArgsTopLevel('min(a, max(b, c)),step,mile'), ['min(a, max(b, c))', 'step', 'mile']);
});

test('conversion reads injected ratios without rounding or changing the input', () => {
  assert.equal(convertUnits(1, ' STRIDE ', 'Mile', table), 0.002);
  assert.equal(convertUnits(Infinity, 'stride', 'mile', table), null);
  assert.equal(convertUnits(1, 'stride', 'hour', table), null);
  assert.equal(replaceConvert('convert(1,step,mile', Number, table), 'convert(1,step,mile');
  assert.equal(replaceConvert('convert(1,step,stride) + convert(2,stride,step)', Number, table), '(0.5) + (4)');
});

test('arity, amount, unknown unit and incompatible dimensions have distinct markers', () => {
  assert.deepEqual(convertFailKind(' Bad ', 'worse', table), { why: 'unit', unit: 'bad' });
  assert.deepEqual(convertFailKind('stride', 'hour', table), { why: 'dim' });
  assert.equal(convertUnitErrToken('two words'), '#ERR_UNIT');
  for (const [args, expected] of [
    ['2,step', '#ERR_CONVARGS'], ['?,step,mile', '#ERR_CONVAMT'],
    ['1,step,Cubit', '#ERR_UNIT_cubit'], ['1,step,hour', '#ERR'],
  ]) assert.equal(replaceConvert('convert(' + args + ')', Number, table), expected);
});
