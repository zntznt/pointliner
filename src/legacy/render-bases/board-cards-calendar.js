
function bvMoveCard(node, rowIdx, groupBy, kw) {
  const m = mtModel(node);
  if (!m.rows[rowIdx]) return;
  const title = stripMd(String(m.rows[rowIdx][0] || '')) || 'Card';
  pushUndo();   // #1387: dragging a card to another lane REWRITES its status value, so it gets an undo step
  m.rows[rowIdx][groupBy] = kw;
  mtCommit(node, m);
  refreshTable(node);   // rebuilds the widget, so focus + announce must be restored after
  const card = mtHost(node.id)?.querySelector(`.bv-card[data-r="${rowIdx}"]`);
  if (card) card.focus();
  announce(`${title} moved to ${kw}`);
}

function showCardMenu(node, rowIdx, groupBy, anchorEl) {
  const panel = document.getElementById('mt-colpanel');
  panel.innerHTML = '';
  const { addSection, addItem } = mtMenuBuilder(panel);
  const m = mtModel(node);
  const cur = String(m.rows[rowIdx]?.[groupBy] || '').trim().toUpperCase();
  const { seq } = boardLanes(m, groupBy, allSequences(), mtLastDataRow(node, m));
  addSection('Move to');
  seq.states.forEach(kw => addItem(kw, { active: kw === cur, onApply: () => bvMoveCard(node, rowIdx, groupBy, kw) }));
  mtOpenMenu(panel, anchorEl);
}

// The board view (BV-1): lanes are the owning sequence's states in declared order,
// cards are the data rows. Authored bases move cards (drag on desktop, the card
// menu everywhere); a query base's board is read-only rendering (base-views-vision
// §0.4: drag on a query board needs the parked write-through).
function buildBoardWidget(node, model, readOnly) {
  const collapsed = mtCollapsedHost(node, model, readOnly, 'mt-board-host'); if (collapsed) return collapsed;
  const gb = node.view.groupBy;
  const lastRow = mtLastDataRow(node, model);
  const { lanes } = boardLanes(model, gb, allSequences(), lastRow);
  const host = document.createElement('div');
  host.className = 'md-table-host mt-board-host';
  host.dataset.id = node.id;
  let h = mtBaseChromeHtml(node, model, readOnly);
  h += '<div class="bv-lanes">';
  for (const lane of lanes) {
    const label = lane.kw || 'No state';
    const chip = lane.kw
      ? `<span class="todo-state todo-state-${escQ(lane.kw.toLowerCase())}${lane.done ? ' todo-state-isdone' : (lane.held ? ' todo-state-isheld' : '')}">${escHtml(lane.kw)}</span>`   // UXP-161
      : `<span class="bv-lane-none">No state</span>`;
    h += `<div class="bv-lane${lane.done ? ' bv-lane-done' : (lane.held ? ' bv-lane-held' : '')}" data-kw="${escQ(lane.kw || '')}" role="group"`
      + ` aria-label="${escQ(label)}: ${lane.rows.length} card${lane.rows.length === 1 ? '' : 's'}">`
      + `<div class="bv-lane-head">${chip}<span class="bv-lane-count">${lane.rows.length}</span></div>`;
    for (const r of lane.rows) {
      const titleRaw = String(model.rows[r]?.[0] || '');
      h += `<div class="bv-card" data-r="${r}" tabindex="0" role="button"${(!readOnly && !IS_TOUCH) ? ' draggable="true"' : ''}`
        + ` aria-label="${escQ(stripMd(titleRaw) || 'card')}${readOnly ? '' : '. Press Enter to move it to another lane'}">`
        + `<div class="bv-card-title">${mtCellHtml(node, titleRaw, 0)}</div>`;
      for (let c = 1; c < model.aligns.length; c++) {
        // #1401: the groupBy column is normally redundant with the lane heading -- except in the
        // "No state" lane, where the heading is actively WRONG. The row DOES have a status; it is
        // just not one this document declares. Hiding it there would make the real values invisible
        // on every card.
        if (c === gb && lane.kw !== null) continue;
        const v = model.rows[r]?.[c];
        if (!String(v || '').trim()) continue;
        h += `<div class="bv-field"><span class="bv-k">${escHtml(String(model.rows[0]?.[c] || '').trim())}</span>${mtCellHtml(node, v, c, null, r)}</div>`;
      }
      h += '</div>';
    }
    h += '</div>';
  }
  h += '</div>';
  host.innerHTML = h;
  mtWireBaseChrome(host, node);
  if (readOnly) return host;
  // card moves: the menu is the universal door (click/tap, Enter/Space, Shift+F10);
  // drag between lanes is the desktop enhancement on top of it.
  host.querySelectorAll('.bv-card').forEach(card => {
    const r = +card.dataset.r;
    // Open on CLICK with stopPropagation, matching the header opener's contract with the document-level
    // closer ("a click that reaches document is always outside the panel"). Opening on mousedown would let
    // the same gesture's click bubble to document and close the menu it just opened, leaving TOUCH with
    // no move door at all since drag is off there (#417).
    // mousedown keeps only the caret-invariant preventDefault (focus must not leave an active edit).
    card.addEventListener('mousedown', e => {
      if (e.target.closest('.node-link, a, .dice-roll, .mk-roll, .gr-roll, .math-roll, .var-pill')) return;
      e.preventDefault(); e.stopPropagation();
    });
    card.addEventListener('click', e => {
      if (e.target.closest('.node-link, a, .dice-roll, .mk-roll, .gr-roll, .math-roll, .var-pill')) return;
      e.stopPropagation();
      showCardMenu(node, r, gb, card);
    });
    card.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ' || (e.key === 'F10' && e.shiftKey) || e.key === 'ContextMenu') {
        e.preventDefault(); e.stopPropagation();
        showCardMenu(node, r, gb, card);
        return;
      }
      // LEAN FLOOR phase 3: Alt+Left/Right moves this card to the prev/next lane (the keyboard twin of
      // the card menu's "Move to" / the desktop drag). Same Alt+Arrow=move convention as the base cell
      // column/row move. bvMoveCard writes the target keyword into the groupBy cell + re-focuses the
      // card; nextLaneKw clamps at the first/last lane (no wrap), and an edge move flashes rather than
      // silently doing nothing. Read-only (query) boards have no move — the menu isn't wired there.
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault(); e.stopPropagation();
        const m = mtModel(node);
        const { seq } = boardLanes(m, gb, allSequences(), mtLastDataRow(node, m));
        const next = nextLaneKw(seq.states, m.rows[r]?.[gb], e.key === 'ArrowRight' ? 1 : -1);
        if (next == null) { flashHint(e.key === 'ArrowRight' ? 'Already in the last lane.' : 'Already in the first lane.'); return; }
        bvMoveCard(node, r, gb, next);
      }
    });
    card.addEventListener('dragstart', e => {
      e.dataTransfer.setData('text/plain', String(r));
      e.dataTransfer.effectAllowed = 'move';
      card.classList.add('bv-dragging');
    });
    card.addEventListener('dragend', () => card.classList.remove('bv-dragging'));
  });
  host.querySelectorAll('.bv-lane').forEach(lane => {
    lane.addEventListener('dragover', e => { e.preventDefault(); lane.classList.add('bv-dragover'); });
    lane.addEventListener('dragleave', () => lane.classList.remove('bv-dragover'));
    lane.addEventListener('drop', e => {
      e.preventDefault(); lane.classList.remove('bv-dragover');
      const r = +e.dataTransfer.getData('text/plain');
      const kw = lane.dataset.kw;
      if (Number.isFinite(r) && kw) bvMoveCard(node, r, gb, kw);
    });
  });
  return host;
}

// The cards view (BV-2): a reading view. Every data row is a card in a responsive
// grid; the first column is the card title, the rest its fields, all painted through
// the role-aware cell renderer so chips, pills, and images compose (a cell holding an
// image paints as the card's cover; a per-cell grammar pill makes a re-rollable deck
// of generative cards). No group field, no editing gesture; links and pills inside
// stay live through the base content handlers. Read-only by construction.
function buildCardsWidget(node, model, readOnly) {
  const collapsed = mtCollapsedHost(node, model, readOnly, 'mt-cards-host'); if (collapsed) return collapsed;
  const lastRow = mtLastDataRow(node, model);
  const host = document.createElement('div');
  host.className = 'md-table-host mt-cards-host';
  host.dataset.id = node.id;
  const roles = mtColRoles(node);
  // #955: a card's title and fields are REAL GRID CELLS — `.mt-cell` with the row/column
  // coordinates the shared handlers read. That is the whole of "the gallery is editable now": the
  // layer is delegated on `host` and addressed by coordinate, so the cells simply exist in a
  // different layout. The column name pill has been proving this since BV-1 (a `.mt-cell` inside
  // a `<th>`, riding every handler unchanged).
  const ro = readOnly ? '' : ' contenteditable="true"';
  const cell = (r, c, raw) =>
    `<div class="mt-cell" data-r="${r}" data-c="${c}"${ro} role="textbox"`
    + ` aria-label="${escQ((String(model.rows[0]?.[c] || '').trim() || 'Field ' + (c + 1)) + ', card ' + r)}"`
    + `>${mtCellHtml(node, raw, c, roles, r)}</div>`;
  let h = mtBaseChromeHtml(node, model, readOnly);
  h += '<div class="gv-grid">';
  for (let r = 1; r <= lastRow; r++) {
    const titleRaw = String(model.rows[r]?.[0] || '');
    h += `<div class="gv-card" data-r="${r}"${readOnly ? '' : ' tabindex="-1"'} role="group" aria-label="${escQ(stripMd(titleRaw) || 'card')}">`
      + (readOnly ? '' : `<button type="button" class="gv-card-menu" tabindex="-1" aria-label="${escQ('Options for ' + (stripMd(titleRaw) || 'this card'))}"><span aria-hidden="true">⋯</span></button>`)
      + `<div class="gv-card-title">${cell(r, 0, titleRaw)}</div>`;
    for (let c = 1; c < model.aligns.length; c++) {
      // Empty fields render too, as a placeholder cell. Skipping them would
      // leave holes in the (r,c) grid, and mtFocusCell resolves by `.mt-cell[data-r][data-c]`
      // selector, so Tab and the arrows would dead-end on the first blank. A dense grid is a
      // requirement of the navigation model, not a cosmetic choice.
      const v = model.rows[r]?.[c];
      const k = String(model.rows[0]?.[c] || '').trim();
      const blank = !String(v || '').trim();
      h += `<div class="bv-field${blank ? ' bv-field-blank' : ''}"><span class="bv-k">${escHtml(k)}</span>${cell(r, c, v)}</div>`;
    }
    h += '</div>';
  }
  if (!readOnly) h += `<button type="button" class="gv-card gv-card-add" aria-label="Add a card">`
    + `<span aria-hidden="true">+</span> New card</button>`;
  h += '</div>';
  host.innerHTML = h;
  mtWireBaseChrome(host, node);
  mtSetRovingCell(host, host.querySelector('.mt-cell[data-r="1"]') || host.querySelector('.mt-cell'));
  if (readOnly) return host;
  mtWireCells(host, node);
  mtWireCardOps(host, node);
  mtInitGlobal();
  return host;
}

// #955: the card-level structure ops for the gallery — reorder, add, delete. Every one is a DOOR
// onto a row op that already exists and is already tested (mtMoveRow / mtInsertRow / mtDeleteRow);
// nothing here computes a new way to change a base. Delegated on `host`, like the cell layer, so a
// refreshTable rebuild does not need re-wiring.
//
// A card is a row, so "move a card" is "move a row" and the two views can never disagree about the
// order — the order is the document's, not the view's.
function mtWireCardOps(host, node) {
  const cardOf = el => el?.closest?.('.gv-card');
  const rowOf = el => { const c = cardOf(el); return c ? +c.dataset.r : NaN; };

  // Drag to reorder. Desktop only, matching the board (touch drags scroll the grid; the card menu
  // is the touch door, as it is on the board).
  if (!IS_TOUCH) {
    host.querySelectorAll('.gv-card').forEach(card => {
      card.draggable = true;
      card.addEventListener('dragstart', e => {
        // A drag starting inside a cell being edited is a text selection, not a card move.
        if (e.target.closest('.mt-cell[contenteditable]') === document.activeElement) { e.preventDefault(); return; }
        e.dataTransfer.setData('text/plain', card.dataset.r);
        e.dataTransfer.effectAllowed = 'move';
        card.classList.add('gv-dragging');
      });
      card.addEventListener('dragend', () => {
        card.classList.remove('gv-dragging');
        host.querySelectorAll('.gv-drop-before,.gv-drop-after').forEach(x => x.classList.remove('gv-drop-before', 'gv-drop-after'));
      });
      card.addEventListener('dragover', e => {
        e.preventDefault();
        const r = card.getBoundingClientRect();
        const after = cardDropAfter(r, e.clientX, e.clientY);
        card.classList.toggle('gv-drop-after', after);
        card.classList.toggle('gv-drop-before', !after);
      });
      card.addEventListener('dragleave', () => card.classList.remove('gv-drop-before', 'gv-drop-after'));
      card.addEventListener('drop', e => {
        e.preventDefault();
        const from = +e.dataTransfer.getData('text/plain');
        const r = card.getBoundingClientRect();
        const to = reorderIndex(from, +card.dataset.r, cardDropAfter(r, e.clientX, e.clientY));
        host.querySelectorAll('.gv-drop-before,.gv-drop-after').forEach(x => x.classList.remove('gv-drop-before', 'gv-drop-after'));
        if (!Number.isFinite(from) || to === from) return;
        mtMoveRowTo(node, from, to);
      });
    });
  }

  // The card menu: the touch door for moving, and where add/delete live.
  host.querySelectorAll('.gv-card-menu').forEach(btn => {
    const open = () => { const r = rowOf(btn); if (Number.isFinite(r)) showGalleryCardMenu(node, r, btn); };
    btn.addEventListener('mousedown', e => { e.preventDefault(); open(); });   // caret invariant
    btn.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
  });

  const add = host.querySelector('.gv-card-add');
  if (add) {
    const go = () => {
      const m = mtModelRead(node);
      const last = mtLastDataRow(node, m);
      mtInsertRow(node, last, 'below');
      // Land the caret in the new card's title, so adding one and naming it is a single motion.
      requestAnimationFrame(() => mtFocusCell(node, last + 1, 0));
    };
    add.addEventListener('mousedown', e => { e.preventDefault(); go(); });
    add.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
  }
}

// The card's own menu: a card is a row, so its menu is the row ops and nothing else (showColPanel,
// handed a rowIdx, would open the COLUMN's menu). Same shape and same builder as the board's
// showCardMenu.
function showGalleryCardMenu(node, rowIdx, anchorEl) {
  const panel = document.getElementById('mt-colpanel');
  panel.innerHTML = '';
  const { addSection, addItem } = mtMenuBuilder(panel);
  const m = mtModelRead(node);
  const lastDataRow = mtLastDataRow(node, m);
  const minRows = mtHasFooter(extractTblfm(node.text)) ? 3 : 2;
  addSection('Add a card');
  addItem('Before this one', { onApply: () => mtInsertRow(node, rowIdx, 'above') });
  addItem('After this one',  { onApply: () => mtInsertRow(node, rowIdx, 'below') });
  addSection('Move', true);
  addItem('Earlier', { disabled: rowIdx <= 1,           onApply: () => mtMoveRow(node, rowIdx, -1) });
  addItem('Later',   { disabled: rowIdx >= lastDataRow, onApply: () => mtMoveRow(node, rowIdx,  1) });
  addSection('Remove', true);
  addItem('Delete this card', { danger: true, disabled: m.rows.length <= minRows,
    onApply: () => mtDeleteRow(node, rowIdx) });
  mtOpenMenu(panel, anchorEl);
}

// Move a row to an absolute index. mtMoveRow only steps by ±1 (it is the menu's Up/Down), and a
// drag lands anywhere, so this is the same commit with an arbitrary destination.
function mtMoveRowTo(node, from, to) {
  const m = mtModel(node);
  const last = mtLastDataRow(node, m);
  if (from < 1 || from > last || to < 1 || to > last || to === from) return;
  pushUndo();   // #1387: a base reshape is one undo step
  mtMoveItem(m.rows, from, to);
  mtCommit(node, m); mtClearSelection(); refreshTable(node);
  requestAnimationFrame(() => {
    const card = mtHost(node.id)?.querySelector(`.gv-card[data-r="${to}"]`);
    if (card) card.focus();
  });
  announce(`Card moved to position ${to}`);
}

// The calendar view (BV-3): the FR-1 date column places each row on a month grid.
// Reuses the agenda's pure cells model (agendaMonthCells over calendarMonthGrid);
// the month anchor is session-only view state (like the agenda's own month). Rows
// without a parseable date are surfaced in a strip, never silently dropped (P4).
const _calMonthByNode = new WeakMap();   // node -> { anchor, openDay }, never serialized
function buildCalendarWidget(node, model, readOnly) {
  const collapsed = mtCollapsedHost(node, model, readOnly, 'mt-cal-host'); if (collapsed) return collapsed;
  const di = node.view.dateBy;
  const lastRow = mtLastDataRow(node, model);
  const { items, undated } = calBaseItems(model, di, lastRow);
  const view = _calMonthByNode.get(node);
  const anchor = view?.anchor ?? dueDateToday();
  const cells = agendaMonthCells(items, anchor);
  // #527: calMonthTitle speaks the active calendar ("Hammer 1005"), in the same CAL_MONTHS voice
  // as every other month pane, never the LOCALE-dependent toLocaleDateString (P1).
  const monthLabel = calMonthTitle(anchor);
  const host = document.createElement('div');
  host.className = 'md-table-host mt-cal-host';
  host.dataset.id = node.id;
  if (activeCalendar()) {   // fiction grid geometry; absent = the stock 7-column CSS
    host.style.setProperty('--cal-cols', String(calWeekLen()));
    host.classList.toggle('cal-wide', calWeekLen() > 8);
  }
  let h = mtBaseChromeHtml(node, model, readOnly);
  h += `<div class="cv-nav"><button type="button" class="cv-btn" data-nav="-1" aria-label="Previous month">\u2039</button>`
    + `<span class="cv-title" aria-live="polite">${escHtml(monthLabel)}</span>`
    + `<button type="button" class="cv-btn" data-nav="1" aria-label="Next month">\u203A</button>`
    + `<button type="button" class="cv-btn cv-today" data-nav="0" aria-label="Jump to the current month">Today</button></div>`;
  h += '<div class="cv-dow" aria-hidden="true">' + calWeekHeads().map(hd => `<span>${escHtml(hd.short)}</span>`).join('') + '</div>';   // #527: fiction weekday eyebrows
  h += '<div class="cv-grid">';
  for (const cell of cells) {
    h += `<div class="cv-cell${cell.inMonth ? '' : ' cv-out'}${cell.isToday ? ' cv-today-cell' : ''}">`
      + `<span class="cv-dom">${cell.dom}</span>`;
    const more = cell.items.length - 3, open = more > 0 && view?.openDay === cell.epochDay;
    (open ? cell.items : cell.items.slice(0, 3)).forEach(it => {
      h += `<div class="cv-chip">${mtCellHtml(node, String(model.rows[it.r]?.[0] || ''), 0)}</div>`;
    });
    if (more > 0) h += `<button type="button" class="agd-more cv-more" data-day="${cell.epochDay}" aria-expanded="${open}"`
      + ` aria-label="${escQ((open ? 'Show less' : `Show ${more} more row${more === 1 ? '' : 's'}`) + ' for ' + calDayLabel(cell.epochDay))}">`
      + `${open ? 'Show less' : `+${more} more`}</button>`;
    h += '</div>';
  }
  h += '</div>';
  if (undated.length)
    h += `<div class="cv-undated">${undated.length} row${undated.length === 1 ? '' : 's'} without a date (shown in Table view)</div>`;
  host.innerHTML = h;
  mtWireBaseChrome(host, node);
  host.querySelectorAll('.cv-btn, .cv-more').forEach(b => {
    const activate = () => {
      const nav = b.dataset.nav, day = Number(b.dataset.day);
      const refocus = nav != null || b === document.activeElement, x = host.scrollLeft;
      if (nav != null) _calMonthByNode.set(node, { anchor: +nav === 0 ? dueDateToday() : addMonths(anchor, +nav) });
      else _calMonthByNode.set(node, { anchor, openDay: view?.openDay === day ? null : day });
      const fresh = buildTableWidget(node, readOnly);   // not refreshTable: it re-runs the formulas, which writes node.text
      host.replaceWith(fresh); sayLongDecimalShown(); scheduleReconcile();
      fresh.scrollLeft = x;
      if (refocus) fresh.querySelector(nav != null ? `.cv-btn[data-nav="${nav}"]` : `.cv-more[data-day="${day}"]`)?.focus();
    };
    b.addEventListener('mousedown', e => { e.preventDefault(); e.stopPropagation(); });
    b.addEventListener('click', e => { e.stopPropagation(); activate(); });
    b.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); activate(); }
    });
  });
  return host;
}
