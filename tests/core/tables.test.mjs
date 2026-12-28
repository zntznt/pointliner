import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mtSplitRow, parseTable, serializeTable } from '../../src/core/markdown-table.mjs';
import { orgResolveComp, parseOrgRef, parseTblfm } from '../../src/core/table-references.mjs';
import {
  tblfmGetAssign, tblfmSetAssign, mtBuildAggFormula, mtHasFooter, mtColAggKind, aggKindLabel,
} from '../../src/core/table-assignments.mjs';

test('pipe table round trips preserve escapes, empty cells and alignment', () => {
  const model = {
    aligns: ['left', 'center', 'right', null],
    rows: [['Item', 'Location', 'Count', 'Notes'], ['A|B', 'C:\\tmp\\', '0', ''], ['\\|', '|', '', 'tail|']],
  };
  const text = serializeTable(model);
  assert.deepEqual(parseTable(text), model);
  assert.equal(serializeTable(parseTable(text)), text);
  assert.deepEqual(mtSplitRow('| 1 | | 3 |'), ['1', '', '3']);
});

test('header width governs ragged rows, and plain text is not a table', () => {
  assert.equal(parseTable('no table'), null);
  assert.deepEqual(parseTable('| A | B |\n| x |\nnot a row\n| y | z | extra |'), {
    aligns: [null, null], rows: [['A', 'B'], ['x', ''], ['y', 'z']],
  });
});

const dims = { nrows: 6, ncols: 4 };
test('Org coordinates distinguish absolute, relative, current and edge references', () => {
  const here = { row: 2, col: 1 };
  assert.equal(orgResolveComp('2', here.row, dims.nrows), 1);
  assert.deepEqual(parseOrgRef('@-1$+2', here, dims), { row: 1, col: 3 });
  assert.deepEqual(parseOrgRef('@>$<', here, dims), { row: 5, col: 0 });
  assert.deepEqual(parseOrgRef('@#', here, dims), here);
  assert.deepEqual(parseOrgRef('$>', here, dims), { row: 2, col: 3 });
  assert.equal(parseOrgRef('literal', here, dims), null);
});

test('editing a column assignment preserves field and row targets and equality in expressions', () => {
  const formula = '@2$3=7 :: $3=old :: @>=10';
  const edited = tblfmSetAssign(formula, '$3', ' $1==$2 ');
  assert.equal(tblfmGetAssign(edited, '$3'), '$1==$2');
  assert.deepEqual(parseTblfm(edited, dims), [
    { target: { kind: 'field', row: 1, col: 2 }, expr: '7' },
    { target: { kind: 'row', row: 5 }, expr: '10' },
    { target: { kind: 'col', col: 2 }, expr: '$1==$2' },
  ]);
  assert.equal(tblfmSetAssign(edited, '$3', ''), '@2$3=7 :: @>=10');
});

test('a footer aggregate edits one column and resolves to the final row', () => {
  const original = '$2=$1*2 :: @>$12=42';
  const formula = mtBuildAggFormula(original, 2, 'avg');
  assert.equal(mtColAggKind(formula, 2), 'avg');
  assert.equal(aggKindLabel(mtColAggKind(formula, 2)), 'Average');
  assert.deepEqual(parseTblfm(formula, dims).at(-1), {
    target: { kind: 'field', row: 5, col: 1 }, expr: 'vmean(@2$2..@-1$2)',
  });
  assert.equal(mtBuildAggFormula(formula, 2, 'none'), original);
  assert.equal(mtHasFooter(original), true);
  assert.equal(mtHasFooter(mtBuildAggFormula(original, 12, 'none')), false);
});
