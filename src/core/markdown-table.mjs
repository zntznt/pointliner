// ─── tables (model ↔ markdown) ───────────────────────────────────────────────
// A table node stores standard markdown-table text in node.text; the builder
// widget parses it to {aligns, rows} (rows[0] is the header) and re-serializes.

function mtSplitRow(line) {
  let s = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  const cells = []; let cur = '';
  for (let i = 0; i < s.length; i++) {
    // Inverse of serializeTable's esc, which only ever produces \\ and \|. Unescape
    // exactly those two; any other backslash is literal content (a Windows path like
    // C:\new\dir, a LaTeX snippet) and must be preserved, matching GFM (where `\`
    // only escapes the pipe inside a table cell).
    if (s[i] === '\\' && (s[i+1] === '\\' || s[i+1] === '|')) { cur += s[i+1]; i++; }
    else if (s[i] === '|') { cells.push(cur.trim()); cur = ''; }
    else cur += s[i];
  }
  cells.push(cur.trim());
  return cells;
}

function parseTable(text) {
  const lines = (text || '').split('\n').filter(l => l.trim() !== '');
  if (!lines.length || !lines[0].includes('|')) return null;
  const header = mtSplitRow(lines[0]);
  let aligns = header.map(() => null), bodyStart = 1;
  if (lines[1] && /^[\s|:-]+$/.test(lines[1]) && lines[1].includes('-')) {
    aligns = mtSplitRow(lines[1]).map(s => {
      const l = s.startsWith(':'), r = s.endsWith(':');
      return l && r ? 'center' : r ? 'right' : l ? 'left' : null;
    });
    bodyStart = 2;
  }
  const ncols = Math.max(header.length, aligns.length, 1);
  const pad = row => { while (row.length < ncols) row.push(''); return row.slice(0, ncols); };
  const rows = [pad(header.slice())];
  for (let i = bodyStart; i < lines.length; i++) {
    if (!lines[i].includes('|')) continue; // skip non-pipe rows (not valid table syntax)
    rows.push(pad(mtSplitRow(lines[i])));
  }
  while (aligns.length < ncols) aligns.push(null);
  return { aligns: aligns.slice(0, ncols), rows };
}

function serializeTable(t) {
  const esc = c => (c || '').replace(/\\/g,'\\\\').replace(/\|/g,'\\|').replace(/\n/g,' ');
  const sep = t.aligns.map(a => a==='center'?':---:':a==='right'?'---:':a==='left'?':---':'---');
  const out = [
    '| ' + t.rows[0].map(esc).join(' | ') + ' |',
    '| ' + sep.join(' | ') + ' |',
  ];
  for (let i = 1; i < t.rows.length; i++) out.push('| ' + t.rows[i].map(esc).join(' | ') + ' |');
  return out.join('\n');
}
export { mtSplitRow, parseTable, serializeTable };
