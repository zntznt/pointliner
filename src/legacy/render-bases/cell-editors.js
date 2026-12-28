
// ── FR-1 per-role cell editors ────────────────────────────────────────────────
// While a Date- or Status-role cell is focused for editing, a popover under the cell
// offers the value: the Schedule dialog's calendar (buildDatePicker) for a date, the
// owning sequence's states for a status. Picks act on mousedown + preventDefault (the
// caret invariant — the cell keeps focus), write into the cell, and fire 'input' so the
// authored per-keystroke commit runs (a query cell commits on blur, the Phase C path).
// Typing stays primary: the popover is an affordance, never a gate — any typed value
// still lands, and a non-conforming one falls through to plain text as always.
let _cellPopEl = null, _cellPopFor = null;
function hideCellPop() { if (_cellPopEl) { _cellPopEl.classList.remove('on'); _cellPopEl.innerHTML = ''; _cellPopFor = null; } }
function showCellEditorPop(node, cell) {
  const role = (mtColRoles(node) || [])[+cell.dataset.c];
  if (role !== 'date' && role !== 'status') { hideCellPop(); return; }
  if (!_cellPopEl) { _cellPopEl = document.createElement('div'); _cellPopEl.id = 'mt-cellpop'; document.body.appendChild(_cellPopEl); }
  const pop = _cellPopEl;
  pop.innerHTML = ''; _cellPopFor = cell; pop._focusGrid = null;
  const write = v => {
    cell.focus();          // focus FIRST: a query cell's focusin re-reads the model, so write after
    cell.textContent = v;
    cell.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
  };
  if (role === 'date') {
    const picker = buildDatePicker({
      initialEpoch: parseDueDate(cell.textContent.trim()),
      onPick: ep => write(formatEpochDays(ep)),
      onEscape: () => cell.focus(),
    });
    pop.appendChild(picker.el);
    pop._focusGrid = () => picker.focusGrid();
  } else {
    const m = mtModelRead(node);
    const { seq } = boardLanes(m, +cell.dataset.c, allSequences(), mtLastDataRow(node, m));
    const wrap = document.createElement('div'); wrap.className = 'mt-cellpop-states';
    for (const kw of seq.states) {
      const b = document.createElement('span');
      b.className = 'todo-state todo-state-' + escQ(kw.toLowerCase()) + (keywordIsDone(kw) ? ' todo-state-isdone' : (keywordIsHeld(kw) ? ' todo-state-isheld' : ''));
      b.textContent = kw;
      b.setAttribute('role', 'button');
      b.setAttribute('aria-label', 'Set to ' + kw);
      b.addEventListener('mousedown', e => { e.preventDefault(); write(kw); });
      wrap.appendChild(b);
    }
    const none = document.createElement('span');
    none.className = 'mt-cellpop-none'; none.textContent = 'Clear';
    none.setAttribute('role', 'button'); none.setAttribute('aria-label', 'Clear the state');
    none.addEventListener('mousedown', e => { e.preventDefault(); write(''); });
    wrap.appendChild(none);
    pop.appendChild(wrap);
  }
  pop.classList.add('on');
  placePopup(pop, cell.getBoundingClientRect(), 2);
}
// The deferred hide shared by both cell focusout paths: only a genuine focus-leave
// closes the popover (moving INTO it — the calendar grid — keeps it open; moving to
// another role cell re-shows it for that cell via its own focusin).
function scheduleCellPopHide(cell) {
  setTimeout(() => {
    const a = document.activeElement;
    if (_cellPopFor === cell && !(_cellPopEl && _cellPopEl.contains(a)) && a !== cell) hideCellPop();
  }, 0);
}
// Write ONE cell's value through the correct commit path — the keyboard door's writer
// (the cell context menu's Set to / Pick a date rows). Authored: model + the shared
// commit epilogue; query: the Phase C write-through (source prop, undo, announce).
function mtSetCellValue(node, r, c, val) {
  if (node.qbase) {
    const q = qbaseModel(node);
    const src = q.qids[r] ? nodeById(q.qids[r]) : null;
    const field = qbaseColList(node.qbase.cols)[c]?.field.trim();
    if (!src || !field || !qbaseFieldWritable(field)) return;
    // #1123: same routing as the focusout commit. This is a SECOND, independent write site (the
    // cell context menu), so fixing one does not fix the other.
    const route = propWriteRoute(field, val);
    if (route === 'baddate') { flashHint('Not a valid date: ' + val + '. ' + dateFormsHint()); return; }
    pushUndo();
    if (route === 'date') setDateProp(src, field.trim().toLowerCase(), val);
    else setProp(src, field, val);
    markDirty();
    const title = (displayText(src) || '(untitled)').slice(0, 40);   // #1526: stripMd only glyphs a pill ("Payroll 🖩"); displayText says what the row shows
    const stillMatches = qbaseModel(node).qids.includes(src.id);
    flashHint((val ? `Updated ${field} on "${title}".` : `Cleared ${field} on "${title}".`)
      + (stillMatches ? '' : ' It no longer matches this query.'));
    refreshTable(node);
  } else {
    const m = mtModel(node);
    if (!m.rows[r]) return;
    m.rows[r][c] = val;
    mtCommit(node, m);
    mtCommitEpilogue(node);
    refreshTable(node);
  }
}
