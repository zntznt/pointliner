import assert from 'node:assert/strict';

export function registerTableFormulasTests({ test, c, host }) {
  // ───────────────────────────────────────────────────────────────────────────
  // Table formulas (Org-mode spreadsheet conventions)
  // Cores are pure (no DOM); they translate Org @ROW$COLUMN references + ranges
  // onto the existing evalMath engine, so the full math grammar works in formulas.
  // `host` (JSON-normalize across the vm realm) is defined above for the link tests.
  // ───────────────────────────────────────────────────────────────────────────
  const { orgResolveComp, parseOrgRef, parseTblfm, computeTable } = c;

  const tblModel = () => ({
    aligns: [null, null, null],
    rows: [
      ['Item', 'Qty', 'Price'],   // @1 (header)
      ['a', '2', '3'],            // @2
      ['b', '5', '4'],            // @3
      ['c', '10', '1'],           // @4
    ],
  });
  const tblDims = { nrows: 4, ncols: 3 };

  test('table: orgResolveComp absolute/relative/special/current', () => {
    assert.equal(orgResolveComp('2', 0, 4), 1);
    assert.equal(orgResolveComp('<', 9, 4), 0);
    assert.equal(orgResolveComp('>', 0, 4), 3);
    assert.equal(orgResolveComp('-1', 2, 4), 1);
    assert.equal(orgResolveComp('+1', 1, 4), 2);
    assert.equal(orgResolveComp('0', 2, 4), 2);
  });

  test('table: parseOrgRef — omitted part implies current row/col', () => {
    assert.deepEqual(host(parseOrgRef('@2$3', { row: 0, col: 0 }, tblDims)), { row: 1, col: 2 });
    assert.deepEqual(host(parseOrgRef('$3',   { row: 2, col: 0 }, tblDims)), { row: 2, col: 2 });
    assert.deepEqual(host(parseOrgRef('@2',   { row: 0, col: 1 }, tblDims)), { row: 1, col: 1 });
    assert.deepEqual(host(parseOrgRef('@-1$-1', { row: 3, col: 2 }, tblDims)), { row: 2, col: 1 });
    assert.equal(parseOrgRef('foo', { row: 0, col: 0 }, tblDims), null);
  });

  test('table: parseTblfm — column / field / row targets, :: separation', () => {
    const fs = parseTblfm('$3=$1*$2 :: @4$1=99 :: @2=0', tblDims);
    assert.deepEqual(host(fs[0].target), { kind: 'col', col: 2 });
    assert.deepEqual(host(fs[1].target), { kind: 'field', row: 3, col: 0 });
    assert.deepEqual(host(fs[2].target), { kind: 'row', row: 1 });
    assert.equal(fs[0].expr, '$1*$2');
  });

  test('table: column formula $4=$2*$3 fills data rows, skips header', () => {
    const m = { aligns: [null, null, null, null], rows: [
      ['Item', 'Qty', 'Price', 'Total'],
      ['a', '2', '3', ''], ['b', '5', '4', ''], ['c', '10', '1', ''],
    ] };
    const out = computeTable(m, '$4=$2*$3');
    assert.equal(out[0][3], 'Total');
    assert.equal(out[1][3], '6');
    assert.equal(out[2][3], '20');
    assert.equal(out[3][3], '10');
  });

  test('table: field formula with vsum range over a column', () => {
    assert.equal(computeTable(tblModel(), '@4$3=vsum(@2$2..@4$2)')[3][2], '17');
  });

  test('#1742 a word in a range or a reference errors; a blank still reads as 0', () => {
    const m = c.parseTable('| a | b |\n|---|---|\n| 10 | |\n| abc | |\n| 5 | |\n| | |');
    for (const fn of ['vsum', 'vmean', 'vcount', 'vmax', 'vmin', 'vmedian'])
      assert.equal(computeTable(m, `@5$1=${fn}(@2$1..@4$1)`)[4][0], '#ERR (non-numeric)', fn);
    const col = Array.from(computeTable(m, '$2=$1*2'), r => r[1]);
    assert.deepEqual(col, ['b', '20', '#ERR (non-numeric)', '10', '0'], 'scalar sibling; blank row stays 0');
    // a cell built on the failed one names the other cell, as every other upstream error does
    assert.equal(computeTable(m, '@2$2=vsum(@2$1..@4$1) :: @3$2=@2$2+1')[2][1], '#ERR (another cell)');
    // blanks inside a range are still Org-suppressed
    assert.equal(computeTable(m, '@5$2=vsum(@2$1..@2$1)+vsum(@5$1..@5$1)')[4][1], '10');
  });

  test('table: a cell formula can reference a document variable', () => {
    const m = { aligns: [null, null], rows: [['base', 'taxed'], ['100', ''], ['250', '']] };
    // tax declared elsewhere in the document; passed in as the vars map
    const out = computeTable(m, '$2=$1*tax', { tax: 1.2 });
    assert.equal(out[1][1], '120');
    assert.equal(out[2][1], '300');
    // without the variable in scope the reference is unresolved → reason-coded #ERR (not silently 0)
    assert.equal(computeTable(m, '$2=$1*tax', {})[1][1], '#ERR (bad ref)');
  });

  test('#1694 a table formula persists full precision, and only real noise snaps to zero', () => {
    const t = c.parseTable('| a | b | c |\n|---|---|---|\n| 1000000.25 | 234567.64 | |');
    assert.equal(c.computeTable(t, '$3=$1+$2')[1][2], '1234567.89', 'cents survive a total over 1,000,000');
    const painted = c.renderStaticTable('| a | b | c |\n|---|---|---|\n| 1000000.25 | 234567.64 | |\n#+TBLFM: $3=$1+$2');
    assert.ok(painted.includes('>1234567.9</td>') && !painted.includes('1234567.89'), 'painting still rounds to the display default');
    const chain = c.parseTable('| a | b | c |\n|---|---|---|\n| 1000000.25 | | |');
    assert.equal(c.computeTable(chain, '$2=$1*3 :: $3=$2-$1')[1][2], '2000000.5', 'a chained formula reads the uncut value');
    assert.equal(c.formatCellValue(0.1 + 0.2), '0.3', 'float dust is still washed out of the saved text');
    assert.equal(c.formatCellValue(123456789012), '123456789012');
    assert.equal(c.formatCellValue(1 / 0), c.formatMathResult(1 / 0));
    // a real small value is a value
    assert.equal(c.formatMathResult(3e-11), '3e-11');
    assert.equal(c.formatMathResult(c.evalMath('6.626e-34')), '6.626e-34');
    assert.equal(c.evalMath('3e-11 == 0'), 0, 'and the comparison agrees with what is shown');
    // noise is judged against the operands that made it
    for (const e of ['sin(pi)', 'cos(pi/2)', 'tan(pi)', 'sin(100*pi)', '0.1+0.2-0.3', 'avg(0.1, 0.2, -0.3)'])
      assert.equal(c.evalMath(e), 0, e + ' snaps');
    assert.equal(c.evalMath('sin(1e-13)'), Math.sin(1e-13), 'a small angle is not noise');
    assert.equal(c.evalMath('1e-13 + 0'), 1e-13);
    assert.equal(c.evalMath('1/0 - 5'), Infinity, 'an infinite operand never snaps a result');
    assert.equal(c.reduceAgg('sum', [0.1, 0.2, -0.3]), 0, 'child rollups snap the same way');
    assert.equal(c.computeTable(c.parseTable('| a | s |\n|---|---|\n| 0.1 | |\n| 0.2 | |\n| -0.3 | |'), '@4$2=vsum(@2$1..@4$1)')[3][1], '0');
    assert.equal(c.noiseSnap(5e-13, 1), 0);
    assert.equal(c.noiseSnap(5e-12, 1), 5e-12);
    assert.equal(c.snappedSum([]), 0);
  });

  test('table: range aggregates vmean/vmax/vmin/vcount/vmedian', () => {
    const f = (e) => computeTable(tblModel(), '@4$1=' + e)[3][0];
    assert.equal(f('vmean(@2$2..@4$2)'), String(parseFloat((17 / 3).toPrecision(15))));   // #1694: persisted at full precision
    assert.equal(f('vmax(@2$2..@4$2)'), '10');
    assert.equal(f('vmin(@2$2..@4$2)'), '2');
    assert.equal(f('vcount(@2$2..@4$2)'), '3');
    assert.equal(f('vmedian(@2$2..@4$2)'), '5');
  });

  test('table: relative @-1 chain produces a running total', () => {
    const m = { aligns: [null, null], rows: [['n', 'run'], ['1', ''], ['2', ''], ['3', '']] };
    const out = computeTable(m, '@2$2=@2$1 :: @3$2=@-1$2+$1 :: @4$2=@-1$2+$1');
    assert.equal(out[1][1], '1');
    assert.equal(out[2][1], '3');
    assert.equal(out[3][1], '6');
  });

  test('table: blank = 0 scalar, suppressed in ranges', () => {
    const m = { aligns: [null, null], rows: [['x', 'y'], ['', '4'], ['2', '6']] };
    assert.equal(computeTable(m, '@2$2=@2$1+10')[1][1], '10');
    assert.equal(computeTable(m, '@3$2=vmean(@2$1..@3$1)')[2][1], '2');
  });

  test('table: @# / $# substitute current row/column number', () => {
    const out = computeTable(tblModel(), '$1=@#');
    assert.equal(out[1][0], '2');
    assert.equal(out[2][0], '3');
    assert.equal(out[3][0], '4');
  });

  test('table: full math grammar inside formulas (conditional + fn)', () => {
    const out = computeTable(tblModel(), '$1=if($2>4, sqrt($3), 0)');
    assert.equal(out[1][0], '0');
    assert.equal(out[2][0], '2');
    assert.equal(out[3][0], '1');
  });

  test('table: $< / $> immutable first/last column references', () => {
    const m = { aligns: [null, null, null], rows: [['first', 'mid', 'last'], ['10', '', '1']] };
    assert.equal(computeTable(m, '@2$2=$<+$>')[1][1], '11');
  });

  // ── column-op integrity (#751/#752/#753) ─────────────────────────────────────
  // A structural column op (insert/delete/move) must carry the column-associated metadata
  // with the columns: colW/colRole (spliced by the callers), the board/calendar view's stored
  // column index, and the #+TBLFM recipe's absolute $N refs. remapColIndex is the shared core.

  test('column ops: remapColIndex — insert shifts indices at/after the insertion point (#752)', () => {
    const op = { kind: 'insert', at: 1 };
    assert.equal(c.remapColIndex(0, op), 0);   // before → unchanged
    assert.equal(c.remapColIndex(1, op), 2);   // at → shifts right
    assert.equal(c.remapColIndex(3, op), 4);
  });

  test('column ops: remapColIndex — delete drops the removed index and decrements those after (#752)', () => {
    const op = { kind: 'delete', at: 1 };
    assert.equal(c.remapColIndex(0, op), 0);
    assert.equal(c.remapColIndex(1, op), null); // the deleted column
    assert.equal(c.remapColIndex(2, op), 1);
    assert.equal(c.remapColIndex(3, op), 2);
  });

  test('column ops: remapColIndex — move matches mtMoveItem (splice out from, splice in at to) (#751/#752)', () => {
    // move 0→2 over [A,B,C,D] → [B,C,A,D]: A:0→2, B:1→0, C:2→1, D:3→3
    const fwd = { kind: 'move', from: 0, to: 2 };
    assert.deepEqual([0, 1, 2, 3].map(i => c.remapColIndex(i, fwd)), [2, 0, 1, 3]);
    // move 3→1 over [A,B,C,D] → [A,D,B,C]: A:0→0, B:1→2, C:2→3, D:3→1
    const back = { kind: 'move', from: 3, to: 1 };
    assert.deepEqual([0, 1, 2, 3].map(i => c.remapColIndex(i, back)), [0, 2, 3, 1]);
  });

  test('column ops: reindexTblfmCols rewrites absolute $N refs, leaves relative $</$>/@row untouched (#753)', () => {
    // insert at 0 (every column shifts right): $1→$2, $2→$3 …
    assert.equal(c.reindexTblfmCols('$4=$2*$3', { kind: 'insert', at: 0 }), '$5=$3*$4');
    // insert after column 0 (at=1): refs to col 0 ($1) stay, the rest shift
    assert.equal(c.reindexTblfmCols('$3=$1*$2', { kind: 'insert', at: 1 }), '$4=$1*$3');
    // move follows the columns
    assert.equal(c.reindexTblfmCols('$3=$1*$2', { kind: 'move', from: 0, to: 2 }), '$2=$3*$1');
    // relative first/last + @row refs are unaffected by a column op
    assert.equal(c.reindexTblfmCols('@2$2=$<+$>', { kind: 'insert', at: 0 }), '@2$3=$<+$>');
    assert.equal(c.reindexTblfmCols('@3$2=@-1$2+$1', { kind: 'insert', at: 0 }), '@3$3=@-1$3+$2');
  });

  test('column ops: reindexTblfmCols DROPS a clause that references a deleted column (#753)', () => {
    // delete column 2 (at=1, 0-based): the clause using $2 is dropped; the survivor decrements $3/$4
    assert.equal(c.reindexTblfmCols('$4=$2*$3 :: $5=$1+$4', { kind: 'delete', at: 1 }), '$4=$1+$3');
    // deleting the only referenced column empties the recipe
    assert.equal(c.reindexTblfmCols('$3=$2*2', { kind: 'delete', at: 1 }), '');
  });

  test('column ops: remapNodeColumns follows view.groupBy + #+TBLFM, reverts view on delete of its column (#752/#753)', () => {
    const mk = () => ({ text: '| a | b | c |\n| --- | --- | --- |\n| 1 | 2 | 3 |\n#+TBLFM: $3=$1*$2',
                        view: { kind: 'board', groupBy: 1 } });
    // insert at 0: groupBy 1→2, recipe shifts right
    const a = mk(); c.remapNodeColumns(a, { kind: 'insert', at: 0 });
    assert.equal(a.view.groupBy, 2);
    assert.equal(c.extractTblfm(a.text), '$4=$2*$3');
    // move the groupBy column: it follows
    const b = mk(); c.remapNodeColumns(b, { kind: 'move', from: 1, to: 2 });
    assert.equal(b.view.groupBy, 2);
    // delete the groupBy column: the board reverts to plain table (no headless grouping)
    const d = mk(); c.remapNodeColumns(d, { kind: 'delete', at: 1 });
    assert.equal(d.view, undefined);
    // and the recipe clause that referenced the deleted column is gone
    assert.equal(c.extractTblfm(d.text), '');
  });

  test('table: cycle detection yields #ERR (loops on itself), not a hang', () => {
    const out = computeTable(tblModel(), '@2$1=@2$2 :: @2$2=@2$1');
    assert.equal(out[1][0], '#ERR (loops on itself)');
    assert.equal(out[1][1], '#ERR (loops on itself)');
  });

  // ── Error-propagation tests (brief-table-error-propagation) ──────────────────
  // Regression for the silent-wrong-total bug: an errored formula cell (null/non-finite
  // result) was indistinguishable from a blank cell in valueAt, so dependent formulas
  // substituted 0 and silently produced a plausible-but-wrong total.

  test('table: errored formula cell propagates #ERR (another cell) to dependents — not silently 0', () => {
    // @3$2 references an undefined variable → #ERR (bad ref).
    // @4$2 = @2$1 + @3$2: must NOT read @3$2 as 0 and print 100; must show #ERR (another cell).
    const m = { aligns: [null, null], rows: [
      ['price', 'result'],
      ['100', ''],
      ['', ''],
      ['', ''],
    ] };
    const out = computeTable(m, '@3$2=@2$1*bad_var :: @4$2=@2$1+@3$2', {});
    assert.ok(/^#ERR/.test(out[2][1]), 'source cell must error, got: ' + out[2][1]);
    assert.equal(out[3][1], '#ERR (another cell)',
      'dependent cell must show the upstream-error marker, not a plausible-but-wrong total');
  });

  test('table: blank literal cell still reads as 0 after error-sentinel change (regression guard)', () => {
    // Blank cells are literal (no formula), so they must remain null → 0 — the
    // sentinel change must not affect them.
    const m = { aligns: [null, null], rows: [['x', 'y'], ['', '4'], ['2', '6']] };
    assert.equal(computeTable(m, '@2$2=@2$1+10')[1][1], '10');  // blank @2$1 reads as 0
  });

  test('table: range aggregate over an errored cell propagates #ERR (another cell) — not a partial sum', () => {
    // vsum must not silently skip an errored cell the way it skips blank cells.
    const m = { aligns: [null, null, null], rows: [
      ['a', 'b', 'sum'],
      ['1', '', ''],
      ['', '', ''],
    ] };
    // @2$2 errors (undefined variable); vsum(@2$2..@2$3) covers that cell.
    const out = computeTable(m, '@2$2=bad_var :: @3$3=vsum(@2$2..@2$3)', {});
    assert.ok(/^#ERR/.test(out[1][1]), 'errored source cell: ' + out[1][1]);
    assert.equal(out[2][2], '#ERR (another cell)',
      'range aggregate over errored cell must propagate the error, not silently sum around it');
  });

  test('table: field formula overrides column formula regardless of source order', () => {
    // footer-total idiom: column formula fills all data rows (incl. the total row,
    // where it would be 0*0); a field formula overrides just the total cell. Field
    // written FIRST, column SECOND — the field still wins (Org precedence rule).
    const m = { aligns: [null, null, null, null], rows: [
      ['Item', 'Qty', 'Price', 'Total'],
      ['a', '2', '3', ''], ['b', '5', '4', ''], ['Sum', '', '', ''],
    ] };
    const out = computeTable(m, '@4$4=vsum(@2$4..@3$4) :: $4=$2*$3');
    assert.equal(out[1][3], '6');
    assert.equal(out[2][3], '20');
    assert.equal(out[3][3], '26');   // 6+20, not 0*0
  });

  test('table: non-formula cells preserved verbatim', () => {
    const out = computeTable(tblModel(), '$3=$1*$2');
    assert.equal(out[1][0], 'a');
    assert.equal(out[2][0], 'b');
  });

  // Regression for the "✏ markdown" editor data-loss fix: a #+TBLFM: line appended on its
  // own line under the grid (the text the block-aware commit now produces) must be extracted,
  // computed, and survive a serialize round-trip — the downstream contract the DOM fix relies on.
  const { extractTblfm, stripTblfm } = c;
  test('table: appended #+TBLFM line extracts, computes, and round-trips', () => {
    const text =
      '| Qty | Price | Total |\n| --- | --- | --- |\n| 2 | 5 | |\n| 3 | 4 | |\n#+TBLFM: $3=$1*$2';
    const tblfm = extractTblfm(text);
    assert.equal(tblfm, '$3=$1*$2');                 // appended line is found, not dropped
    const model = c.parseTable(stripTblfm(text));      // grid parses without the formula line
    assert.equal(model.rows[0].join('|'), 'Qty|Price|Total');
    const computed = computeTable(model, tblfm);       // rows: [header, 2|5, 3|4] (separator dropped)
    assert.equal(computed[1][2], '10');                // 2*5
    assert.equal(computed[2][2], '12');                // 3*4
    const out = c.serializeTable({ aligns: model.aligns, rows: computed }) + '\n#+TBLFM: ' + tblfm;
    assert.equal(extractTblfm(out), '$3=$1*$2');       // formula still present after re-serialize
    assert.ok(out.includes('| 2 | 5 | 10 |'));
  });
}
