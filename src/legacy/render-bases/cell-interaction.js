
// #955: the cell edit/nav layer, shared by the table and the NON-TABLE views. It closes over only
// `host` and `node`.
//
// These handlers are not bound to <td> grid geometry: every one is delegated on `host` (a plain
// div) and finds its cell by closest('.mt-cell') with data-r/data-c read as LOGICAL MODEL
// COORDINATES: no rowIndex, no cellIndex, no closest('tr'), no HTMLTable API. The column name
// pill is a <span class="mt-cell" data-r="0"> inside a <th>, and it rides this entire layer with
// no branch anywhere. Interaction is net-new only where a view has no owning editor for its data
// (base-views-vision.md §0.2).
function mtWireCells(host, node) {
  const recordEdit = before => recordTextEdit(node.id, before, node.text);

  // cell editing: show raw text on focus, render markdown on blur
  host.addEventListener('focusin', e => {
    const cell = e.target.closest('.mt-cell'); if (!cell) return;
    if (cell.classList.contains('mt-computed')) { mtPointerFocus = false; return; }
    mtClearSelection();
    forceIncludeId = node.id;
    const m = mtModelRead(node);
    // #1467: EDIT THE SOURCE, not the token. The model text holds `[[dice:key]]`; a person who
    // clicks in must see the `{2d6}` they typed, the same thing a point shows on enterEdit.
    // The token text is kept so an UNTOUCHED cell can be written back verbatim -- focusout below
    // always commits, and committing the shorthand would re-promote it into a NEW record, quietly
    // re-rolling a frozen roll just because someone clicked through the cell.
    const _cellRawTok = m.rows[+cell.dataset.r]?.[+cell.dataset.c] ?? '';
    cell.dataset.tokenVal = _cellRawTok;
    cell.textContent = unfoldTokensIn(_cellRawTok, node);
    cell.dataset.enterVal = cell.textContent;   // value on entry — for the focusout formula-signpost diff
    // #1387: the base's text as the edit BEGINS. It has to be captured here, not at focusout: the
    // per-keystroke input handler mtCommit()s into node.text on every character, so by focusout the
    // "before" is long gone. One entry per finished cell, not per keystroke — the same granularity
    // as a point's enterEdit/exitEdit pair.
    _mtCellEditStart = { id: node.id, text: node.text };
    // Keyboard-driven focus (Tab into the grid, arrow/Tab/Enter cell nav): select the
    // whole cell for type-to-overwrite. Pointer focus keeps the browser's click caret.
    if (!mtPointerFocus) mtSelectCellContents(cell);
    mtPointerFocus = false;
    showCellEditorPop(node, cell);   // FR-1: a Date/Status cell offers its values in a popover
  });
  host.addEventListener('input', e => {
    const cell = e.target.closest('.mt-cell'); if (!cell) return;
    if (cell.classList.contains('mt-computed')) return;
    mtNavSel = null;
    // Per-keystroke: reuse the parse from this session's LAST commit — mtCommit
    // serialized exactly that model into node.text, so re-parsing it back out on the
    // next keystroke was pure waste. The text check self-invalidates on any foreign
    // mutation between keystrokes (recompute, undo, a slash apply, another commit).
    const m = (_mtEditSession && _mtEditSession.id === node.id && _mtEditSession.text === node.text)
      ? _mtEditSession.model : mtModel(node);
    // A cell can outlive its row: deleting or shrinking the table detaches the focused cell, and
    // its pending input/focusout still runs with the old coordinates. Guarded here, in the one
    // handler both views share (#955).
    if (!m.rows[+cell.dataset.r]) return;
    m.rows[+cell.dataset.r][+cell.dataset.c] = cell.textContent;
    mtCommit(node, m);
    _mtEditSession = { id: node.id, model: m, text: node.text };   // key on the text just committed
    checkCellSlash(cell, node);
  });
  host.addEventListener('focusout', e => {
    const cell = e.target.closest('.mt-cell'); if (!cell) return;
    if (mtNavSel === cell) mtNavSel = null;
    if (slashState?.cell && slashState.content === cell) hideSlashMenu();
    if (cell.classList.contains('mt-computed')) return;
    let raw = cell.textContent;
    const enteredWith = cell.dataset.enterVal ?? '';   // value when the cell was focused
    delete cell.dataset.enterVal;
    // #1467: untouched -> write back the TOKEN we unfolded from, never the shorthand we showed.
    const _tok = cell.dataset.tokenVal; delete cell.dataset.tokenVal;
    if (_tok !== undefined && raw === enteredWith) raw = _tok;
    const untouched = cell.textContent === enteredWith && node.text === _mtCellEditStart?.text;
    const m = mtModel(node);
    if (!m.rows[+cell.dataset.r]) return;   // the row went away under the caret (see the input guard)
    m.rows[+cell.dataset.r][+cell.dataset.c] = raw;
    mtCommit(node, m);
    // Promote typed {…} shorthand on exit, per cell — the same promote-on-blur model as
    // prose (and the same result the load path now produces). A typed {2d6}/{= …}/{Orc.HP}
    // becomes its pill; anything unpromotable stays literal text (the escape hatch).
    const promo = promoteCellShorthand(node, raw);
    if (promo.changed) {
      raw = promo.text;
      m.rows[+cell.dataset.r][+cell.dataset.c] = raw;
      mtCommit(node, m);
    }
    cell.innerHTML = mtCellHtml(node, raw, +cell.dataset.c, null, +cell.dataset.r);
    forceIncludeId = null;
    // P4: a spreadsheet-style `=…` formula typed into a cell is dead text here — bases
    // compute via the Column menu's Calculate/Formula (#+TBLFM:), not cell formulas.
    // Signpost it, but only when the value actually CHANGED this edit (the input handler
    // keeps the model synced every keystroke, so diff against the focus-in value, not the
    // model) — so tabbing through a cell that already holds `=…` text doesn't re-nag.
    if (raw !== enteredWith && looksLikeCellFormula(raw)) {
      flashHint('Cells hold values. For a formula, open the column menu and use Calculate or Formula.');
    }
    // B2: the final text is committed — the shared epilogue sheds records whose token
    // left the table (bases never pass through the non-base exitEdit prune), re-bumps
    // the generation past the promotion, and re-runs the recipe. Repaint the sibling
    // cells in place when it says so — rebuilding the widget here would steal focus
    // from the next-clicked cell (mtPatchCells skips the active element, so
    // cell-to-cell nav keeps focus). Never any of this in the per-keystroke handler.
    const repaint = mtCommitEpilogue(node);
    if (repaint) mtPatchCells(node, cell, repaint === 'tokens');
    // #939: a status/date value edit can change the auto-inferred column roles, which decide whether
    // Board/Calendar are enabled — repaint the switcher strip in place (no-op unless the value changed
    // and the base is in inference mode). Cheap; never touches cell focus.
    if (raw !== enteredWith) mtRefreshViewSwitcher(node);
    scheduleCellPopHide(cell);   // FR-1: close the role popover on a genuine focus-leave
    // B1: and referencing points ELSEWHERE repaint via a deferred, focus-aware render —
    // only when the value actually changed on a projecting base.
    // #1778: their pill text now, as exitEdit does; the deferred render skips while focus stays here.
    if (raw !== enteredWith && isVarBase(node)) { repaintComputedDependents(node.id); scheduleVarBaseRender(host); }
    // #1387: the edit is fully settled (commit, promote, epilogue) — record it as ONE text entry.
    if (_mtCellEditStart && _mtCellEditStart.id === node.id) {
      if (!untouched) recordEdit(_mtCellEditStart.text);   // tidying a loosely written table is no edit: it would end redo
      _mtCellEditStart = null;
    }
    scheduleReconcile();
  });

  // column menu toggle; row menu toggle (click the slim handle)
  host.addEventListener('click', e => {
    // click the header cell AROUND the name pill → Column menu.
    // Clicking the pill itself edits the name; the resize grip has its own gesture.
    const colhead = e.target.closest('.mt-colhead');
    if (colhead && !e.target.closest('.mt-name-pill') && !e.target.closest('.mt-col-resize')) {
      e.stopPropagation();
      showColPanel(node, +colhead.dataset.c, colhead);
      return;
    }
    const rh = e.target.closest('.mt-rowh');
    if (rh && rh.dataset.r) {
      e.stopPropagation();
      showRowPanel(node, +rh.dataset.r, rh);
    }
  });
  // #811: the touch door to the same Column menu — press and hold a column header
  // (a finger tap on the header lands on the name pill, which is name edit).
  if (IS_TOUCH) attachBaseHeaderTouchMenu(host, node);
  // column resize: drag the right-edge grip; double-click it to auto-fit (clear width)
  host.addEventListener('mousedown', e => {
    const grip = e.target.closest('.mt-col-resize'); if (!grip) return;
    e.preventDefault(); e.stopPropagation();
    const c = +grip.dataset.c;
    const headCell = host.querySelector(`th[data-c="${c}"]`); // the column header <th> (colhead / computed)
    const startW = Math.round(headCell?.getBoundingClientRect().width || node.colW?.[c] || 120);
    mtColResize = { nodeId: node.id, c, startX: e.clientX, startW };
    document.body.classList.add('mt-resizing');
  });
  host.addEventListener('dblclick', e => {
    const grip = e.target.closest('.mt-col-resize'); if (!grip) return;
    e.preventDefault(); e.stopPropagation();
    const wc = +grip.dataset.c;
    mtSetColWidth(node, wc, null); // auto-fit = clear the pinned width
    flashHint(baseStructMessage('col-width', { label: mtColLabel(mtModelRead(node), wc), n: wc + 1, width: null }));
  });
  // drag-reorder rows / columns via handle drag. The name pill (text edit) and the
  // resize grip are NOT drag handles — dragging the header cell AROUND them reorders.
  host.addEventListener('dragstart', e => {
    if (e.target.closest('.mt-name-pill') || e.target.closest('.mt-col-resize')) { e.preventDefault(); return; }
    const ch = e.target.closest('.mt-colhead'), rh = e.target.closest('.mt-rowh');
    if (ch) mtReorder = { kind:'col', from:+ch.dataset.c };
    else if (rh && rh.dataset.r) mtReorder = { kind:'row', from:+rh.dataset.r };
    else return;
    e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain','');
  });
  host.addEventListener('dragover', e => {
    if (!mtReorder) return;
    const sel = mtReorder.kind==='col' ? '.mt-colhead' : '.mt-rowh';
    const tgt = e.target.closest(sel);
    if (!tgt || (mtReorder.kind==='row' && !tgt.dataset.r)) return;
    e.preventDefault();
    host.querySelectorAll('.mt-dragover').forEach(x => x.classList.remove('mt-dragover'));
    tgt.classList.add('mt-dragover');
  });
  host.addEventListener('drop', e => {
    if (!mtReorder) return;
    e.preventDefault();
    const m = mtModel(node);
    if (mtReorder.kind==='col') {
      const ch = e.target.closest('.mt-colhead');
      if (ch) { const to=+ch.dataset.c, from=mtReorder.from; mtMoveItem(m.aligns, from, to); m.rows.forEach(r => mtMoveItem(r, from, to)); if (node.colW) mtMoveItem(node.colW, from, to); if (node.colRole) mtMoveItem(node.colRole, from, to); if (node.colFmt) mtMoveItem(node.colFmt, from, to); remapNodeColumns(node, { kind:'move', from, to }); mtCommit(node,m); }
    } else {
      const rh = e.target.closest('.mt-rowh');
      if (rh && rh.dataset.r) { mtMoveItem(m.rows, mtReorder.from, +rh.dataset.r); mtCommit(node,m); }
    }
    mtReorder = null; mtClearSelection(); refreshTable(node);
  });
  host.addEventListener('dragend', () => {
    mtReorder = null;
    host.querySelectorAll('.mt-dragover').forEach(x => x.classList.remove('mt-dragover'));
  });
  // begin a rectangular cell selection
  host.addEventListener('mousedown', e => {
    const cell = e.target.closest('.mt-cell'); if (!cell) return;
    mtPointerFocus = true; // the focusin this press causes keeps the click caret
    mtNavSel = null;
    // the header row (the name pills) is the column-control surface, not part of a
    // rectangular data selection — a header drag reorders the column instead.
    if (+cell.dataset.r === 0) return;
    mtDrag = { node, recordEdit, r0:+cell.dataset.r, c0:+cell.dataset.c, started:false };
  });
  host.addEventListener('mouseup', () => { mtPointerFocus = false; });

  // keyboard cell navigation (UXP-2). Tab/Shift+Tab/Enter move between cells; the
  // focusout/focusin handlers above do the commit + #+TBLFM recompute + repaint (the
  // same path a mouse click between cells already exercises). Pipe-table cells are
  // single-line — serializeTable collapses '\n' to a space — so an in-cell break can't
  // round-trip; Enter = down a row, Shift+Enter = up a row (Excel/Sheets convention),
  // never inserts one. Arrows also navigate: ↑/↓ move a row (exiting the base to the
  // adjacent outline point at the top/bottom edge), ←/→ move a column (stopping at the
  // left/right edge). Like ↑/↓, ←/→ move the caret within the cell text first and only
  // jump cells at the text boundary (Tab/Enter stay inside — they edit; arrows
  // navigate). While the "@" insert menu is open on a cell, keys drive the menu.
  host.addEventListener('keydown', e => {
    mtPointerFocus = false; // typing means any pointer-press gesture is over
    const cell = e.target.closest('.mt-cell'); if (!cell) return;
    // Shift+F10 / the Menu (ContextMenu) key on any focused cell → the cell's context
    // menu: the Column sections plus, on a data row, the Row sections (insert/move/
    // delete row), the keyboard door for BOTH axes (not Cmd+M,
    // which collides with macOS minimize). The base menu is reached from the base's
    // bullet (Shift+F10 there) — a clean split: cell focused → cell context menu,
    // bullet focused → base menu. The row handle's click menu stays the pointer path.
    if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
      e.preventDefault();
      const c = +cell.dataset.c;
      showColPanel(node, c, host.querySelector(`th[data-c="${c}"]`) || cell, +cell.dataset.r);
      return;
    }
    if (slashState?.cell && slashState.content === cell && isSlashMenuOpen()) {
      if (e.key==='ArrowDown') { e.preventDefault(); slashMove(1); return; }
      if (e.key==='ArrowUp')   { e.preventDefault(); slashMove(-1); return; }
      if (e.key==='Enter'||e.key==='Tab') { e.preventDefault(); slashApply(); return; }
      if (e.key==='Escape')    { e.preventDefault(); hideSlashMenu(); return; }
    }
    // intentional selection keys: lift the nav-selection flag so the toolbar may show
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') { mtNavSel = null; return; }
    if (e.shiftKey && !e.altKey && (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End')) { mtNavSel = null; return; }   // Alt+Shift+Arrow is the insert chord (below), not cell-selection
    // LEAN FLOOR phase 3: Alt+Arrow MOVES the focused column (left/right) or row (up/down) — a
    // menu-free keyboard twin of the column-panel's Move. Same
    // Alt+Arrow=move convention as the outline. The mtMove* fns guard bounds + re-render; re-focus the
    // cell at its new position so a chain of moves works. (Header row 0 / the footer are protected.)
    if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.key.startsWith('Arrow')) {
      const r = +cell.dataset.r, c = +cell.dataset.c;
      const m = mtModel(node);
      if (e.key === 'ArrowLeft' && c > 0)                       { e.preventDefault(); mtMoveCol(node, c, -1, r); return; }   // #1400: the op lands + says it
      if (e.key === 'ArrowRight' && c < m.aligns.length - 1)    { e.preventDefault(); mtMoveCol(node, c, 1, r);  return; }
      if (e.key === 'ArrowUp' && r > 1)                         { e.preventDefault(); mtMoveRow(node, r, -1, c); return; }   // #1400: the op lands + says it
      if (e.key === 'ArrowDown' && r > 0 && r < mtLastDataRow(node, m)) { e.preventDefault(); mtMoveRow(node, r, 1, c); return; }
      return;   // an out-of-range Alt+Arrow is a no-op (don't fall through to caret nav)
    }
    // LEAN FLOOR phase 3: Alt+R cycles the focused COLUMN's display role (Plain → Status → Date →
    // Number → …), the menu-free twin of the column panel's "Show as". Status/Date are what gate Board
    // / Calendar entry, so this is the keyboard door into those views. Flash the new role (P4 — no menu
    // to show it) + re-focus the same cell so a chain of Alt+R works. Shift+Alt+R cycles backward.
    if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 'r' || e.key === 'R')) {
      e.preventDefault();
      const r = +cell.dataset.r, c = +cell.dataset.c;
      const next = cycleColRole((mtColRoles(node) || [])[c] || null, e.shiftKey ? -1 : 1);   // #922: cycle from the EFFECTIVE role
      mtSetColRole(node, c, next);
      mtFocusCell(node, r, c);
      // #1401: mtSetColRole flashes for both doors; a flash here would fire twice and talk over
      // the status warning.
      return;
    }
    // LEAN FLOOR phase 3: Alt+Shift+Arrow INSERTS a column (←/→ = left/right of this cell) or a row
    // (↑/↓ = above/below), the menu-free twin of the column panel's Insert. The arrow
    // gives axis + side. Re-focus so the new empty cell is ready to type; flash to confirm (P4, no menu).
    // A row insert on the header (r===0) is skipped (rows go around DATA rows); mtInsert* are footer-aware.
    if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && e.key.startsWith('Arrow')) {
      e.preventDefault();
      const r = +cell.dataset.r, c = +cell.dataset.c;
      // #1400: the landing and the sentence live IN the ops, so both doors get them and cannot
      // drift apart. The row ops take the column to land in, which is the one this cell is already
      // in -- the keyboard door knows it and the menu doors do not.
      if (e.key === 'ArrowLeft')  { mtInsertCol(node, c, 'left');  return; }
      if (e.key === 'ArrowRight') { mtInsertCol(node, c, 'right'); return; }
      if (r > 0 && e.key === 'ArrowUp')   { mtInsertRow(node, r, 'above', c); return; }
      if (r > 0 && e.key === 'ArrowDown') { mtInsertRow(node, r, 'below', c); return; }
      return;   // header row +Up/Down, or any other case → no-op (don't fall through)
    }
    // LEAN FLOOR phase 3: Alt+, / Alt+. steps the focused COLUMN narrower / wider (the < / > keys) — the
    // keyboard twin of the fine resize DRAG (the coarse Narrow/Medium/Wide/Fit live in the Width menu).
    // Base = the pinned width, or the measured rendered width when the column is auto (so the first press
    // feels natural). stepColW clamps [MIN,MAX] and returns null at an edge → flash. Re-focus the cell.
    if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.key === ',' || e.key === '.' || e.key === '<' || e.key === '>')) {
      e.preventDefault();
      const r = +cell.dataset.r, c = +cell.dataset.c;
      const pinned = node.colW && node.colW[c];
      const base = pinned != null ? pinned : (host.querySelector(`th[data-c="${c}"]`)?.getBoundingClientRect().width || 160);
      const wider = (e.key === '.' || e.key === '>');
      const next = stepColW(base, wider ? 1 : -1);
      if (next == null) { flashHint(wider ? 'Column is at its widest.' : 'Column is at its narrowest.'); return; }
      mtSetColWidth(node, c, next);
      mtFocusCell(node, r, c);   // the keyboard door keeps YOUR cell, not the header
      // #1415: the same sentence the menu uses, so the two doors onto one write share their copy.
      flashHint(baseStructMessage('col-width', { label: mtColLabel(mtModelRead(node), c), n: c + 1, width: colWidthLabel(next) }));
      return;
    }
    if (e.key.startsWith('Arrow') && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
      const r = +cell.dataset.r, c = +cell.dataset.c;
      const m = mtModel(node);
      // a navigation-placed full selection acts like a spreadsheet cursor: arrows move
      // cells directly; computed cells (no caret) always navigate
      const navState = (mtNavSel === cell && !window.getSelection()?.isCollapsed)
        || cell.classList.contains('mt-computed');
      const sel = window.getSelection();
      if (e.key === 'ArrowDown') {
        if (!navState && !isAtLastLine(cell)) return;
        e.preventDefault();
        if (r < m.rows.length - 1) { mtFocusCell(node, r + 1, c); }
        else                        { navigateToNext(node.id); }
      } else if (e.key === 'ArrowUp') {
        if (!navState && !isAtFirstLine(cell)) return;
        e.preventDefault();
        if (r > 0) { mtFocusCell(node, r - 1, c); }
        else       { navigateToPrev(node.id); }
      } else if (e.key === 'ArrowRight') {
        const atEnd = navState || (sel?.isCollapsed && getCaretOffset(cell) >= (cell.textContent?.length ?? 0));
        if (!atEnd) return;           // move the caret within the cell text first
        e.preventDefault();
        if (c < m.aligns.length - 1) mtFocusCell(node, r, c + 1); // else stop at the right edge
      } else if (e.key === 'ArrowLeft') {
        const atStart = navState || (sel?.isCollapsed && getCaretOffset(cell) === 0);
        if (!atStart) return;         // move the caret within the cell text first
        e.preventDefault();
        if (c > 0) mtFocusCell(node, r, c - 1); // else stop at the left edge
      }
      return;
    }
    if (e.key !== 'Tab' && e.key !== 'Enter') return;
    e.preventDefault();
    const m = mtModel(node);
    const lastRow = m.rows.length - 1, lastCol = m.aligns.length - 1;
    // The Calculate footer (when present) is the last row and is data-only: new rows go
    // ABOVE it, and the "add a row" boundary is the last DATA row, not the footer.
    const hasFooter = mtHasFooter(extractTblfm(node.text));
    const dataLastRow = hasFooter ? lastRow - 1 : lastRow;
    const r = +cell.dataset.r, c = +cell.dataset.c;
    if (e.key === 'Tab' && !e.shiftKey) {
      if (r === dataLastRow && c === lastCol) {    // last data row bottom-right → add a row, land in its first cell
        const mm = mtModel(node);
        mm.rows[r][c] = cell.textContent;          // commit the cell we're leaving before rebuild
        const insertAt = hasFooter ? mm.rows.length - 1 : mm.rows.length; // before the footer
        mm.rows.splice(insertAt, 0, Array(mm.aligns.length).fill(''));
        mtCommit(node, mm);
        refreshTable(node);
        mtFocusCell(node, insertAt, 0);
      } else if (c === lastCol) {                  // row end → next row, first cell
        mtFocusCell(node, r + 1, 0);
      } else {                                     // → next cell right
        mtFocusCell(node, r, c + 1);
      }
    } else if (e.key === 'Tab' && e.shiftKey) {
      if (r === 0 && c === 0) return;              // very first cell → stop
      if (c === 0) mtFocusCell(node, r - 1, lastCol); // row start → previous row, last cell
      else mtFocusCell(node, r, c - 1);            // ← previous cell left
    } else if (e.shiftKey) {                       // Shift+Enter → up one row, same column; stop at top row
      if (r > 0) mtFocusCell(node, r - 1, c);
    } else {                                        // Enter → down one row, same column; stop at last DATA row (not the footer)
      if (r < dataLastRow) mtFocusCell(node, r + 1, c);
    }
  });

}
