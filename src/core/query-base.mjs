// SV-2: parse the query editor's sort field against the column list. Blank -> null
// (document order). Otherwise a column (its label or field, case-insensitive) plus an
// optional direction word: "Due desc", "cost", "Left asc". Unknown column -> undefined
// (invalid, the dialog preview explains). Pure.
function parseQBaseSort(text, cols) {
  const t = String(text || '').trim();
  if (!t) return null;
  const m = t.match(/^(.*?)(?:\s+(asc|desc))?$/i);
  const name = (m[1] || '').trim().toLowerCase();
  if (!name) return null;
  const list = qbaseColList(cols);
  const idx = list.findIndex(cd => (cd.name || cd.field).trim().toLowerCase() === name || cd.field.trim().toLowerCase() === name);
  if (idx < 0) return undefined;
  return { col: idx, dir: (m[2] || 'asc').toLowerCase() };
}
// table-view-proposal.md slice 2: a press on a query base's column header is a second door onto
// the SAME qbase.sort the editor's Sort rows field writes. It cycles ascending, descending, then
// document order (null); a press on another column starts that column at ascending. Pure.
function qbaseNextSort(sort, col) {
  if (!sort || sort.col !== col) return { col, dir: 'asc' };
  return sort.dir === 'desc' ? null : { col, dir: 'desc' };
}
// The header's aria-sort for column `col`: only the sorted column carries one (WAI-ARIA asks for
// aria-sort on one header at a time), so every other header returns null. Pure.
function qbaseAriaSort(sort, col) {
  if (!sort || sort.col !== col) return null;
  return sort.dir === 'desc' ? 'descending' : 'ascending';
}
function isQueryBase(node) { return node?.type === 'base' && !!node.qbase; }
// The strip's words for where a query base's rows come from: its search, or for a list's table view
// (scope 'siblings') the list it reads, so the door's base never shows an empty search box. Pure.
function qbaseSourceText(qbase, listTitle) {
  const expr = String(qbase?.expr || '').trim();
  if (qbase?.scope !== 'siblings') return expr;
  const where = String(listTitle || '').trim() || 'this list';
  return expr ? expr + ', in ' + where : 'Points in ' + where;
}
// The rendered-column list: entries with a usable field, exactly as queryTableRows
// projects them — the ONE filter every index-aligned consumer shares (roles, the
// role/edit paint, the write-through wiring). Pure.
function qbaseColList(cols) {
  return (cols || []).filter(c => c && typeof c.field === 'string' && c.field.trim());
}
// Phase C: a column WRITES THROUGH when it projects a plain property key — the exact
// complement of queryTableRows' special forms ('title' is a link, a '=' projection is
// computed per row; both stay read-only). Pure.
// Slice 4: a LIST-SCOPED base's rows are its list's points, so the title column renames them.
function qbaseFieldWritable(field, scope) {
  const f = String(field || '').trim();
  return !!f && (f === 'title' ? scope === 'siblings' : f[0] !== '=');
}
// Slice 4: a list-scoped base's rows can be added, moved and renamed; a search base has no list. Pure.
function qbaseListScoped(qbase) { return qbase?.scope === 'siblings'; }
// Why a list table's rows cannot move, or null. Reorder means document order, so a sorted table
// refuses and says how to get back to it. Pure.
function qbaseMoveBlock(qbase) {
  const s = qbase?.sort;
  if (!s || !Number.isInteger(s.col)) return null;
  const cd = qbaseColList(qbase.cols)[s.col];
  const name = cd ? (cd.name || cd.field).trim() : 'a column';
  return `This table is sorted by ${name}. Clear the sort in Edit query to move points.`;
}
// Where a moved row lands in its list: {from, to} indices into the list's children for moving `nid`
// to `targetNid`'s place, or null. A row steps past its neighbour IN THE TABLE, so a filtered table
// skips the points it does not show and the outline changes exactly as the grid does. Pure.
function listMoveIndices(kidIds, nid, targetNid) {
  const from = kidIds.indexOf(nid), to = kidIds.indexOf(targetNid);
  return from < 0 || to < 0 || from === to ? null : { from, to };
}
// Focus after a list table deletes `nid`: the next row as shown, else the previous, else null. Pure.
function qbaseRowAfterDelete(rowIds, nid) {
  const i = rowIds.indexOf(nid);
  return i < 0 ? null : rowIds[i + 1] ?? rowIds[i - 1] ?? null;
}
export { parseQBaseSort, qbaseNextSort, qbaseAriaSort, isQueryBase, qbaseSourceText, qbaseColList, qbaseFieldWritable, qbaseListScoped, qbaseMoveBlock, listMoveIndices, qbaseRowAfterDelete };
