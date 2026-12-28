
let mtPanelReturn = null, mtPanelReturnSel = null;
function hideColPanel() {
  const p = document.getElementById('mt-colpanel');
  if (p) p.classList.remove('on');
  const ret = mtPanelReturn, sel = mtPanelReturnSel;
  mtPanelReturn = null; mtPanelReturnSel = null;
  // #1383: a menu item runs `onApply(); hideColPanel()`, and an apply that rebuilds the base (the
  // rows cap, a column op) DETACHES the opener in between, so re-find the twin by the same key
  // refreshTable restores with.
  // #1400: an apply that DELIBERATELY relocated focus (a structural op landing on the column it just
  // moved, or on the survivor of a delete) must not have it yanked back to a stale opener. The
  // restore below only has a target on the KEYBOARD path: on the mouse path nothing in the base
  // held focus when the menu opened.
  const ae = document.activeElement;
  if (ae && ae !== document.body && ae.closest && ae.closest('.md-table-host')) return;
  const live = ret && ret.isConnected ? ret : (sel ? document.querySelector(sel) : null);
  if (live) try { live.focus(); } catch (_) {}
}
// One-shot dismissal guard (#811). Menus opened from a MOUSEDOWN-activated control
// (a bullet-menu row via mkCmdItem, the chrome Rows button, a Column-options list
// row) get the SAME gesture's trailing click delivered AFTER the panel is open —
// and it lands outside the panel, so the document-level outside-click closed the
// menu in the same breath it opened (the header/row-handle openers never hit this:
// they open on CLICK and stop propagation). The opener arms the guard; the next
// click inside the window is that tail and is swallowed once. An unconsumed guard
// (keyboard activation has no click tail) expires harmlessly.
let _mtPanelOpenGuard = 0;
function mtGuardPanelDismiss() { _mtPanelOpenGuard = Date.now() + 350; }

// Shared builders for the column/row dropdown menus (§7.1 menu pattern: role=menu/
// menuitem, arrow/Enter/Esc nav, reduced-motion). Both reuse the one #mt-colpanel
// element (only one menu is open at a time).
function mtMenuBuilder(panel) {
  const addSection = (label, sep) => {
    const s = document.createElement('div');
    s.className = 'mt-col-section' + (sep ? ' mt-col-sep' : '');
    s.textContent = label;
    panel.appendChild(s);
  };
  const addItem = (label, { active = false, disabled = false, danger = false, title = '', icon = '', note = '', onApply } = {}) => {
    const item = document.createElement('div');
    item.className = 'mt-col-item' + (active ? ' on' : '') + (disabled ? ' mt-col-disabled' : '') + (danger ? ' mt-col-danger' : '');
    item.setAttribute('role', 'menuitem');
    item.setAttribute('tabindex', '-1');
    if (disabled) item.setAttribute('aria-disabled', 'true');
    // #1469: an optional DESCRIPTION, never the name — the visible label is still the accessible
    // name (P3-1 forbids `title` alone). For the two items whose meaning depends on the data
    // ("Ascending" of what?), this is what says which reading is about to be applied.
    if (title) { item.title = title; item.setAttribute('aria-description', title); }
    // Escape at the sink: `label` reaches here unescaped from attacker-controlled sidecar
    // data (showCardMenu passes raw seq.states keywords from a malicious _seq). This is the
    // twin of renderCmd's cmd-info sink, which already escapes the same source; every caller
    // passes a plain string, so escaping here is idempotent and the correct single escape point.
    item.innerHTML = '<span class="mt-col-item-label">' + escHtml(label) + '</span>' +
                     '<span class="mt-col-item-check" aria-hidden="true">✓</span>';
    if (icon) item.insertAdjacentHTML('afterbegin', '<i class="' + escHtml(icon) + '" aria-hidden="true"></i>');
    if (note) item.lastChild.outerHTML = '<span class="mt-col-item-note">' + escHtml(note) + '</span>';   // its state, in words, where a choice has its tick
    if (!disabled) item.addEventListener('mousedown', e => { e.preventDefault(); onApply(); hideColPanel(); });
    panel.appendChild(item);
  };
  const addRule = () => { const r = document.createElement('div'); r.className = 'mt-col-rule'; r.setAttribute('role', 'separator'); panel.appendChild(r); };
  return { addSection, addItem, addRule };
}
function mtOpenMenu(panel, anchorEl) {
  mtPanelReturn = document.activeElement;
  // #1383: remember WHAT it was, not only WHICH node, so a rebuild between open and close is survivable.
  mtPanelReturnSel = baseRefocusSelector(baseFocusDescriptor(mtPanelReturn));
  panel.classList.add('on');
  placePopup(panel, anchorEl.getBoundingClientRect(), 2);
  requestAnimationFrame(() => {
    (panel.querySelector('.mt-col-item.on:not(.mt-col-disabled)') || panel.querySelector('.mt-col-item:not(.mt-col-disabled)'))?.focus();
  });
}

// The consolidated Row menu: Insert · Move · Delete — the lean replacement for the
// per-row drag/delete gutter. Opened by clicking the row's hover handle (drag still
// reorders); Alt+↑/↓ on a focused cell is the keyboard twin for Move.
function showRowPanel(node, rowIdx, anchorEl) {
  const panel = document.getElementById('mt-colpanel');
  panel.innerHTML = '';
  const model = mtModel(node);
  const lastDataRow = mtLastDataRow(node, model);
  const minRows = mtHasFooter(extractTblfm(node.text)) ? 3 : 2;
  const { addSection, addItem } = mtMenuBuilder(panel);

  addSection('Insert row');
  addItem('Insert above', { onApply: () => mtInsertRow(node, rowIdx, 'above') });
  addItem('Insert below', { onApply: () => mtInsertRow(node, rowIdx, 'below') });

  addSection('Move row', true);
  addItem('Move up',   { disabled: rowIdx <= 1,           onApply: () => mtMoveRow(node, rowIdx, -1) });
  addItem('Move down', { disabled: rowIdx >= lastDataRow, onApply: () => mtMoveRow(node, rowIdx,  1) });

  addSection('Delete', true);
  addItem('Delete row', { danger: true, disabled: model.rows.length <= minRows, onApply: () => mtDeleteRow(node, rowIdx) });

  mtOpenMenu(panel, anchorEl);
}

// The consolidated Column panel: Calculate · Alignment · Width · Insert · Move · Delete.
// One panel, growing by section. Every column op lives here so the header stays clean
// and nothing is drag/double-click-only.
function showColPanel(node, colIdx, anchorEl, rowIdx = null) {
  const panel = document.getElementById('mt-colpanel');
  panel.innerHTML = '';
  const col1 = colIdx + 1;
  const model = mtModel(node);
  const ncols = model.aligns.length;
  const tblfm = extractTblfm(node.text);
  const curAgg = mtColAggKind(tblfm, col1);
  const curAlign = model.aligns[colIdx] || null;   // #1475: unset is its own state, not 'left'
  const { addSection, addItem } = mtMenuBuilder(panel);

  // Row-section eligibility, also used by the Formula section (cell formulas
  // target data rows only — Calculate owns the footer, headers hold names).
  const lastDataRow = mtLastDataRow(node, model);
  const rowOps = rowIdx != null && rowIdx >= 1 && rowIdx <= lastDataRow;

  // Cell pills: a focused cell shows its RAW token, so the rendered
  // pill's click target does not exist while navigating by keyboard — surface the same
  // re-roll/edit/freeze actions here, in the cell's own context menu (Shift+F10), with
  // the same labels as the bullet menu's Pills section (P1).
  const cellRaw = rowOps ? String(model.rows[rowIdx]?.[colIdx] ?? '') : '';
  const pillRows = cellRaw.includes('[[') ? collectPillActions(node, cellRaw) : [];
  if (pillRows.length) {
    addSection('Cell pills');
    for (const pr of pillRows) addItem(pr.label, { onApply: pr.fn });
  }

  addSection('Calculate', pillRows.length > 0);
  [['sum','Sum'],['avg','Average'],['count','Count'],['min','Min'],['max','Max'],['none','None']]
    .forEach(([fn, label]) => addItem(label, { active: fn === curAgg, onApply: () => mtApplyAggregate(node, colIdx, fn) }));

  // Formula (UXP-3 Part B): the dialog front door for arbitrary #+TBLFM
  // assignments. Opened a frame late so hideColPanel's focus-restore runs first —
  // the dialog then captures the CELL as its return-focus target, not the
  // about-to-vanish menu item.
  addSection('Formula', true);
  const colLhs = '$' + col1;
  addItem('Column formula…', { active: tblfmGetAssign(tblfm, colLhs) != null,
    onApply: () => requestAnimationFrame(() => openFormulaDialog(node, colLhs, 'Column', { r: 1, c: colIdx })) });
  if (rowOps) {
    const cellLhs = '@' + (rowIdx + 1) + '$' + col1;
    addItem('Cell formula…', { active: tblfmGetAssign(tblfm, cellLhs) != null,
      onApply: () => requestAnimationFrame(() => openFormulaDialog(node, cellLhs, 'Cell', { r: rowIdx, c: colIdx })) });
  }

  // FR-1 per-role editors, the keyboard doors: a Status cell lists its sequence's
  // states to set directly; a Date cell opens the calendar (focused into the grid).
  // The popover itself is the pointer path; these menu rows are its Shift+F10 twin.
  const cellRole = (mtColRoles(node) || [])[colIdx];
  if (rowOps && cellRole === 'status') {
    const mr = mtModelRead(node);
    const { seq } = boardLanes(mr, colIdx, allSequences(), mtLastDataRow(node, mr));
    const curVal = String(mr.rows[rowIdx]?.[colIdx] || '').trim().toUpperCase();
    addSection('Set to', true);
    seq.states.forEach(kw => addItem(kw, { active: kw === curVal, onApply: () => mtSetCellValue(node, rowIdx, colIdx, kw) }));
    addItem('Clear', { active: curVal === '', onApply: () => mtSetCellValue(node, rowIdx, colIdx, '') });
  }
  if (rowOps && cellRole === 'date') {
    addSection('Date', true);
    addItem('Pick a date (calendar)…', { onApply: () => requestAnimationFrame(() => {
      // the panel's close restored focus to the cell; re-open its popover and enter the grid
      // `.mt-cell[data-r][data-c]`, not `td[...]`: a card's field is a div (#955).
      const cellEl = mtHost(node.id)?.querySelector(`.mt-cell[data-r="${rowIdx}"][data-c="${colIdx}"]`);
      if (!cellEl) return;
      cellEl.focus();
      showCellEditorPop(node, cellEl);
      _cellPopEl?._focusGrid?.();
    }) });
  }

  addSection('Show as', true);
  const curRole = (mtColRoles(node) || [])[colIdx] || null;   // #922: reflect the EFFECTIVE role (inferred or hand-set)
  [[null, 'Plain text'], ['status', 'Status'], ['date', 'Date'], ['number', 'Number']]
    .forEach(([role, label]) => addItem(label, { active: curRole === role, onApply: () => mtSetColRole(node, colIdx, role) }));
  // ε: a Number column can format as money/measure/percent (the {= } pill's format, per column).
  // Shown under Number since that role is what makes the format render. Opened a frame late like
  // Column formula… so hideColPanel's focus-restore runs first and the dialog captures the cell.
  if (curRole === 'number')
    addItem('Number format…', { active: node.colFmt?.[colIdx] != null,
      onApply: () => requestAnimationFrame(() => openColFmtDialog(node, colIdx)) });

  // SV-1: the one-shot sort (a data operation — writes the order, undoable). Role-aware:
  // the Show as section above it decides how this column compares.
  // #1469: name the READING, before the pick and after it. "Ascending" alone says nothing about
  // whether 100 lands above or below 3, so the section says how this column is being read and each
  // item says what it will do with it. Same record the confirmation flash reuses, so they cannot
  // drift apart.
  const sortCopy = sortReadingCopy(sortReading(model.rows, colIdx, curRole, lastDataRow));
  addSection(`Sort rows (${sortCopy.as})`, true);
  addItem('Ascending',  { title: capFirst(sortCopy.asc),  onApply: () => mtSortBase(node, colIdx, 'asc') });
  addItem('Descending', { title: capFirst(sortCopy.desc), onApply: () => mtSortBase(node, colIdx, 'desc') });

  addSection('Alignment', true);
  // #1475: the unset state is selectable and says what it resolves to, so the tick can never sit on
  // a row the cells disagree with, and there is a route back after you pick an explicit alignment.
  // Same shape as the Width section below, which has always offered its own auto state first.
  addItem(`Automatic (${effectiveAlign(null, curRole, colIsNumeric(model.rows, colIdx, lastDataRow))})`,
    { active: curAlign == null, onApply: () => mtSetAlign(node, colIdx, null) });
  [['left','Left'],['center','Center'],['right','Right']]
    .forEach(([al, label]) => addItem(label, { active: al === curAlign, onApply: () => mtSetAlign(node, colIdx, al) }));

  addSection('Width', true);
  const curW = node.colW && node.colW[colIdx];
  // #1415: the deliberate doors land + say it; mtSetColWidth itself stays quiet because a mouse
  // resize drag also calls it. COL_W_PRESETS is the one home for the preset names.
  const setW = (w) => { mtSetColWidth(node, colIdx, w); mtFocusCell(node, 0, colIdx);
    flashHint(baseStructMessage('col-width', { label: mtColLabel(model, colIdx), n: colIdx + 1, width: colWidthLabel(w) })); };
  addItem('Fit to content', { active: curW == null, onApply: () => setW(null) });
  COL_W_PRESETS.forEach(([label, w]) => addItem(label, { active: curW === w, onApply: () => setW(w) }));

  addSection('Insert column', true);
  addItem('Insert left',  { onApply: () => mtInsertCol(node, colIdx, 'left') });
  addItem('Insert right', { onApply: () => mtInsertCol(node, colIdx, 'right') });

  addSection('Move column', true);
  addItem('Move left',  { disabled: colIdx === 0,         onApply: () => mtMoveCol(node, colIdx, -1) });
  addItem('Move right', { disabled: colIdx === ncols - 1, onApply: () => mtMoveCol(node, colIdx,  1) });

  // Row sections — added when opened from a data cell (the Shift+F10 keyboard door),
  // so the cell's context menu covers its row too; the row handle's click menu
  // (showRowPanel) stays the pointer path. Header (r=0) and footer rows get none.
  if (rowOps) {
    const minRows = mtHasFooter(tblfm) ? 3 : 2;
    addSection('Insert row', true);
    addItem('Insert above', { onApply: () => mtInsertRow(node, rowIdx, 'above', colIdx) });
    addItem('Insert below', { onApply: () => mtInsertRow(node, rowIdx, 'below', colIdx) });
    addSection('Move row', true);
    addItem('Move up',   { disabled: rowIdx <= 1,           onApply: () => mtMoveRow(node, rowIdx, -1, colIdx) });
    addItem('Move down', { disabled: rowIdx >= lastDataRow, onApply: () => mtMoveRow(node, rowIdx,  1, colIdx) });
    addSection('Delete', true);
    addItem('Delete column', { danger: true, disabled: ncols <= 1, onApply: () => mtDeleteCol(node, colIdx) });
    addItem('Delete row',    { danger: true, disabled: model.rows.length <= minRows, onApply: () => mtDeleteRow(node, rowIdx, colIdx) });   // #1400: land in the column this menu was opened from
  } else {
    addSection('Delete', true);
    addItem('Delete column', { danger: true, disabled: ncols <= 1, onApply: () => mtDeleteCol(node, colIdx) });
  }

  mtOpenMenu(panel, anchorEl);
}

// Touch door to the Column menu (#811): PRESS AND HOLD a column header. The mouse
// path (click the header around the name pill) has no finger-sized target — the
// pill fills the header, so a tap lands in name edit. Mirrors the bullet's
// attachBulletTouchGestures: a 450ms hold opens the menu, movement past slop
// hands the gesture back to the native pan/scroll, and a fired hold swallows its
// own tap tail (touchend preventDefault) so the name pill under the finger never
// enters edit and the trailing click can't dismiss the just-opened panel. No
// touch-action change: a stationary hold needs none, and the grid's pan must stay
// native (see the base touch-action note in the hover:none CSS). A focused pill
// (name edit in progress) keeps its native selection behavior. Attached only on
// touch devices (IS_TOUCH), only on editable grids (read-only bases render
// .mt-headcell, never .mt-colhead, so the selector cannot match there).
function attachBaseHeaderTouchMenu(host, node) {
  let timer = null, sx = 0, sy = 0, fired = false;
  const cancel = () => { if (timer) { clearTimeout(timer); timer = null; } };
  host.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse') return;   // a real mouse has the click zone + hover cues
    const colhead = e.target.closest('.mt-colhead');
    if (!colhead || e.target.closest('.mt-col-resize')) return;
    const pill = e.target.closest('.mt-name-pill');
    if (pill && pill === document.activeElement) return;   // mid name-edit: native selection wins
    sx = e.clientX; sy = e.clientY; fired = false;
    cancel();
    timer = setTimeout(() => {
      timer = null; fired = true;
      if (navigator.vibrate) try { navigator.vibrate(8); } catch (_) {}
      showColPanel(node, +colhead.dataset.c, colhead);
    }, 450);
  });
  host.addEventListener('pointermove', e => {
    if (timer && Math.hypot(e.clientX - sx, e.clientY - sy) > 10) cancel();   // a pan/scroll, not a hold
  });
  host.addEventListener('pointerup', cancel);
  host.addEventListener('pointercancel', () => { cancel(); fired = false; });
  // A fired hold must swallow its own tap tail: without this the synthesized click
  // focuses the contenteditable name pill (name edit) under the open menu, and the
  // document-level outside-click handler closes the panel the hold just opened.
  host.addEventListener('touchend', e => {
    if (!fired) return;
    fired = false;
    if (e.cancelable) e.preventDefault();
  }, { passive: false });
  // Chromium fires contextmenu at its own long-press threshold; the Column menu is
  // already open by then — suppress the competing native callout for the fired hold.
  host.addEventListener('contextmenu', e => { if (fired) e.preventDefault(); });
}
