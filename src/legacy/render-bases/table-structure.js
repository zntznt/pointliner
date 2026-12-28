
// ── column model ops (reuse the same model logic the header gestures used; now
// exposed as explicit, keyboard-reachable panel actions) ───────────────────
// The alignment a base cell ACTUALLY gets (#1475). The model has THREE states, not two: an explicit
// left/center/right, or unset -- and unset is not "left", because a column shown as Number renders
// right, and so does a column that simply holds numbers. ONE home, so the menu can only ever name what
// the grid is doing, and the header, the cells and the total can only ever agree.
function effectiveAlign(align, role, numeric = false) {
  return (align === 'left' || align === 'center' || align === 'right') ? align
       : role === 'number' || (!role && numeric) ? 'right' : 'left';
}

function mtSetAlign(node, colIdx, align) {
  const m = mtModel(node);
  pushUndo();   // #1387: a base reshape is one undo step
  m.aligns[colIdx] = align;            // 'left' is stored explicitly (:--- round-trips)
  mtCommit(node, m); refreshTable(node);
  mtFocusCell(node, 0, colIdx);   // #1400: stay on the column you formatted (it did not move)
  flashHint(baseStructMessage('col-align', { label: mtColLabel(m, colIdx), n: colIdx + 1, align }));
}
// What a structural base op says when it lands (#1400). Pure, so the sentences are pinned as data.
// The undo promise is honest: every one of these ops pushes undo (#1387).
function baseStructMessage(op, opts = {}) {
  const of = opts.label ? `\u201c${opts.label}\u201d` : `column ${opts.n}`;   // left of "Owner" / left of column 3
  const subj = opts.label ? `\u201c${opts.label}\u201d` : String(opts.n);      // Column "Owner"  / Column 3
  const held = opts.values ? `, with ${opts.values} value${opts.values === 1 ? '' : 's'}` : '';
  switch (op) {
    case 'col-insert': return `Column inserted to the ${opts.side} of ${of}. Undo removes it.`;
    case 'col-move':   return `Column ${subj} moved ${opts.dir < 0 ? 'left' : 'right'}. Undo restores the order.`;
    case 'col-delete': return `Column ${subj} deleted${held}. Undo restores it.`;
    case 'row-insert': return `Row inserted ${opts.side} row ${opts.n}. Undo removes it.`;
    case 'row-move':   return `Row ${opts.n} moved ${opts.dir < 0 ? 'up' : 'down'}. Undo restores the order.`;
    case 'row-delete': return `Row ${opts.n} deleted${held}. Undo restores it.`;
    // The formatting half of the same menu (#1415). The undo promise is per-op: align and totals
    // claim it, width does not.
    case 'col-align': return opts.align
      ? `Column ${subj} aligned ${opts.align}. Undo restores it.`
      : `Column ${subj} aligned automatically. Undo restores it.`;   // #1475
    case 'col-width': return `Column ${subj} ${opts.width == null ? 'fits its content' : 'set to ' + opts.width}.`;
    case 'col-agg':   return opts.agg
      ? `Column ${subj} totals with ${opts.agg}. Undo restores it.`
      : `Column ${subj} stops totalling. Undo restores it.`;
  }
  return '';
}

// #1415: the width presets, ONE home. The Column menu builds its rows from this and the message
// names the preset from it, so a new preset cannot appear in the menu under a name the flash does
// not know. A width that matches no preset (a drag, a keyboard step) reports its pixels.
const COL_W_PRESETS = [['Narrow', 96], ['Medium', 160], ['Wide', 260]];
function colWidthLabel(w) {
  if (w == null) return null;                       // 'fits its content' is the caller's phrasing
  const hit = COL_W_PRESETS.find(([, px]) => px === w);
  return hit ? hit[0] : w + 'px';
}

// #1400: the header name a message should use for a column, or '' when it has none.
function mtColLabel(model, colIdx) { return String(model.rows?.[0]?.[colIdx] ?? '').trim(); }
// How many non-empty DATA cells a column or row carries -- said out loud before a delete, so a
// destructive edit reports its size instead of happening in silence.
function mtColValueCount(model, colIdx, lastRow) {
  let k = 0;
  for (let r = 1; r <= lastRow; r++) if (String(model.rows[r]?.[colIdx] ?? '').trim()) k++;
  return k;
}
function mtRowValueCount(model, rowIdx) {
  return (model.rows[rowIdx] || []).filter(v => String(v ?? '').trim()).length;
}

function mtInsertCol(node, colIdx, side) {
  const m = mtModel(node);
  const at = side === 'left' ? colIdx : colIdx + 1;
  pushUndo();   // #1387: a base reshape is one undo step
  m.aligns.splice(at, 0, null);
  m.rows.forEach(r => r.splice(at, 0, ''));
  if (node.colW) node.colW.splice(at, 0, null); // keep widths aligned to columns
  if (node.colRole) node.colRole.splice(at, 0, null); // roles stay aligned too (FR-1)
  if (node.colFmt) node.colFmt.splice(at, 0, null); // number formats stay aligned too (ε)
  remapNodeColumns(node, { kind: 'insert', at }); // view.groupBy/dateBy + #+TBLFM refs follow the shift
  mtCommit(node, m); refreshTable(node);
  // #1400: land on the NEW column's name cell, so the next keystroke names it, and say what happened.
  mtFocusCell(node, 0, at);
  flashHint(baseStructMessage('col-insert', { side, label: mtColLabel(m, side === 'left' ? at + 1 : at - 1), n: colIdx + 1 }));
}
// Set/clear a column's display role (FR-1). Lazily sized like colW; an all-null
// array drops back to undefined so untouched bases serialize clean.
// LEAN FLOOR phase 3: the column-role cycle order — the same set + order as the "Show as" menu
// (Plain → Status → Date → Number → Plain). null is Plain. Pure, Node-testable. `dir` +1 forward,
// -1 back; wraps. Used by the keyboard role-cycle so a column can be marked Status/Date (which gates
// Board / Calendar entry) without the column menu.
const COL_ROLE_CYCLE = [null, 'status', 'date', 'number'];
function cycleColRole(current, dir = 1) {
  const i = COL_ROLE_CYCLE.indexOf(current || null);
  const at = i < 0 ? 0 : i;
  return COL_ROLE_CYCLE[(at + dir + COL_ROLE_CYCLE.length) % COL_ROLE_CYCLE.length];
}

// Pure (#1584): write one column's role into node.colRole, and nothing else. mtSetColRole is
// its DOM door (dirty, repaint, the sentence).
function mtWriteColRole(node, colIdx, role) {
  const nc = mtModel(node).aligns.length;
  // #922: the first explicit set SEEDS the array from the current inference, so promoting one
  // column to explicit mode doesn't drop the other columns' auto-detected roles (nothing shifts
  // visually on first touch). Once node.colRole exists, mtColRoles returns it verbatim (explicit
  // mode); an inferred base has node.colRole absent.
  const arr = node.colRole || inferredColRoles(node).slice();
  while (arr.length < nc) arr.push(null);
  arr[colIdx] = role;
  node.colRole = arr.every(x => x == null) ? undefined : arr;
}
function mtSetColRole(node, colIdx, role) {
  mtWriteColRole(node, colIdx, role);
  markDirty(); refreshTable(node);
  // P4 on BOTH doors, for every role: the confirmation lives here, not on the keyboard door (#1401).
  // When the column is marked Status but holds values no sequence declares, say THAT instead, or
  // Board opens with every card in one "No state" lane and no explanation.
  const rows = mtModelRead(node).rows || [];
  const w = role === 'status'
    ? statusColWarning(String(rows[0]?.[colIdx] ?? '').trim() || 'This column',
        rows.slice(1).map(r => (r || [])[colIdx]), knownStates(), allSequences(), { marked: true })
    : null;
  flashHint(w ? w.msg : 'Column shown as: ' + (role ? role[0].toUpperCase() + role.slice(1) : 'Plain text'));
}

function mtMoveCol(node, colIdx, dir, focusRow = 0) {
  const m = mtModel(node);
  const to = colIdx + dir;
  if (to < 0 || to >= m.aligns.length) return;
  pushUndo();   // #1387: a base reshape is one undo step
  mtMoveItem(m.aligns, colIdx, to);
  m.rows.forEach(r => mtMoveItem(r, colIdx, to));
  if (node.colW) mtMoveItem(node.colW, colIdx, to);
  if (node.colRole) mtMoveItem(node.colRole, colIdx, to);
  if (node.colFmt) mtMoveItem(node.colFmt, colIdx, to); // number formats follow the move (ε)
  remapNodeColumns(node, { kind: 'move', from: colIdx, to }); // view + #+TBLFM refs follow the move
  mtCommit(node, m); refreshTable(node);
  // #1400: follow the column you moved rather than staying on its old index, where a different
  // column now sits. Focus that lands by index looks stable and points at the wrong data.
  mtFocusCell(node, focusRow, to);
  flashHint(baseStructMessage('col-move', { dir, label: mtColLabel(m, to), n: to + 1 }));
}
function mtDeleteCol(node, colIdx) {
  const m = mtModel(node);
  if (m.aligns.length <= 1) return;
  // #1400: read the name and the size BEFORE the splice removes them.
  const msg = baseStructMessage('col-delete', { label: mtColLabel(m, colIdx), n: colIdx + 1,
    values: mtColValueCount(m, colIdx, mtLastDataRow(node, m)) });
  pushUndo();   // #1387: a base reshape is one undo step
  m.aligns.splice(colIdx, 1);
  m.rows.forEach(r => r.splice(colIdx, 1));
  if (node.colW) node.colW.splice(colIdx, 1);
  if (node.colRole) { node.colRole.splice(colIdx, 1); if (node.colRole.every(x => x == null)) node.colRole = undefined; }
  if (node.colFmt) { node.colFmt.splice(colIdx, 1); if (node.colFmt.every(x => x == null)) node.colFmt = undefined; } // number formats follow delete (ε)
  remapNodeColumns(node, { kind: 'delete', at: colIdx }); // drop view/#+TBLFM refs to the removed column
  mtCommit(node, m); mtClearSelection(); refreshTable(node);
  mtFocusCell(node, 0, Math.min(colIdx, m.aligns.length - 1));   // #1400: the surviving neighbour
  flashHint(msg);
}
// Set (or clear, with w=null) a column's pinned width and re-render the grid.
function mtSetColWidth(node, colIdx, w) {
  const cw = (w == null) ? null : clampColW(w);
  if (!node.colW) { if (cw == null) return; node.colW = []; }
  // A width is a document reshape, so it records an undo of its own (#1420), AFTER the refusal
  // guard above like every #1387 site: a no-op must not consume an undo slot. A drag commits once
  // on mouse-up, so it is one entry per completed drag; the Alt+,/. step is one per keystroke.
  pushUndo();
  node.colW[colIdx] = cw;
  if (node.colW.every(x => x == null)) node.colW = undefined; // all auto → drop it
  markDirty(); refreshTable(node);
  // NO landing and NO sentence here (#1415): one of this op's five callers is the mouse resize
  // DRAG, and a landing on mouse-up would yank the caret out of the cell being edited (the caret
  // invariant). The three DELIBERATE doors (menu, Alt+,/., double-click auto-fit) land and speak
  // for themselves; a drag stays quiet.
}
// Set (or clear, with f=null) a column's number format (ε). A parseNumFmt record
// {decimals?,prefix?,suffix?} formats a Number column's cells (and its footer total)
// as money/measure/percent — the same format the {= } math pill offers. Lazily sized
// like colW/colRole; an all-null array drops back to undefined so untouched bases
// serialize clean. Display-only: the cell TEXT is never rewritten (the §3a text-is-truth
// law), so a non-number cell falls through to its plain render untouched.
// Pure (#1584): the write alone. False when there was nothing to change (clearing a format that
// was never set), so the door below can skip the repaint, as it always did.
function mtWriteColFmt(node, colIdx, f) {
  if (node.qbase) {   // #1707: a query column keeps its format on itself, so it rides the _qbase JSON
    const cd = qbaseColList(node.qbase.cols)[colIdx];
    if (!cd || (f == null && cd.fmt == null)) return false;
    if (f) cd.fmt = f; else delete cd.fmt;
    return true;
  }
  if (!node.colFmt) { if (f == null) return false; node.colFmt = []; }
  node.colFmt[colIdx] = f || null;
  if (node.colFmt.every(x => x == null)) node.colFmt = undefined; // all default → drop it
  return true;
}
function mtSetColFmt(node, colIdx, f) {
  if (!mtWriteColFmt(node, colIdx, f)) return;
  markDirty(); refreshTable(node);
}
// Live width during a drag: paint every cell in the column without a rebuild
// (commit to node.colW + refresh happens on mouseup).
function mtApplyColWidthLive(host, c, w) {
  // width lives on the table cells (data <td>s + the header <th>) — not the name-pill
  // span (which is a `.mt-cell` for nav but doesn't bear the column width).
  host.querySelectorAll(`td[data-c="${c}"], th[data-c="${c}"]`).forEach(cell => {
    cell.style.boxSizing = 'border-box';
    cell.style.width = cell.style.minWidth = cell.style.maxWidth = w + 'px';
  });
}

// ── row model ops (mirror the column ops; surfaced in the Row menu) ──────────
// All are footer-aware: the Calculate footer (when present) is the data-only last row,
// so data rows never move into / past it, inserts land above it, and it's never deleted.
function mtLastDataRow(node, m) {
  return mtHasFooter(extractTblfm(node.text)) ? m.rows.length - 2 : m.rows.length - 1;
}
function mtMoveRow(node, rowIdx, dir, focusCol = 0) {
  const m = mtModel(node);
  const to = rowIdx + dir;
  if (to < 1 || to > mtLastDataRow(node, m)) return; // row 0 is the header; the footer stays pinned last
  pushUndo();   // #1387: a base reshape is one undo step
  mtMoveItem(m.rows, rowIdx, to);
  mtCommit(node, m); mtClearSelection(); refreshTable(node);
  mtFocusCell(node, to, focusCol);   // #1400: follow the row you moved
  flashHint(baseStructMessage('row-move', { dir, n: to }));
}
function mtInsertRow(node, rowIdx, side, focusCol = 0) {
  const m = mtModel(node);
  // clamp 'below' so a new row never lands after the footer (rowIdx is always a data row)
  const at = side === 'above' ? rowIdx : Math.min(rowIdx + 1, mtLastDataRow(node, m) + 1);
  pushUndo();   // #1387: a base reshape is one undo step
  m.rows.splice(at, 0, Array(m.aligns.length).fill(''));
  mtCommit(node, m); refreshTable(node);
  mtFocusCell(node, at, focusCol);   // #1400: the new row's own cell, ready to type
  flashHint(baseStructMessage('row-insert', { side, n: rowIdx }));
}
function mtDeleteRow(node, rowIdx, focusCol = 0) {
  const m = mtModel(node);
  const minRows = mtHasFooter(extractTblfm(node.text)) ? 3 : 2; // keep header + ≥1 data (+ footer)
  if (m.rows.length <= minRows || rowIdx < 1) return;
  pushUndo();   // #1387: a base reshape is one undo step
  const msg = baseStructMessage('row-delete', { n: rowIdx, values: mtRowValueCount(m, rowIdx) });   // before the splice (#1400)
  m.rows.splice(rowIdx, 1);
  mtCommit(node, m); mtClearSelection(); refreshTable(node);
  mtFocusCell(node, Math.min(rowIdx, mtLastDataRow(node, m)), focusCol);   // #1400: the surviving neighbour
  flashHint(msg);
}
