
// ─── #1296: spreadsheet paste → points with tagged number properties ───
// The data people HAVE is often a table (a budget sheet, a CSA list, a decklist), and the Markdown
// import (#1265) reads TEXT, not columns. Pasting a TSV/CSV lands each row as a
// point under a heading, with each column attached as a {prop key: value}, so the shipped + Total
// door (#1281) totals a number column on the spot — the import bridge and the property wall solved
// in one gesture. Pure + Node-testable; the DOM half is one branch in doImport.

// Normalize a decoded cell value while preserving literal quotes.
// importSplitRows already removed CSV/TSV quoting. Reduce currency, thousands, and percent formats
// to bare numbers ("$3,200.00" → "3200.00", "45%" → "45"). Other text is trimmed.
function importCellValue(v) {
  const s = unguardCsvCell(String(v == null ? '' : v).trim());
  // #1733: the shapes readNumber reads, minus a duration (1:15 stays as written, and reads as hours)
  return readNumber(s) !== null && parseDuration(s) === null ? s.replace(/[^\d.eE-]/g, '') : s;
}
// A header cell → a property key the engine can reference (evalMath idents are [a-z0-9_], and
// sum(key) must resolve). "Unit Cost" → "unit_cost", "Cost ($)" → "cost", "Café" → "cafe". Empty → ''.
// #1845: a header in another script ("Цена") keeps its letters rather than becoming colN; the
// engine cannot sum it by name, but the column keeps the name the sheet gave it.
function importKeyName(h) {
  const s = String(h == null ? '' : h).trim().toLowerCase();
  const folded = s.normalize('NFD').replace(/\p{M}+/gu, '');
  return (/^[\x00-\x7f]*$/.test(folded) ? folded : s).replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_+|_+$/g, '');
}
// #1845: undo csvCell's formula guard, so an exported cell imports as it was written. Only the exact
// shape the guard adds: a quote before = + - @ that does not read as a number.
function unguardCsvCell(s) {
  return /^'[=+\-@]/.test(s) && readNumber(s.slice(1)) === null ? s.slice(1) : s;
}
import { importSplitRows, importSplitRow, sniffDelimited } from '../../core/delimited.mjs';
// Parse a delimited table into ONE heading subtree: row 1 is the header (its columns name the props),
// each later row becomes a child point whose text is the first column and whose other columns are
// {prop key: value} tokens (promoteLoadedShorthand turns those into real props on insert). Numeric
// columns thus become number properties a + Total / check reads. Returns { points, skipped } to match
// markdownToPoints so it rides the same appendOpmlSubtrees path. delim from sniffDelimited.
function tableToPoints(text, delim) {
  const rows = importSplitRows(text, delim);
  if (rows.length < 2) return { points: [], skipped: [] };
  const ncol = Math.max(...rows.map(r => r.length));   // #1845: a cell past the header is kept, under colN
  const used = new Set();
  const keys = Array.from({ length: ncol }, (_, i) => rows[0][i] || '').map((h, i) => {
    if (i === 0) return null;                                   // column 0 is the point text, not a prop
    let k = importKeyName(h) || ('col' + (i + 1));
    let base = k, n = 2; while (used.has(k)) k = base + '_' + n++;  // de-dupe collided keys
    used.add(k); return k;
  });
  const heading = mkNode('## Imported table', 'h2');
  for (let r = 1; r < rows.length; r++) {
    const cells = rows[r];
    let t = unguardCsvCell((cells[0] || '').trim()) || ('Row ' + r);
    const direct = [];
    for (let c = 1; c < ncol; c++) {
      const v = importCellValue(cells[c] || '');
      if (v === '') continue;
      if (DATE_KEYS.has(keys[c]) && parseDueDate(v) !== null) {
        t += ' {date ' + keys[c] + ': ' + v + '}';
        continue;
      }
      // #1700: a brace in the value would close (x}y) or unbalance the {prop} token, so write the prop
      // the token would have promoted to, through the same propDeclParts gate. A reserved key keeps the token.
      const pd = /[{}]/.test(v) && propDeclParts('prop ' + keys[c] + ': ' + v);
      if (pd) direct.push(pd); else t += ' {prop ' + keys[c] + ': ' + v + '}';
    }
    const pt = mkNode(t, 'ul');
    for (const pd of direct) setProp(pt, pd.key, pd.val);
    heading.children.push(pt);
  }
  return heading.children.length ? { points: [heading], skipped: [] } : { points: [], skipped: [] };
}
