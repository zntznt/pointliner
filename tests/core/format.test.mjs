import { test } from 'node:test';
import assert from 'node:assert/strict';
import { roundHalfAway, snap15 } from '../../src/core/precision.mjs';
import { formatDuration } from '../../src/core/numbers.mjs';
import { formatCellValue, formatNumericValue, formatVarValue, groupThousands, moonGlyph, parseNumFmt } from '../../src/core/format.mjs';

const display = (value, fmt, convert) => formatNumericValue(value, fmt, roundHalfAway, snap15, formatDuration, convert);

test('format fields reject invalid precision, preserve affixes and prefer valid decimals', () => {
  for (const bad of [' ', '-1', '2.5', '21', 'x']) assert.equal(parseNumFmt(bad), null, bad);
  for (const bad of ['0', '16', '5.5', 'x']) assert.equal(parseNumFmt('', '', '', bad, 'false'), null, bad);
  assert.deepEqual(parseNumFmt(' 0 ', '$', ' USD', '3'), { decimals: 0, prefix: '$', suffix: ' USD' });
  assert.deepEqual(parseNumFmt(20, '', '', '', true), { decimals: 20, time: true });
  assert.deepEqual(parseNumFmt(21, '', '', '15', 'true'), { sigfigs: 15, time: true });
  for (const sigfigs of [0, -1, 101]) assert.equal(display(12.34, { sigfigs }), '12.34');
  assert.equal(display(1, { decimals: 50 }), '1.00000000000000000000');
});

test('rounding, grouping and precision belong to display, not serialized cells', () => {
  assert.equal(display(-2.675, { decimals: 2 }), '-2.68');
  assert.equal(display(1.005, { decimals: 2 }), '1.01');
  assert.equal(display(-0.4, { decimals: 0 }), '0');
  assert.equal(display(2.5, { sigfigs: 3 }), '2.50');
  assert.equal(display(1234567.89, { decimals: 3, sigfigs: 2, prefix: '$' }), '$1,234,567.890');
  assert.equal(display(1234567.89), '1,234,567.9');
  assert.equal(formatCellValue(1234567.89), '1234567.89');
  assert.equal(groupThousands('-1234567.900'), '-1,234,567.900');
  assert.equal(groupThousands('1,234.50'), '1,234.50');
  assert.equal(display(6.626e-34, { sigfigs: 2 }), '6.626e-34');
  assert.equal(display(Infinity, { prefix: '$' }), '∞');
  assert.equal(display(NaN, { time: true }), 'NaN');
});

test('bare conversions keep four significant figures unless precision or duration wins', () => {
  assert.equal(display(0.0124, { prefix: '~', suffix: ' g' }, true), '~0.01240 g');
  assert.equal(display(0.0124, null, false), '0.0124');
  assert.equal(display(0.0124, { decimals: 2 }, true), '0.01');
  assert.equal(display(0.0124, { sigfigs: 3 }, true), '0.0124');
  assert.equal(display(1200, null, true), '1,200');
  assert.equal(display(12345.67, null, true), '12,345.67');
  assert.equal(display(-2.5, { time: true, decimals: 2, prefix: '~', suffix: ' h' }, true), '~-2:30 h');
  assert.equal(display(0.025, { time: true, sigfigs: 1 }), '0:01:30');
});

test('variable picks keep their text, moon phases wrap to new', () => {
  for (const text of ['001200', '1200', 'green', '']) assert.equal(formatVarValue(text), text);
  assert.equal(formatVarValue(1200), '1,200');
  assert.equal(moonGlyph(1), '🌑');
  assert.equal(moonGlyph(-0.5), '🌕');
  assert.equal(moonGlyph(Infinity), '#ERR');
});
