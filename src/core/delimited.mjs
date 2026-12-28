// Read delimited text into rows, RFC 4180 style (#1700). A cell that OPENS with a quote may hold the
// delimiter, a doubled quote ("" = one ") or a newline, so our own CSV export and Excel's TSV clipboard
// (both quote a multi-line cell) read back as one cell, not two points. Quotes elsewhere are literal
// (5" pipe). Blank lines are dropped. Pure.
function importSplitRows(text, delim) {
  const s = String(text == null ? '' : text).replace(/\r\n?/g, '\n');
  const rows = []; let row = [], cur = '', q = false;
  const cell = () => { row.push(cur.trim()); cur = ''; };
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) { if (ch === '"') { if (s[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"' && !cur.trim()) { cur = ''; q = true; }
    else if (ch === delim) cell();
    else if (ch === '\n') { cell(); rows.push(row); row = []; }
    else cur += ch;
  }
  cell(); rows.push(row);
  return rows.filter(r => r.length > 1 || r[0]);
}
// One delimited line (the first row of it).
// test hook: only tests/test.mjs calls it; the importer splits whole texts with importSplitRows.
function importSplitRow(line, delim) {
  return importSplitRows(line, delim)[0] || [''];
}
// Does this text look like a delimited table? Returns the delimiter ('\t' or ',') or null. Strict on
// purpose: 2+ non-blank lines, 2+ columns, and a column count the FIRST row shares with all but at
// most one other row (a real table is rectangular; prose with commas is not). Tab wins over comma
// (a paste with tabs is unambiguously a sheet). Runs only inside the Import dialog, after the OPML
// sniff and BEFORE Markdown, so a `#`/`-`/`|` Markdown doc (1 column under these delimiters) is untouched.
function sniffDelimited(text) {
  for (const delim of ['\t', ',']) {
    const rows = importSplitRows(text, delim);
    if (rows.length < 2) continue;
    // #1700: two rows of two cells is rectangular by accident for prose ("Dear Bob, thanks for lunch").
    // With one data row, a comma table must not read as sentences: no cell of 3+ words or ending . ! ?
    // A cell that opens with a quote is CSV evidence prose lacks (our own export quotes), so it waives this.
    if (delim === ',' && rows.length === 2 && !/(^|,)\s*"/m.test(String(text)) && rows.flat().some(c => /\S\s+\S+\s+\S/.test(c) || /[.!?]$/.test(c))) continue;
    const counts = rows.map(r => r.length);
    const cols = counts[0];
    if (cols >= 2 && counts.filter(c => c === cols).length >= Math.max(2, rows.length - 1)) return delim;
  }
  return null;
}
export { importSplitRows, importSplitRow, sniffDelimited };
