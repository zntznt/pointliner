import assert from 'node:assert/strict';

export function registerTableFormulaEditingTests({ test, c }) {
  // ── column aggregate formula builder (UXP-3) ──────────────────────────────
  const { mtBuildAggFormula, mtHasFooter, mtColAggKind, aggKindLabel } = c;

  test('mtBuildAggFormula: add sum for column 2', () => {
    assert.equal(mtBuildAggFormula('', 2, 'sum'), '@>$2=vsum(@2$2..@-1$2)');
  });

  test('mtBuildAggFormula: avg maps to vmean', () => {
    assert.equal(mtBuildAggFormula('', 3, 'avg'), '@>$3=vmean(@2$3..@-1$3)');
  });

  test('mtBuildAggFormula: count / min / max map correctly', () => {
    assert.equal(mtBuildAggFormula('', 1, 'count'), '@>$1=vcount(@2$1..@-1$1)');
    assert.equal(mtBuildAggFormula('', 1, 'min'),   '@>$1=vmin(@2$1..@-1$1)');
    assert.equal(mtBuildAggFormula('', 1, 'max'),   '@>$1=vmax(@2$1..@-1$1)');
  });

  test('mtBuildAggFormula: replaces existing formula for the same column', () => {
    assert.equal(
      mtBuildAggFormula('@>$2=vsum(@2$2..@-1$2)', 2, 'avg'),
      '@>$2=vmean(@2$2..@-1$2)',
    );
  });

  test('mtBuildAggFormula: fn=none removes the formula', () => {
    assert.equal(mtBuildAggFormula('@>$2=vsum(@2$2..@-1$2)', 2, 'none'), '');
  });

  test('mtBuildAggFormula: preserves unrelated column formulas', () => {
    const existing = '@>$1=vsum(@2$1..@-1$1) :: @>$3=vmax(@2$3..@-1$3)';
    const result = mtBuildAggFormula(existing, 2, 'count');
    assert.ok(result.includes('@>$1=vsum(@2$1..@-1$1)'));
    assert.ok(result.includes('@>$3=vmax(@2$3..@-1$3)'));
    assert.ok(result.includes('@>$2=vcount(@2$2..@-1$2)'));
  });

  // ── tblfmGetAssign / tblfmSetAssign (UXP-3 Part B: the formula dialog's core) ─

  test('tblfmSetAssign: set on empty TBLFM', () => {
    assert.equal(c.tblfmSetAssign('', '$3', '$1*$2'), '$3=$1*$2');
    assert.equal(c.tblfmSetAssign(null, '@2$3', '@2$1+10'), '@2$3=@2$1+10');
  });

  test('tblfmSetAssign: replaces the assignment with the same lhs, keeps others', () => {
    const existing = '$3=$1*$2 :: @>$3=vsum(@2$3..@-1$3)';
    assert.equal(c.tblfmSetAssign(existing, '$3', '$1+$2'),
      '@>$3=vsum(@2$3..@-1$3) :: $3=$1+$2');
  });

  test('tblfmSetAssign: empty expr removes the assignment ("" when none left)', () => {
    assert.equal(c.tblfmSetAssign('$3=$1*$2', '$3', ''), '');
    assert.equal(c.tblfmSetAssign('$3=$1*$2 :: @2$1=5', '$3', '  '), '@2$1=5');
  });

  test('tblfmSetAssign: exact-lhs match — "$3" never touches "@>$3"', () => {
    const footer = '@>$3=vsum(@2$3..@-1$3)';
    assert.equal(c.tblfmSetAssign(footer, '$3', '$1*$2'), footer + ' :: $3=$1*$2');
  });

  test('tblfmGetAssign: returns the expr for the exact lhs, null otherwise', () => {
    const t = '$3=$1*$2 :: @2$1=10 :: @>$2=vsum(@2$2..@-1$2)';
    assert.equal(c.tblfmGetAssign(t, '$3'), '$1*$2');
    assert.equal(c.tblfmGetAssign(t, '@2$1'), '10');
    assert.equal(c.tblfmGetAssign(t, '@>$2'), 'vsum(@2$2..@-1$2)');
    assert.equal(c.tblfmGetAssign(t, '$1'), null);
    assert.equal(c.tblfmGetAssign('', '$1'), null);
  });

  test('tblfmSetAssign round-trips through parseTblfm and computeTable', () => {
    const model = { aligns: ['left','left','left'], rows: [['A','B','C'], ['2','3',''], ['4','5','']] };
    const tblfm = c.tblfmSetAssign('', '$3', '$1*$2');
    const rows = JSON.parse(JSON.stringify(c.computeTable(model, tblfm, {})));
    assert.equal(rows[1][2], '6');
    assert.equal(rows[2][2], '20');
    // a cell formula overrides the column formula for just that cell (Org rule)
    const tblfm2 = c.tblfmSetAssign(tblfm, '@3$3', '99');
    const rows2 = JSON.parse(JSON.stringify(c.computeTable(model, tblfm2, {})));
    assert.equal(rows2[1][2], '6');
    assert.equal(rows2[2][2], '99');
  });

  test('mtHasFooter: false when empty or null', () => {
    assert.equal(mtHasFooter(''), false);
    assert.equal(mtHasFooter(null), false);
  });

  test('mtHasFooter: true when @>$N= formula present', () => {
    assert.equal(mtHasFooter('@>$2=vsum(@2$2..@-1$2)'), true);
  });

  test('mtHasFooter: false for non-footer formulas', () => {
    assert.equal(mtHasFooter('$3=$1*$2'), false);
    assert.equal(mtHasFooter('@2$3=@2$1*@2$2'), false);
  });

  test('mtColAggKind: returns correct fn for each kind', () => {
    assert.equal(mtColAggKind('@>$2=vsum(@2$2..@-1$2)',   2), 'sum');
    assert.equal(mtColAggKind('@>$2=vmean(@2$2..@-1$2)',  2), 'avg');
    assert.equal(mtColAggKind('@>$2=vcount(@2$2..@-1$2)', 2), 'count');
    assert.equal(mtColAggKind('@>$2=vmin(@2$2..@-1$2)',   2), 'min');
    assert.equal(mtColAggKind('@>$2=vmax(@2$2..@-1$2)',   2), 'max');
  });

  test('mtColAggKind: returns none for unrelated column', () => {
    assert.equal(mtColAggKind('@>$1=vsum(@2$1..@-1$1)', 2), 'none');
    assert.equal(mtColAggKind('', 1), 'none');
  });

  test('aggKindLabel: maps each aggregate kind to its footer label', () => {
    assert.equal(aggKindLabel('sum'),   'Sum');
    assert.equal(aggKindLabel('avg'),   'Average');
    assert.equal(aggKindLabel('count'), 'Count');
    assert.equal(aggKindLabel('min'),   'Min');
    assert.equal(aggKindLabel('max'),   'Max');
    assert.equal(aggKindLabel('none'),  '');     // no aggregate → no label
    assert.equal(aggKindLabel(undefined), '');   // defensive
    // composes with mtColAggKind to label a column's footer cell straight from the TBLFM
    assert.equal(aggKindLabel(mtColAggKind('@>$2=vmean(@2$2..@-1$2)', 2)), 'Average');
  });

  // #811: mtColumnLabel — the per-column label the bullet menu's Column options door
  // lists (header text, markdown stripped; a blank or missing header falls back to
  // the positional "Column N" so every column stays pickable).
  test('mtColumnLabel: header text, markdown stripped, blank fallback', () => {
    const model = { aligns: ['left', 'left', 'left'], rows: [['Name', '**HP**', '  ']] };
    assert.equal(c.mtColumnLabel(model, 0), 'Name');
    assert.equal(c.mtColumnLabel(model, 1), 'HP');          // emphasis stripped
    assert.equal(c.mtColumnLabel(model, 2), 'Column 3');    // blank cell → positional
    assert.equal(c.mtColumnLabel(model, 5), 'Column 6');    // out of range → positional
    assert.equal(c.mtColumnLabel({ aligns: [], rows: [] }, 0), 'Column 1');   // no header row
  });

  // #1584: mtAggregateText is the pure half of Calculate (mtApplyAggregate is its DOM door: undo,
  // recompute, repaint, focus, the sentence). These used to call the door and rely on the vm stub to
  // swallow its DOM calls; now they test the text it writes, and nothing is swallowed.
  // We verify the stale-value fix: setting a column to None must blank its total cell, not leave a
  // stale literal.
  const calcCol = (node, colIdx, fn) => { node.text = c.mtAggregateText(node, colIdx, fn); };
  // Helper: minimal node object matching what mtAggregateText expects.
  function makeTblNode(text) {
    return { id: 'n1', text, dice:[], markov:[], math:[], vars:[], grammar:[] };
  }
  // Table with two summed columns; footer row has computed values 8 and 10.
  const TWO_SUM_TEXT =
    '| A | B |\n| --- | --- |\n| 3 | 4 |\n| 5 | 6 |\n| 8 | 10 |\n' +
    '#+TBLFM: @>$1=vsum(@2$1..@-1$1) :: @>$2=vsum(@2$2..@-1$2)';

  test('mtAggregateText: None blanks total cell, footer row stays while other aggregate remains', () => {
    const node = makeTblNode(TWO_SUM_TEXT);
    calcCol(node, 0, 'none');          // clear col A (0-based index 0 = col1 1)
    const tblfm = c.extractTblfm(node.text);
    const model = c.parseTable(c.stripTblfm(node.text));
    const last  = model.rows[model.rows.length - 1];
    assert.equal(last[0], '');                  // col A blanked — no stale '8'
    assert.equal(last[1], '10');                // col B still computed
    assert.equal(mtHasFooter(tblfm), true);     // footer row still present
    assert.equal(mtColAggKind(tblfm, 1), 'none');
    assert.equal(mtColAggKind(tblfm, 2), 'sum');
  });

  test('mtAggregateText: None on both columns removes the footer row entirely', () => {
    const node = makeTblNode(TWO_SUM_TEXT);
    calcCol(node, 0, 'none');
    calcCol(node, 1, 'none');
    const tblfm = c.extractTblfm(node.text);
    assert.equal(mtHasFooter(tblfm), false);    // no formulas left → row gone
    const model = c.parseTable(c.stripTblfm(node.text));
    assert.equal(model.rows.length, 3);         // header + 2 data rows only
  });

  // ── Bases PR 2b: portable copy serializers (frozen markdown vs live recipe) ────
  const { baseFrozenMarkdown, baseRecipeMarkdown } = c;
  // A base with a column formula computing Total = A*B; the target cells are stored
  // blank so the two flavors are clearly distinguishable.
  const BASE_COPY_TEXT =
    '| A | B | Total |\n| --- | --- | --- |\n| 2 | 5 |  |\n| 3 | 4 |  |\n#+TBLFM: $3=$1*$2';

  test('base copy "as markdown": bakes computed values in, drops the #+TBLFM line', () => {
    const out = baseFrozenMarkdown(BASE_COPY_TEXT);
    assert.match(out, /\| 2 \| 5 \| 10 \|/);    // 2*5 computed into the cell
    assert.match(out, /\| 3 \| 4 \| 12 \|/);    // 3*4 computed into the cell
    assert.ok(!/#\+TBLFM/i.test(out));          // frozen snapshot — recipe removed
  });

  test('base copy "with TBLFM": keeps raw literals plus the #+TBLFM recipe', () => {
    const out = baseRecipeMarkdown(BASE_COPY_TEXT);
    assert.match(out, /#\+TBLFM: \$3=\$1\*\$2/); // the live recipe is preserved
    assert.ok(!/\b10\b/.test(out));              // target cells stay raw (uncomputed)
    assert.ok(!/\b12\b/.test(out));
  });
}
