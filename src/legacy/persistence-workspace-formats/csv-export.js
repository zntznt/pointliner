
// ─── #1310: CSV export, the OUT-seam mirror of the spreadsheet paste (#1296) ───
// A section of
// rows becomes a .csv an accountant or a spreadsheet opens: columns are the properties, one row per
// point, values frozen. The exact inverse of importSplitRow, so an exported file round-trips back
// through the paste importer. Pure string builders, Node-testable.
function csvCell(v) {
  let s = String(v == null ? '' : v);
  // #1699: OWASP CSV injection guard. A cell a spreadsheet would read as a formula gets a leading ',
  // so a shared document's `=HYPERLINK(...)` title stays text. A plain number (-5, +3) is left alone.
  if (/^[=+\-@\t\r]/.test(s) && readNumber(s) === null) s = "'" + s;   // #1733: a number is one as the app reads it
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;   // quote + double-up, like sheet CSV
}
function rowsToCsv(rows) {
  return (rows || []).map(r => (r || []).map(csvCell).join(',')).join('\r\n');   // CRLF: the convention Excel expects
}
// A point's child rows → [headerRow, ...dataRows], or null when there is no table to export (fewer than
// two rows, or no properties). Columns are the UNION of every data property key (dataPropKeys) across the rows (so a row
// missing one gets an empty cell), preceded by a `name` column holding each point's title cleaned of
// pills, props and markdown markers. Row order is document order; column order is first-seen.
function sectionToCsvRows(node, states) {
  const kids = ((node && node.children) || []).filter(c => c && typeof c.text === 'string');
  if (kids.length < 2) return null;
  const keys = [], seen = new Set();
  for (const c of kids) for (const key of dataPropKeys(c)) {   // #1671: skip app bookkeeping (created/edited/check), as the row shape does
    const k = key.trim(); const lk = k.toLowerCase();
    if (k && !seen.has(lk)) { seen.add(lk); keys.push(k); }
  }
  if (!keys.length) return null;
  const rows = [['name', ...keys]];
  for (const c of kids) {
    const val = k => {
      const p = (c.props || []).find(x => (x.key || '').trim().toLowerCase() === k.toLowerCase());
      if (!p) return '';
      const ev = propFormulaValue(k, p.val, rowPropVars(c));   // #1317/#1656/#1699: freeze a formula to its value, as the chip shows it
      return ev !== null ? String(ev) : p.val;
    };
    rows.push([auditTitle(c.text), ...keys.map(val)]);
  }
  return rows;
}
