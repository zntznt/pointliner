import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDuration, readNumber, formatDuration } from '../../src/core/numbers.mjs';
import { formatMathResult, formatCellValue } from '../../src/core/format.mjs';

test('numeric text accepts strictly grouped currency, percentage points and exponents', () => {
  assert.equal(readNumber(' -£1,234,567.89 '), -1234567.89);
  assert.equal(readNumber('45%'), 45);
  assert.equal(readNumber('+.125e2'), 12.5);
  for (const raw of ['1,23', '1.000,50', '0x10', '1e400', '2026-12-22', ' ', null])
    assert.equal(readNumber(raw), null, String(raw));
});

test('signed durations read as decimal hours and round to whole seconds on display', () => {
  assert.equal(parseDuration('-25:15'), -25.25);
  assert.equal(readNumber('0:01:30'), 0.025);
  for (const text of ['-25:15', '0:01:30', '128:00:01'])
    assert.equal(formatDuration(readNumber(text)), text);
  assert.equal(formatDuration(3599.75 / 3600), '1:00');
  assert.equal(formatDuration(-0.25 / 3600), '0:00');
  for (const bad of ['1:5', '1:60', '1:01:60']) {
    assert.equal(parseDuration(bad), null);
    assert.equal(readNumber(bad), null);
  }
});

test('cell values retain input precision beyond the default math display', () => {
  assert.equal(formatMathResult(1234567.89), '1234567.9');
  assert.equal(formatCellValue(1234567.89), '1234567.89');
  assert.equal(formatMathResult(Number.MAX_SAFE_INTEGER), '9007199254740991');
  for (const format of [formatMathResult, formatCellValue]) {
    assert.equal(format(0.1 + 0.2), '0.3');
    assert.equal(format(6.626e-34), '6.626e-34');
    assert.equal(format(Infinity), '∞');
    assert.equal(format(-Infinity), '-∞');
    assert.equal(format(NaN), 'NaN');
  }
});
