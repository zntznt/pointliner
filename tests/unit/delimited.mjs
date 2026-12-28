import assert from 'node:assert/strict';

export function registerDelimitedTests({ test, c, host, nonEmpty }) {
  // ── #1296 spreadsheet paste → points with tagged number properties ──────────
  test('#1296 importCellValue: currency/thousands/percent reduce to a bare number; other cells stay text', () => {
    assert.equal(c.importCellValue('$3,200.00'), '3200.00', 'a currency-and-thousands cell becomes a number a sum can read');
    assert.equal(c.importCellValue('1,234'), '1234', 'thousands separators dropped');
    assert.equal(c.importCellValue('45%'), '45', 'a percent becomes its number');
    assert.equal(c.importCellValue('-5'), '-5', 'a negative keeps its sign');
    assert.equal(c.importCellValue('  "quoted"  '), '"quoted"', 'a decoded cell keeps literal quotes');
    assert.equal(c.importCellValue('3 apples'), '3 apples', 'a number with text stays text (not 3)');
    assert.equal(c.importCellValue('v2'), 'v2', 'a label with a digit stays text');
    assert.equal(c.importCellValue(''), '', 'an empty cell is empty');
  });

  test('#1296 importKeyName: a header becomes an engine-safe property key', () => {
    assert.equal(c.importKeyName('Unit Cost'), 'unit_cost', 'spaces become underscores, lowercased');
    assert.equal(c.importKeyName('Cost ($)'), 'cost', 'punctuation trimmed to a clean key');
    assert.equal(c.importKeyName('  Qty  '), 'qty');
    assert.equal(c.importKeyName('($)'), '', 'a key with no word characters is empty');
  });

  test('#1296 importSplitRow: tab is a plain split; comma is quote-aware', () => {
    assert.deepEqual(host(c.importSplitRow('a\tb\tc', '\t')), ['a', 'b', 'c'], 'tab split');
    assert.deepEqual(host(c.importSplitRow('a,b,c', ',')), ['a', 'b', 'c'], 'comma split');
    assert.deepEqual(host(c.importSplitRow('a,"b, c",d', ',')), ['a', 'b, c', 'd'], 'a quoted comma stays inside its cell');
    assert.deepEqual(host(c.importSplitRow('a,"he said ""hi""",b', ',')), ['a', 'he said "hi"', 'b'], 'a doubled quote is one literal quote');
  });

  test('#1296 sniffDelimited: rectangular tab/comma tables detected; prose and Markdown are not', () => {
    assert.equal(c.sniffDelimited('Item\tCost\nCabinets\t3200\nSink\t540'), '\t', 'a TSV paste is a table');
    assert.equal(c.sniffDelimited('Item,Cost\nCabinets,3200\nSink,540'), ',', 'a CSV paste is a table');
    assert.equal(c.sniffDelimited('Hello, world. This is prose, with commas.'), null, 'one line of prose is not a table');
    assert.equal(c.sniffDelimited('# A heading\n- a list item\n- another'), null, 'Markdown is not a delimited table');
    assert.equal(c.sniffDelimited('just one column\nsecond row\nthird row'), null, 'a single column is not a table');
  });

  test('#1296 tableToPoints: rows become points under one heading; number columns emit numeric {prop} tokens', () => {
    const src = 'Item\tCost\tQty\tRoom\nCabinets\t$3,200\t2\tKitchen\nCountertop\t1800\t1\tKitchen\nSink\t540\t1\tBath';
    const { points } = c.tableToPoints(src, '\t');
    assert.equal(points.length, 1, 'the whole table lands under ONE heading');
    const head = points[0];
    assert.match(head.text, /^##\s/, 'the parent is a heading, so the + Total door can appear on it (deriveTypeFromText → h2)');
    assert.equal(nonEmpty(head.children, 'table rows').length, 3, 'one point per data row (header row excluded)');
    // First column is the point text; each later column is a {prop key: value} promoteLoadedShorthand
    // turns into a real prop. A numeric cell is normalized to a bare number (so a sum reads it); a text
    // cell stays text (so it gets no + Total door). Header cells become engine-safe keys.
    assert.equal(head.children[0].text, 'Cabinets {prop cost: 3200} {prop qty: 2} {prop room: Kitchen}',
      'currency normalized to a number, qty numeric, Room kept as text; keys lowercased');
    // The header row is never a data point, and an empty cell contributes no token.
    const { points: p2 } = c.tableToPoints('Item,Cost\nOnly,\n', ',');
    assert.equal(p2[0].children[0].text, 'Only', 'an empty cost cell adds no {prop} token');
  });

  test('#1700 delimited import: quoted multi-line cells, a } in a value, and two lines of prose', () => {
    // 1. A quoted cell may hold a newline (our CSV export and Excel's TSV clipboard both do this).
    assert.deepEqual(host(c.importSplitRows('name,notes\nx,"line1\nline2"\ny,z', ',')),
      [['name', 'notes'], ['x', 'line1\nline2'], ['y', 'z']], 'a quoted newline stays inside its cell');
    assert.deepEqual(host(c.importSplitRows('a\tb\n"one\ntwo"\tc', '\t')), [['a', 'b'], ['one\ntwo', 'c']], 'TSV quotes a multi-line cell too');
    assert.deepEqual(host(c.importSplitRow('5" pipe,x', ',')), ['5" pipe', 'x'], 'a quote inside a cell is literal');
    const kids = c.tableToPoints('name,notes\nx,"line1\nline2"\ny,z', ',').points[0].children;
    assert.equal(kids.length, 2, 'two data rows, not three points');
    assert.equal(kids[0].text, 'x {prop notes: line1\nline2}', 'the multi-line value rides one {prop} token');
    // 2. A brace in a value is written to the sidecar, not into the {prop} token it would break.
    const r = c.tableToPoints('name,val,n\nr,x}y,2', ',').points[0].children[0];
    assert.equal(r.text, 'r {prop n: 2}', 'nothing of the braced value is left in the text');
    assert.deepEqual(host(r.props), [{ key: 'val', val: 'x}y' }], 'the value survives whole as a property');
    // 3. Two lines of prose are not a table; a two-line table still is, and our own export round-trips.
    assert.equal(c.sniffDelimited('Dear Bob, thanks for lunch\nSee you soon, Al'), null, 'a two-line note is prose');
    assert.equal(c.sniffDelimited('Item,Cost\nSink,540'), ',', 'a two-line table is still a table');
    const csv = c.rowsToCsv([['name', 'notes'], ['Sink', 'two lines,\nand a "quote"']]);
    assert.equal(c.sniffDelimited(csv), ',', 'the export sniffs as a table');
    assert.equal(c.tableToPoints(csv, ',').points[0].children[0].text, 'Sink {prop notes: two lines,\nand a "quote"}', 'the export round-trips');
  });
}
