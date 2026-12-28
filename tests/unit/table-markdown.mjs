import assert from 'node:assert/strict';

export function registerTableMarkdownTests({ test, c, host, fnBody, _src }) {
  // ── static markdown tables: render anywhere (Bases PR 1) ───────────────────
  // mdToHtml learns GFM pipe tables → a static read-only <table>. The pins lock the
  // false-positive guard (the delimiter row), alignment, formula compute + #+TBLFM
  // HIDING, and the edit-raw / render-pretty contract (recipe consumed from RENDER
  // yet still present in the SOURCE text — mdToHtml never mutates node.text).
  const { tableDelimCells, renderStaticTable, mdToHtml } = c;

  test('tableDelimCells: valid delimiter rows return the cell count', () => {
    assert.equal(tableDelimCells('| --- | --- |'), 2);   // outer pipes
    assert.equal(tableDelimCells('--- | ---'), 2);        // outer pipes optional
    assert.equal(tableDelimCells('| :-- | :-: | --: |'), 3); // alignment colons
    assert.equal(tableDelimCells('|---|'), 1);
  });

  test('tableDelimCells: false-positive guard — non-delimiters return -1', () => {
    assert.equal(tableDelimCells('---'), -1);             // no pipe → stays a thematic break
    assert.equal(tableDelimCells('| a | b |'), -1);       // cells aren't dashes/colons
    assert.equal(tableDelimCells('just prose'), -1);
    assert.equal(tableDelimCells('| -- x -- |'), -1);     // junk inside a cell
    assert.equal(tableDelimCells(''), -1);
    assert.equal(tableDelimCells(null), -1);
  });

  test('mdToHtml: a pipe table with a matching delimiter renders a static <table>', () => {
    const html = mdToHtml('| a | b |\n| --- | --- |\n| 1 | 2 |');
    assert.ok(html.includes('class="md-table-static"'));         // reuses base CSS, distinct hook
    assert.ok(html.includes('<table class="md-table">'));
    assert.ok(html.includes('<th class="mt-cell mt-headcell">a</th>')); // header is <th>
    assert.ok(html.includes('<td class="mt-cell">1</td>'));             // body is <td>
  });

  test('mdToHtml: delimiter colons drive per-column text-align', () => {
    const html = mdToHtml('| L | C | R |\n| :-- | :-: | --: |\n| 1 | 2 | 3 |');
    assert.ok(html.includes('mt-a-center'));   // :-: → center
    assert.ok(html.includes('mt-a-right'));    // --: → right
    assert.ok(!html.includes('mt-a-left'));    // left is the default, no class emitted
  });

  test('mdToHtml: cell content renders inline markdown (not raw)', () => {
    const html = mdToHtml('| h |\n| --- |\n| **bold** |');
    assert.ok(html.includes('<strong>bold</strong>'));
  });

  test('mdToHtml: #+TBLFM computes the grid and is HIDDEN from the render, but stays in source', () => {
    const src =
      '| Qty | Price | Total |\n| --- | --- | --- |\n| 2 | 5 | |\n| 3 | 4 | |\n#+TBLFM: $3=$1*$2';
    const html = mdToHtml(src);
    assert.ok(html.includes('>10</td>'));    // 2*5 computed
    assert.ok(html.includes('>12</td>'));    // 3*4 computed
    assert.ok(html.includes('mt-computed')); // computed cells Σ-tagged read-only
    assert.ok(!html.includes('TBLFM'));      // recipe line consumed from the RENDER
    assert.ok(src.includes('#+TBLFM: $3=$1*$2')); // …yet untouched in the SOURCE (edit-raw model)
  });

  test('mdToHtml: false-positive guards — prose with pipes / a thematic break do NOT become tables', () => {
    assert.ok(!mdToHtml('a | b\nc | d').includes('<table'));      // no delimiter row
    const hr = mdToHtml('Summary\n---');
    assert.ok(hr.includes('<hr'));                                 // `---` stays a thematic break
    assert.ok(!hr.includes('<table'));
  });

  test('mdToHtml: list markers win over table detection (GFM precedence)', () => {
    const html = mdToHtml('- a | b\n- c | d');
    assert.ok(html.includes('<ul'));
    assert.ok(!html.includes('<table'));
  });

  test('mdToHtml: a table renders mid-point (not just on line 1)', () => {
    const html = mdToHtml('Intro paragraph\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\nOutro');
    assert.ok(html.includes('Intro paragraph'));
    assert.ok(html.includes('<table class="md-table">'));
    assert.ok(html.includes('Outro'));
  });

  test('renderStaticTable: marks formula cells read-only (Σ) and computes their value', () => {
    const html = renderStaticTable('| A | B |\n| --- | --- |\n| 2 | |\n#+TBLFM: $2=$1*10');
    assert.ok(html.includes('<td class="mt-cell mt-computed">20</td>'));
  });

  // ── Bases PR 2a: starter grid · non-destructive convert · OPML base type ───
  const { starterTableText, planBaseConvert } = c;

  test('starterTableText: N×M emits valid pipe-table markdown (header + delimiter + body)', () => {
    const md = starterTableText(3, 4);          // 3 total rows (1 header + 2 body) × 4 cols
    const lines = md.split('\n');
    assert.equal(lines.length, 4);              // header + delimiter + 2 body rows
    assert.equal(tableDelimCells(lines[1]), 4); // delimiter row has 4 cells
    const model = c.parseTable(md);
    assert.equal(model.aligns.length, 4);       // 4 columns
    assert.equal(model.rows.length, 3);         // header + 2 body (delimiter dropped by parseTable)
    assert.equal(model.rows[0].join('|'), 'Column 1|Column 2|Column 3|Column 4');
  });

  test('starterTableText: the @table starter renders via PR 1 static path', () => {
    const html = mdToHtml(starterTableText(2, 2));
    assert.ok(html.includes('<table class="md-table">'));
    assert.ok(html.includes('class="md-table-static"'));
  });

  test('starterTableText: clamps to sane bounds (min header, max 8×8)', () => {
    assert.equal(starterTableText(1, 1).split('\n').length, 2); // header + delimiter, no body
    const big = c.parseTable(starterTableText(99, 99));
    assert.equal(big.aligns.length, 8);          // cols clamped to 8
    assert.equal(big.rows.length, 8);            // 8 total rows (header + 7 body)
  });

  test('planBaseConvert: empty point converts IN PLACE (no data loss path needed)', () => {
    const plan = planBaseConvert('   ', 'STARTER');
    assert.equal(plan.mode, 'in-place');
    assert.equal(plan.text, 'STARTER');
  });

  test('#922 header defaults: a new base lands the caret on the HEADER cell (name columns first)', () => {
    const fnb = fnBody(_src, 'focusNewBase');
    assert.ok(/mtFocusCell\(base, 0, 0\)/.test(fnb), 'focus lands on the first header cell (r0/c0), not the data row');
    assert.ok(!/mtFocusCell\(base, 1, 0\)/.test(fnb), 'the old data-cell target is gone');
    assert.ok(/name/i.test(fnb) && /announce\(/.test(fnb), 'the announcement tells the user to name the column');
  });

  test('planBaseConvert: content-bearing point keeps text, base inserted AFTER (the data-loss fix)', () => {
    const plan = planBaseConvert('My notes', 'STARTER');
    assert.equal(plan.mode, 'after');
    assert.equal(plan.insert, 'STARTER');
    assert.equal(plan.text, undefined);          // original text is NOT overwritten
  });

  // ── PR 3 promote: planTablePromote splits a point around its static table ──────
  const PROMOTE_TEXT = 'Intro prose\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n#+TBLFM: $2=$1*2\n\nTrailing prose';

  test('findFirstTableRange: locates the table block (matches planTablePromote input)', () => {
    const r = c.findFirstTableRange(PROMOTE_TEXT);
    assert.deepEqual(host(r), { l0: 2, l1: 6 });             // same range the menu door feeds promote
    const plan = c.planTablePromote(PROMOTE_TEXT, r.l0, r.l1);
    assert.equal(plan.table, '| A | B |\n| --- | --- |\n| 1 | 2 |\n#+TBLFM: $2=$1*2');
  });

  test('findFirstTableRange: null when the point holds no table (menu item is hidden)', () => {
    assert.equal(c.findFirstTableRange('just prose\nmore prose'), null);
    assert.equal(c.findFirstTableRange('- a list item\n- another'), null);  // list markers win
    assert.equal(c.findFirstTableRange(''), null);
  });

  test('planTablePromote: table-in-the-middle → before / table (incl. TBLFM) / after, blank lines trimmed', () => {
    const plan = c.planTablePromote(PROMOTE_TEXT, 2, 6);   // lines 2..5 = grid + recipe
    assert.equal(plan.before, 'Intro prose');              // trailing blank line trimmed
    assert.equal(plan.table, '| A | B |\n| --- | --- |\n| 1 | 2 |\n#+TBLFM: $2=$1*2');
    assert.equal(plan.after, 'Trailing prose');            // leading blank line trimmed
  });

  test('planTablePromote: table-at-the-end → before / table, empty after', () => {
    const text = 'Notes\n| A |\n| --- |\n| 1 |';
    const plan = c.planTablePromote(text, 1, 4);
    assert.equal(plan.before, 'Notes');
    assert.equal(plan.after, '');
  });

  test('planTablePromote: point that IS the table → empty before and after', () => {
    const text = '| A |\n| --- |\n| 1 |';
    const plan = c.planTablePromote(text, 0, 3);
    assert.equal(plan.before, '');
    assert.equal(plan.table, text);
    assert.equal(plan.after, '');
  });

  test('planTablePromote: invalid range or non-table block → null (caller bails, no corruption)', () => {
    assert.equal(c.planTablePromote(PROMOTE_TEXT, 0, 2), null);   // prose lines, not a table
    assert.equal(c.planTablePromote(PROMOTE_TEXT, 2, 99), null);  // range past the end
    assert.equal(c.planTablePromote(PROMOTE_TEXT, 6, 2), null);   // inverted range
    assert.equal(c.planTablePromote('', 0, 1), null);             // empty text
  });

  // ── table-aware paste: a pasted markdown table lands as ONE point ─────────────
  // #1584: these pinned splitPastedPoints, a flat twin of the paste that nothing called. They now pin
  // parseMLlines, which handlePaste DOES call. Measured on 20,009 seeded pastes before the switch: the
  // two grouped every table block identically (1,926 blocks, 0 differences); the flat list differed in
  // 68% of pastes, every one of them parseMLlines doing its own job (list markers, indentation, trim).
  const { parseMLlines, tableBlockEnd } = c;
  // the paste's top-level points as text, failing if any of them nested (none of these should)
  const pastePoints = (text) => host(parseMLlines(text.split('\n'))).map(it => {
    assert.deepEqual(it.children, [], `"${it.text}" must land as a top-level point`);
    return it.text;
  });

  test('paste (parseMLlines): a pure table paste → ONE point (grid + trailing #+TBLFM intact)', () => {
    const text = '| A | B |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |\n#+TBLFM: $2=$1*2';
    assert.deepEqual(pastePoints(text), [text]); // single grouped entry, recipe line included
  });

  test('paste (parseMLlines): a base "Copy as markdown" block → one static-table point', () => {
    const text = '| Name | Qty |\n| --- | --- |\n| Apple | 3 |';
    assert.deepEqual(pastePoints(text), [text]);
  });

  test('paste (parseMLlines): prose + table + prose → prose split into points, table grouped as one', () => {
    const text = 'Intro line\nSecond line\n| A | B |\n| --- | --- |\n| 1 | 2 |\nAfter line';
    assert.deepEqual(pastePoints(text), [
      'Intro line',
      'Second line',
      '| A | B |\n| --- | --- |\n| 1 | 2 |',
      'After line',
    ]);
  });

  test('paste (parseMLlines): two blank-separated tables → two grouped entries (blank is not a point)', () => {
    const t1 = '| A |\n| --- |\n| 1 |';
    const t2 = '| X | Y |\n| --- | --- |\n| 9 | 8 |';
    assert.deepEqual(pastePoints(t1 + '\n\n' + t2), [t1, t2]); // blank line ends the first block
  });

  test('paste (parseMLlines): plain multi-line non-table text → one entry per line (unchanged)', () => {
    assert.deepEqual(pastePoints('alpha\nbeta\ngamma'), ['alpha', 'beta', 'gamma']);
  });

  test('paste (parseMLlines): prose-with-pipes is NOT a table (GFM-strict, no delimiter row)', () => {
    const text = 'a | b | c\nd | e | f'; // looks tabular but the 2nd line is not a :?-+:? delimiter
    assert.deepEqual(pastePoints(text), ['a | b | c', 'd | e | f']);
  });

  test('paste (parseMLlines): what the flat twin never did, list markers strip and indentation nests', () => {
    const tree = host(parseMLlines('- one\n  - two\n| A |\n| --- |\n| 1 |'.split('\n')));
    assert.deepEqual(tree.map(t => t.text), ['one', '| A |\n| --- |\n| 1 |'], 'a table after a list starts a new top-level point');
    assert.deepEqual(tree[0].children.map(t => t.text), ['two'], 'the indented item nests under the one above it');
  });

  test('tableBlockEnd: returns the block end (with #+TBLFM); -1 when no table starts at i', () => {
    const lines = 'pre\n| A |\n| --- |\n| 1 |\n#+TBLFM: $1=1\npost'.split('\n');
    assert.equal(tableBlockEnd(lines, 0), -1); // "pre" is not a table start
    assert.equal(tableBlockEnd(lines, 1), 5);  // header(1)+delim(2)+row(3)+TBLFM(4) → end 5
    assert.equal(tableBlockEnd(lines, 5), -1); // "post" is not a table start
  });

  test('OPML: a base node serializes with _type="base"', () => {
    const root = c.mkRoot();
    root.children.push(c.mkNode(starterTableText(2, 2), 'base'));
    const xml = c.toOpml(root);
    assert.ok(xml.includes('_type="base"'));     // rename reaches the storage format
    assert.ok(!/_type="table"/.test(xml));       // no stray legacy type
  });
}
