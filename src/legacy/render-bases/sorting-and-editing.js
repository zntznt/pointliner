
// #1469: which reading a Sort will apply to one column — the user's role when they set one,
// otherwise inferred from the data the way Calculate reads it. inferColRolesFromModel refuses
// to infer `number` on purpose (an id or year column must not silently reformat), and that
// refusal is right for DISPLAY and wrong for COMPARISON: a plain numbers column must not sort
// 10, 100, 3, 99 as text. This decides comparison only; no cell changes how it renders. ONE home,
// because the menu names the reading before you pick it and the confirmation names it after.
function sortReading(rows, col, role, lastDataRow) {
  if (role === 'number' || role === 'date' || role === 'status') return role;
  return colIsNumeric(rows, col, lastDataRow) ? 'number' : 'text';
}
// What that reading is CALLED, in the user's words. `as` names it in the menu section; `asc`/
// `desc` say what each item will do, mid-sentence so the confirmation can reuse them verbatim
// (the menu capitalizes the first letter, which leaves "A to Z" alone).
const SORT_READING_COPY = {
  number: { as: 'as numbers',  asc: 'smallest number first', desc: 'largest number first' },
  date:   { as: 'as dates',    asc: 'oldest date first',     desc: 'newest date first' },
  status: { as: 'by workflow', asc: 'in workflow order',     desc: 'in reverse workflow order' },
  text:   { as: 'as text',     asc: 'A to Z',                desc: 'Z to A' },
};
function sortReadingCopy(reading) { return SORT_READING_COPY[reading] || SORT_READING_COPY.text; }
function capFirst(s) { const t = String(s || ''); return t.charAt(0).toUpperCase() + t.slice(1); }

// SV-1: sort a base's data rows by one column, role-aware — numeric compare for a
// number column, epoch-day for a date, the OWNING SEQUENCE's declared state order for
// a status (the boardLanes vocabulary: a sort by the user's own workflow), locale
// strings otherwise. Blanks and non-conforming values sink to the bottom in BOTH
// directions (missing data is not a small value); ties keep document order (stable).
// Pure: returns a NEW rows array (header + sorted data + pinned tail), never mutates.
// The order core, shared by SV-1 (authored one-shot sort) and SV-2 (query-base config
// sort): returns the DATA-row indices (1..lastDataRow) in sorted order, so callers with
// parallel arrays (a query base's rows + qids) reorder everything consistently.
function mtSortOrder(rows, col, dir, role, seqs, lastDataRow) {
  let seqOrder = null;
  if (role === 'status') {
    const { seq } = boardLanes({ aligns: [], rows }, col, seqs, lastDataRow);
    seqOrder = new Map(); seq.states.forEach((kw, i) => seqOrder.set(kw.toUpperCase(), i));
  }
  const numericCol = !role && sortReading(rows, col, role, lastDataRow) === 'number';   // #1469
  const keyOf = raw => {
    const v = String(raw ?? '').trim();
    if (!v) return null;
    // #1733: a `number` role and an inferred numeric column key cells with the one reader Calculate
    // totals with, so "$5" sorts as 5 and 1:30 as 1.5 hours (#1706). The display keeps the text.
    if (role === 'number' || numericCol) return readNumber(v);
    if (role === 'date') return parseDueDate(v);
    if (role === 'status') { const i = seqOrder.get(v.toUpperCase()); return i === undefined ? null : i; }
    return v.toLowerCase();
  };
  const mul = dir === 'desc' ? -1 : 1;
  const dec = [];
  for (let i = 1; i <= lastDataRow; i++) dec.push({ i, k: keyOf(rows[i]?.[col]) });
  dec.sort((a, b) => {
    if (a.k === null && b.k === null) return a.i - b.i;
    if (a.k === null) return 1;
    if (b.k === null) return -1;
    const c = (typeof a.k === 'number' && typeof b.k === 'number') ? a.k - b.k : String(a.k).localeCompare(String(b.k));
    return c !== 0 ? mul * c : a.i - b.i;
  });
  return dec.map(d => d.i);
}
function mtSortRows(rows, col, dir, role, seqs, lastDataRow) {
  const order = mtSortOrder(rows, col, dir, role, seqs, lastDataRow);
  return [...rows.slice(0, 1), ...order.map(i => rows[i]), ...rows.slice(lastDataRow + 1)];
}
// The one-shot sort door (saved-views-proposal SV-1): a DATA operation — the new order
// is committed to the text (text stays truth, nothing persisted, idempotent), one undo
// restores. Header and Calculate footer stay pinned; a query base never sorts here (its
// rows are a rendering — SV-2 orders those in qbase config).
function mtSortBase(node, colIdx, dir) {
  if (node.qbase) return;
  const m = mtModel(node);
  const lastDataRow = mtLastDataRow(node, m);
  pushUndo();
  m.rows = mtSortRows(m.rows, colIdx, dir, (mtColRoles(node) || [])[colIdx] || null, allSequences(), lastDataRow);
  mtCommit(node, m);
  mtCommitEpilogue(node);   // recompute the recipe over the new order; projections re-bump
  refreshTable(node);
  const colName = String(m.rows[0]?.[colIdx] || 'column ' + (colIdx + 1)).trim() || 'column ' + (colIdx + 1);
  mtFocusCell(node, 0, colIdx);   // #1400: keep focus on the sorted column
  // #1469: name the reading that was actually applied, not just the direction: the menu promises
  // a reading and this confirms it.
  const sc = sortReadingCopy(sortReading(m.rows, colIdx, (mtColRoles(node) || [])[colIdx] || null, lastDataRow));
  flashHint(`Sorted rows by ${colName}, ${dir === 'desc' ? sc.desc : sc.asc}. Undo restores the old order.`);
}

// QP-2 Phase C: write-through cells. A query base's plain-property cells edit the SOURCE
// point's property — resolved id -> node -> field, never node.text (a point owns its own
// text; title and '=' columns stay read-only). The §0.4 footguns are answered head-on:
// never silent (every commit flashes what changed on which point, including when the edit
// makes the row leave the query), and undo-local (one snapshot per commit, so a single
// Ctrl/Cmd+Z restores the foreign point). Commit on blur; Enter/Shift+Enter and
// Tab/Shift+Tab navigate exactly like authored cells (P1).
function mtWireQBaseEdit(host, node) {
  if (!node.qbase) return;
  const SEL = 'td.mt-qcell';
  host.addEventListener('focusin', e => {
    const cell = e.target.closest(SEL); if (!cell) return;
    if (qbaseColList(node.qbase.cols)[+cell.dataset.c]?.field.trim() === 'title') {
      // slice 4: the Name cell edits the title part only; the text it started from is the stale check
      const src = nodeById(cell.closest('tr[data-nid]')?.dataset.nid);
      cell.dataset.srcText = src ? src.text : '';
      cell.textContent = src ? pointTitleParts(src.text, knownStates(root)).title : '';
      cell.dataset.enterVal = cell.textContent;
      return;
    }
    // show the raw value for editing (the display may be a role chip)
    const _qRawTok = mtModelRead(node).rows[+cell.dataset.r]?.[+cell.dataset.c] ?? '';
    cell.dataset.tokenVal = _qRawTok;                       // #1467
    cell.textContent = unfoldTokensIn(_qRawTok, node);      // #1467: show the source, not the token
    cell.dataset.enterVal = cell.textContent;
    showCellEditorPop(node, cell);   // FR-1: inferred Date columns get the calendar too
  });
  host.addEventListener('keydown', e => {
    const cell = e.target.closest(SEL); if (!cell) return;
    // FR-1 keyboard door: the cell context menu is authored-only (its column ops write
    // node.text), so a query date cell enters its calendar grid on the same menu key.
    if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
      if ((mtColRoles(node) || [])[+cell.dataset.c] === 'date') {
        e.preventDefault();
        showCellEditorPop(node, cell);
        _cellPopEl?._focusGrid?.();
        return;
      }
    }
    if (e.key !== 'Tab' && e.key !== 'Enter') return;
    e.preventDefault();   // Tab would insert \t in contenteditable; Enter a newline
    const cells = [...host.querySelectorAll(SEL)];
    let next = null;
    if (e.key === 'Tab') {
      next = cells[cells.indexOf(cell) + (e.shiftKey ? -1 : 1)];
    } else {
      // Enter → down one row, same column; Shift+Enter → up (the authored-cell grammar)
      const col = cells.filter(x => x.dataset.c === cell.dataset.c);
      next = col[col.indexOf(cell) + (e.shiftKey ? -1 : 1)];
    }
    if (next) next.focus();
    else if (e.key === 'Tab' && !e.shiftKey && qbaseListScoped(node.qbase)) qbaseAddRow(node);
    // #1704: past the top, Shift+Tab / Shift+Enter reach the header, as in an authored grid
    else if (e.shiftKey) qbaseFocusAt(host, node, -1, e.key === 'Tab' ? host.querySelectorAll('.mt-qsort').length - 1 : +cell.dataset.c);
    else if (e.key === 'Enter') { cell.blur(); cell.focus(); }   // last row: commit, keep your place (an authored grid stops)
    else navigateToNext(node.id);   // Tab past a search base's last cell leaves it for the next point
  });
  host.addEventListener('focusout', e => {
    const cell = e.target.closest(SEL); if (!cell) return;
    scheduleCellPopHide(cell);   // FR-1: deferred — a move INTO the popover keeps it open
    const raw = cell.textContent.trim();
    const was = (cell.dataset.enterVal ?? '').trim();
    delete cell.dataset.enterVal;
    const _tok = cell.dataset.tokenVal; delete cell.dataset.tokenVal;   // #1467
    const c = +cell.dataset.c;
    const nid = cell.closest('tr[data-nid]')?.dataset.nid;
    const field = qbaseColList(node.qbase.cols)[c]?.field.trim();
    const srcText = cell.dataset.srcText; delete cell.dataset.srcText;
    if (field === 'title') { qbaseRenameCommit(host, node, cell, nid, raw, was, srcText); return; }
    // #1467: repaint from the TOKEN, or the pill would come back as literal `{2d6}` text
    if (raw === was) { cell.innerHTML = mtCellHtml(node, _tok !== undefined ? _tok : was, c, null, +cell.dataset.r); return; }
    const src = nid ? nodeById(nid) : null;
    if (!src || !field || !qbaseFieldWritable(field, node.qbase.scope)) { cell.innerHTML = mtCellHtml(node, was, c, null, +cell.dataset.r); return; }
    // #1123: a reserved date routes through its validated writer, like every other date door, so
    // `friday` is never stored raw and `today+7` is never stored LITERALLY (re-anchoring every day).
    const route = propWriteRoute(field, raw);
    if (route === 'baddate') {
      // Refuse BEFORE pushUndo: nothing is committed, so no undo entry should exist for it.
      // Restore the cell the same way the untouched-value early return above does.
      cell.innerHTML = mtCellHtml(node, was, c, null, +cell.dataset.r);
      flashHint('Not a valid date: ' + raw + '. ' + dateFormsHint());
      return;
    }
    pushUndo();
    if (route === 'date') setDateProp(src, field.trim().toLowerCase(), raw);
    else setProp(src, field, raw);
    markDirty();
    qbaseRepaintSource(src);   // #1704: the outline row too, even while focus stays in the grid
    // Repaint from what was STORED, not what was typed: setDateProp resolves a relative form, so
    // `today+7` must show as the date it landed on rather than leaving the cell disagreeing with
    // the model until the next full render.
    const shown = (src.props || []).find(p => p.key.trim().toLowerCase() === field.trim().toLowerCase())?.val ?? raw;
    cell.innerHTML = mtCellHtml(node, shown, c, null, +cell.dataset.r);   // immediate feedback in place
    const title = (displayText(src) || '(untitled)').slice(0, 40);   // #1526: stripMd only glyphs a pill ("Payroll 🖩"); displayText says what the row shows
    const stillMatches = qbaseModel(node).qids.includes(nid);
    flashHint((raw ? `Updated ${field} on "${title}".` : `Cleared ${field} on "${title}".`)
      + (stillMatches ? '' : ' It no longer matches this query.'));
    // The source point's outline row and this grid's rows both repaint on the deferred,
    // focus-aware render — the same discipline as a varbase cell edit (never a
    // synchronous render inside focusout; it would steal the next-clicked cell's focus).
    scheduleVarBaseRender(host);
  });
  mtWireQBaseArrows(host, node);   // #1704: the grid's arrow grammar (the readOnly build skips mtWireCells)
  if (qbaseListScoped(node.qbase)) mtWireQBaseRows(host, node);
}
