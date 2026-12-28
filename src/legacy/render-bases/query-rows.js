
// ── table-view-proposal.md slice 4: a list table's rows are its list's points ──────────────────
// Only a LIST-SCOPED base adds, moves, renames and deletes them. Each write is one undo step,
// re-reads the live list, says what it did and keeps the caret. Doors mirror the authored base's.
function qbaseTitleHtml(nid) {
  const src = nid && nodeById(nid);
  return escHtml(src ? stripCaptionTags(displayText(src)) : '');
}
// A list's table view names its list, not an empty search (table-view-proposal.md slice 1).
function qbaseCaption(node) {
  const list = node.qbase.scope === 'siblings' ? parentOf(node.id) : null;
  return qbaseSourceText(node.qbase, list ? (list === root ? 'this document' : displayText(list)) : '');
}
// #1704: a cell commit repaints the point's outline row on the spot, its text AND the chrome outside
// it (the due chip sits outside .node-content), the way exitEdit does. The deferred full render below
// skips while focus stays in the grid.
// #1778: and its READERS, the way exitEdit does: a total over the column (the list heading's
// `{= sum(hours)}`) and every table caption repeating one. Text only, so focus stays in the cell.
function qbaseRepaintSource(src) {
  repaintNodeContent(src);
  for (const id of affordanceDirtyIds(src, parentOf(src.id) || null)) refreshRowChrome(id);
  repaintComputedDependents(src.id);
  for (const ex of document.querySelectorAll('.md-table-host[data-id] .mt-qbase-expr')) {
    const b = nodeById(ex.closest('.md-table-host').dataset.id);
    const was = ex.textContent, now = b?.qbase ? qbaseCaption(b) : was;
    if (now === was) continue;
    ex.textContent = now;
    const head = ex.closest('.mt-qbase-head');   // its spoken label names the list too
    head?.setAttribute('aria-label', head.getAttribute('aria-label').replace(was, () => now));
  }
}
function qbaseRowLabel(src) { return (src && displayText(src) || '(untitled)').slice(0, 40); }
function qbaseRenameCommit(host, node, cell, nid, raw, was, srcText) {
  const src = nid ? nodeById(nid) : null;
  const repaint = () => { cell.innerHTML = qbaseTitleHtml(nid); };
  if (!src || raw === was) { repaint(); return; }
  if (src.text !== srcText) {   // changed underneath (an undo, a reroll): never write over it
    repaint();
    flashHint(`"${qbaseRowLabel(src)}" changed while you were renaming it, so nothing was written. Try again.`);
    return;
  }
  const old = qbaseRowLabel(src);
  pushUndo();
  src.text = retitleText(src.text, raw, knownStates(root));
  promoteInlineShorthand(src);   // a {...} typed into the name becomes its pill, as in the outline
  markDirty();
  repaint();
  qbaseRepaintSource(src);   // #1704: its outline row now, not when focus next leaves the table
  flashHint(raw ? `Renamed "${old}" to "${qbaseRowLabel(src)}". Undo puts the old name back.`
                : `Cleared the name of "${old}". Undo puts it back.`);
  scheduleVarBaseRender(host);
}
function qbaseFocusRow(node, nid, c) {
  const host = mtHost(node.id);
  const tr = host?.querySelector(`tr[data-nid="${CSS.escape(nid)}"]`);
  (tr?.querySelector(`.mt-cell[data-c="${c}"]`) || tr?.querySelector('.mt-cell'))?.focus();
  return !!tr;
}
// Commit a cell being edited before a row op reshapes the grid under it.
function qbaseCommitOpenCell() { document.activeElement?.closest?.('td.mt-qcell')?.blur(); }
function qbaseMoveRow(node, nid, dir, c = 0, targetNid) {
  const list = parentOf(node.id);
  if (!list || !qbaseListScoped(node.qbase)) return;
  const block = qbaseMoveBlock(node.qbase);
  if (block) { flashHint(block); return; }
  qbaseCommitOpenCell();
  const rowIds = qbaseModel(node).qids.slice(1);   // fresh: the row may have moved or left since
  const i = rowIds.indexOf(nid);
  if (i < 0) { flashHint('That point is no longer in this table.'); return; }
  const mv = listMoveIndices(list.children.map(k => k.id), nid, targetNid ?? rowIds[i + dir]);
  if (!mv) { if (!targetNid) flashHint(dir < 0 ? 'Already the first point in this table.' : 'Already the last point in this table.'); return; }
  pushUndo();
  mtMoveItem(list.children, mv.from, mv.to);
  markDirty(); render();
  qbaseFocusRow(node, nid, c);   // follow the point you moved
  const up = mv.to < mv.from;
  flashHint(`Moved "${qbaseRowLabel(nodeById(nid))}" ${up ? 'up' : 'down'} in ${qbaseRowLabel(list)}. Undo restores the order.`);
}
function qbaseAddRow(node, c = 0) {
  const list = parentOf(node.id);
  if (!list || !qbaseListScoped(node.qbase)) return;
  qbaseCommitOpenCell();
  // the + Add door's own builder: the list's shared tags, to-do box and property keys, values empty
  const n = createPromotedRow(list, buildRow(inferRowShape(list.children, knownStates(root)), {}, ''), false);
  if (!n) return;
  const shown = qbaseFocusRow(node, n.id, c);
  if (!shown) focusNode(n.id);
  flashHint(shown ? `Added a point to ${qbaseRowLabel(list)}. Type its name, then Tab to its values. Undo removes it.`
                  : `Added a point to ${qbaseRowLabel(list)}. This table's search does not show it, so it is in the outline below.`);
}
// Deletes through the outline's path, so a base asks first and children go with their point.
async function qbaseDeleteRow(node, nid, c = 0) {
  const list = parentOf(node.id);
  if (!list || !qbaseListScoped(node.qbase)) return;
  qbaseCommitOpenCell();
  const rowIds = qbaseModel(node).qids.slice(1);   // fresh: the row may have moved or left since
  const src = rowIds.includes(nid) && nodeById(nid);
  if (!src) { flashHint('That point is no longer in this table.'); return; }
  const name = qbaseRowLabel(src), under = countPoints(src) - 1;
  const after = qbaseRowAfterDelete(rowIds, nid);
  if (!await deletePointConfirmed(nid, false)) return;
  if (!after || !qbaseFocusRow(node, after, c)) {
    const host = mtHost(node.id);
    host && qbaseFocusAt(host, node, -1, host.querySelectorAll('.mt-qsort').length - 1);   // its last header: Tab adds
  }
  flashHint(`Deleted "${name}"${under ? ` and the ${ptsLabel(under)} under it` : ''} from ${qbaseRowLabel(list)}. `
    + (after || IS_TOUCH ? '' : 'The table is empty: press Tab to add a point. ') + undoHint(IS_TOUCH, MOD));
}
function showQRowPanel(node, nid, anchorEl, c = 0) {
  const panel = document.getElementById('mt-colpanel');
  panel.innerHTML = '';
  const { addSection, addItem } = mtMenuBuilder(panel);
  const rowIds = qbaseModel(node).qids.slice(1), i = rowIds.indexOf(nid);
  const block = qbaseMoveBlock(node.qbase);
  addSection('Add a point');
  addItem('At the end of the list', { onApply: () => qbaseAddRow(node, c) });
  addSection(block ? 'Move point (sorted)' : 'Move point', true);
  addItem('Move up',   { disabled: !!block || i <= 0, title: block || '', onApply: () => qbaseMoveRow(node, nid, -1, c) });
  addItem('Move down', { disabled: !!block || i < 0 || i >= rowIds.length - 1, title: block || '', onApply: () => qbaseMoveRow(node, nid, 1, c) });
  addSection('Delete', true);
  addItem('Delete point', { danger: true, disabled: i < 0, onApply: () => qbaseDeleteRow(node, nid, c) });
  mtOpenMenu(panel, anchorEl);
}
function mtWireQBaseRows(host, node) {
  host.addEventListener('keydown', e => {
    const cell = e.target.closest('tr[data-nid] td.mt-cell'); if (!cell || e.defaultPrevented) return;
    const nid = cell.closest('tr').dataset.nid, c = +cell.dataset.c;
    if (e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault(); e.stopPropagation();
      qbaseMoveRow(node, nid, e.key === 'ArrowUp' ? -1 : 1, c);
    } else if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
      e.preventDefault(); e.stopPropagation();
      showQRowPanel(node, nid, cell, c);
    }
  });
  const rowOf = el => el.closest('tr[data-nid]')?.dataset.nid;
  host.addEventListener('click', e => {
    const rh = e.target.closest('.mt-rowh[data-r]'); if (!rh) return;
    e.stopPropagation();
    const nid = rowOf(rh); if (nid) showQRowPanel(node, nid, rh);
  });
  let from = null;
  host.addEventListener('dragstart', e => {
    const rh = e.target.closest('.mt-rowh[data-r]'); from = rh ? rowOf(rh) : null;
    if (!from) return;
    if (qbaseMoveBlock(node.qbase)) { e.preventDefault(); flashHint(qbaseMoveBlock(node.qbase)); from = null; return; }
    e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', '');
  });
  host.addEventListener('dragover', e => { if (from && e.target.closest('.mt-rowh[data-r]')) e.preventDefault(); });
  host.addEventListener('drop', e => {
    const to = from && rowOf(e.target.closest('.mt-rowh[data-r]') || host);
    const f = from; from = null;
    if (!to || to === f) return;
    e.preventDefault();
    qbaseMoveRow(node, f, 0, 0, to);
  });
  host.addEventListener('dragend', () => { from = null; });
}

// Slice 2: the header sort door. Pointer acts on mousedown + preventDefault (the caret invariant:
// a press never moves focus), Enter/Space alongside it for the keyboard, which keeps focus on the
// same header after the rebuild so the cycle can be pressed through.
function mtWireQBaseSort(host, node) {
  if (!node.qbase) return;
  host.querySelectorAll('.mt-qsort').forEach(b => {
    const c = +b.dataset.c;
    b.addEventListener('mousedown', e => {
      if (e.button !== 0) return;
      e.preventDefault(); e.stopPropagation(); qbaseSortByHeader(node, c, false);
    });
    b.addEventListener('contextmenu', e => { e.preventDefault(); e.stopPropagation(); showQColPanel(node, c, b); });   // #1707
    b.addEventListener('keydown', e => {
      if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) { e.preventDefault(); e.stopPropagation(); showQColPanel(node, c, b); return; }
      if (e.key.startsWith('Arrow')) { qbaseArrowNav(host, node, e, -1, c); return; }   // #1704
      // an empty list table's add door
      if (e.key === 'Tab' && !e.shiftKey && qbaseListScoped(node.qbase) && !host.querySelector('tr[data-nid]')
        && b === [...host.querySelectorAll('.mt-qsort')].at(-1)) { e.preventDefault(); e.stopPropagation(); qbaseAddRow(node); return; }
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault(); e.stopPropagation(); qbaseSortByHeader(node, c, true);
    });
  });
}
// #1704: where an arrow key moves in a query base's grid, the authored grid's grammar (P1). Rows
// are body rows in display order, i === -1 being the sort header. Returns {i, c}, 'prev'/'next'
// (leave the base to the adjacent point, as an authored base does at its edges), or null (stay).
function qbaseArrowTarget(key, i, c, nRows, nCols) {
  if (key === 'ArrowUp')    return i > 0 ? { i: i - 1, c } : i === 0 ? { i: -1, c } : 'prev';
  if (key === 'ArrowDown')  return i < nRows - 1 ? { i: i + 1, c } : 'next';
  if (key === 'ArrowLeft')  return c > 0 ? { i, c: c - 1 } : null;
  if (key === 'ArrowRight') return c < nCols - 1 ? { i, c: c + 1 } : null;
  return null;
}
function qbaseFocusAt(host, node, i, c) {
  if (i < 0) { const h = host.querySelector(`.mt-qsort[data-c="${c}"]`); h?.focus(); return !!h; }
  const tr = host.querySelectorAll('tr[data-r]:not(.mt-headrow)')[i];
  return !!tr && mtFocusCell(node, +tr.dataset.r, c);   // its rAF re-assert covers a rebuild on commit (#1468)
}
function qbaseArrowNav(host, node, e, i, c) {
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  const nRows = host.querySelectorAll('tr[data-r]:not(.mt-headrow)').length;
  const t = qbaseArrowTarget(e.key, i, c, nRows, host.querySelectorAll('.mt-qsort').length);
  e.preventDefault(); e.stopPropagation();
  if (t === 'prev') navigateToPrev(node.id);
  else if (t === 'next') navigateToNext(node.id);
  else if (t) qbaseFocusAt(host, node, t.i, t.c);
}
// Arrows from a body cell: the caret moves inside the text first, as in an authored cell.
function mtWireQBaseArrows(host, node) {
  host.addEventListener('keydown', e => {
    if (!e.key.startsWith('Arrow') || e.defaultPrevented) return;
    const cell = e.target.closest('tr[data-r]:not(.mt-headrow) td.mt-cell'); if (!cell) return;
    const sel = window.getSelection();
    const nav = !cell.isContentEditable || (mtNavSel === cell && !sel?.isCollapsed);
    const len = cell.textContent?.length ?? 0;
    const edge = nav || (e.key === 'ArrowUp' ? isAtFirstLine(cell) : e.key === 'ArrowDown' ? isAtLastLine(cell)
      : sel?.isCollapsed && getCaretOffset(cell) === (e.key === 'ArrowLeft' ? 0 : len));
    if (!edge) return;
    const rows = [...host.querySelectorAll('tr[data-r]:not(.mt-headrow)')];
    qbaseArrowNav(host, node, e, rows.indexOf(cell.closest('tr')), +cell.dataset.c);
  });
}
function qbaseSortByHeader(node, col, refocus) {
  const next = qbaseNextSort(node.qbase.sort, col);
  pushUndo();   // #1691: else Ctrl+Z reaches PAST the sort, deleting a just-made table view
  if (next) node.qbase.sort = next; else delete node.qbase.sort;
  markDirty(); refreshTable(node);
  if (refocus) mtHost(node.id)?.querySelector(`.mt-qsort[data-c="${col}"]`)?.focus();
  const m = qbaseModel(node);
  const name = String(m.rows[0]?.[col] || 'column ' + (col + 1)).trim();
  if (!next) { flashHint(`Rows back in document order.`); return; }
  // The SV-1 reading copy, so "smallest number first" means the same thing from either sort door.
  const sc = sortReadingCopy(sortReading(m.rows, col, qbaseColRoles(node.qbase.cols)[col] || null, m.rows.length - 1));
  flashHint(`Sorted by ${name}, ${next.dir === 'desc' ? sc.desc : sc.asc}. Press again to ${next.dir === 'desc' ? 'go back to document order' : 'reverse'}.`);
}
