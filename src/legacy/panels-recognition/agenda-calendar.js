
// Which day is currently expanded (epoch-day) in the Week/Month view — clicking an
// overflowing day pins it to show every item; a re-render (nav, edit) resets it. Scoped to
// the active view instance; null = none expanded.
let _agExpandedDay = null;

// Shared cell filler for Week columns and Month cells. Fills `box` with a "x · y" count
// summary and the day's items — active first (done sinks). When there are more items than
// `limit` and this day isn't the expanded one, it shows `limit` items + a clickable "+N"
// that expands THIS day (extends the box in place to show all, no floating popover). The
// expanded box stays within the view. `repaint` re-renders the whole view.
// The day box has a FIXED height (sized to the window). We render the count badge, then ALL
// items active-first into a flex region that CLIPS overflow (CSS), then let layout tell us
// whether anything got cut: if it did, we swap in a "+N more" expander. No magic per-cell
// limit — whatever fits, fits, at any cell size. Expanding removes the clip (agd-expanded).
// The agenda calendar "+" routes through the capture strip rather than committing a point
// itself (#463): capture already requires non-empty text (no empty-point
// litter), shows its inbox destination, opens the picker when no inbox is set, and never
// zooms the outline away from the calendar. We just pre-load the due date; doCapture stamps it.
function createDatedPointOnInbox(epochDay) {
  captureDue = epochDay;
  openCaptureDialog();          // opens (or re-focuses) the strip on its current/first inbox; picker if none. Always renders, so the due chip shows.
  flashHint('Type a point to schedule for ' + formatDateConcrete(epochDay) + '.');
}

function fillAgendaDay(box, epochDay, items, mkItem, { repaint, expandable = true }) {
  const { ordered, todo, done } = agendaDayStats(items);
  const expanded = expandable && _agExpandedDay === epochDay;
  if (todo || done) {
    const count = document.createElement('div'); count.className = 'agd-count'; count.setAttribute('aria-hidden', 'true');
    const parts = [];
    if (todo) parts.push(`<span class="agd-todo">${todo}<span class="agd-word"> to do</span></span>`);
    if (done) parts.push(`<span class="agd-done">${done}<span class="agd-word"> done</span></span>`);
    count.innerHTML = parts.join('<span class="agd-dot">·</span>');
    box.appendChild(count);
  }
  const list = document.createElement('div'); list.className = 'agd-list';
  for (const it of ordered) list.appendChild(mkItem(it));
  box.appendChild(list);
  if (expanded) {
    box.classList.add('agd-expanded');
    if (ordered.length) {
      const less = document.createElement('button');
      less.type = 'button'; less.className = 'agd-more agd-less';
      less.textContent = 'Show less'; less.setAttribute('aria-label', 'Collapse this day');
      // #1508: keyboard BESIDE mousedown, the same pair `.agc-add` uses twenty lines below in this
      // very file. A <button> fires `click` on Enter/Space, never `mousedown`, so a focusable button
      // carrying an aria-label that no key can operate is the #1021 shape.
      const collapse = () => { _agExpandedDay = null; repaint(); };
      less.addEventListener('mousedown', e => { e.preventDefault(); collapse(); });
      less.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); collapse(); } });
      box.appendChild(less);
    }
    return;
  }
  // After this frame, measure: did the clipped list cut anything off? If so, hide the
  // overflowing tail and show how many were hidden, with a click to expand.
  requestAnimationFrame(() => {
    if (!list.isConnected) return;
    const kids = [...list.children];
    if (list.scrollHeight <= list.clientHeight + 1) return;   // everything fits
    // walk from the top, keeping items whose bottom is within the visible area
    const top = list.getBoundingClientRect().top;
    const limit = list.clientHeight;
    let fit = 0;
    for (const k of kids) { if (k.getBoundingClientRect().bottom - top <= limit) fit++; else break; }
    fit = Math.max(0, fit - 1);                                // leave a row for the "+N more"
    const hidden = kids.length - fit;
    if (hidden <= 0) return;
    for (let i = fit; i < kids.length; i++) kids[i].style.display = 'none';
    // On non-expandable days (side months) the "+N" is just an inert marker — clicks fall
    // through to the month-switch. Elsewhere it's a button that expands the day in place.
    const more = document.createElement(expandable ? 'button' : 'div');
    more.className = 'agd-more';
    more.innerHTML = '+' + hidden + '<span class="agd-word"> more</span>';
    if (expandable) {
      more.type = 'button';
      more.setAttribute('aria-label', 'Show ' + hidden + ' more point' + (hidden !== 1 ? 's' : '') + ' for this day');
      const expand = () => { _agExpandedDay = epochDay; repaint(); };
      more.addEventListener('mousedown', e => { e.preventDefault(); expand(); });   // #1508: and its twin
      more.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); expand(); } });
    } else { more.setAttribute('aria-hidden', 'true'); more.style.pointerEvents = 'none'; }
    box.appendChild(more);
  });
}

// Week view — the planner spread: 7 day columns (Sun→Sat) for the shown week, plus a
// leading "Earlier" column holding still-relevant overdue/running items dated before it.
// ‹ week › Today nav. Each item is a chip that zooms on click. Pure layout via agendaWeekCells.
function renderAgendaWeek(host, visible, totalDated) {
  const wrap = document.createElement('div'); wrap.className = 'ag-week';

  const head = document.createElement('div'); head.className = 'agc-head';
  // ‹‹ prev-month · ‹ prev-week · [title] · › next-week · >> next-month
  const jumpPrev = mkAgNavBtn('‹‹', 'Jump back one month');
  const prev = mkAgNavBtn('‹', 'Previous week');
  const title = document.createElement('div'); title.className = 'agc-title'; title.setAttribute('aria-live', 'polite');
  const next = mkAgNavBtn('›', 'Next week');
  const jumpNext = mkAgNavBtn('››', 'Jump forward one month');
  const todayBtn = document.createElement('span'); todayBtn.className = 'agc-today'; todayBtn.textContent = 'This week';
  todayBtn.setAttribute('role', 'button'); todayBtn.setAttribute('tabindex', '0'); todayBtn.setAttribute('aria-label', 'Jump to the current week');
  const nav = document.createElement('div'); nav.className = 'agc-monthnav'; nav.append(jumpPrev, prev, title, next, jumpNext);
  head.append(nav, todayBtn); wrap.appendChild(head);

  const grid = document.createElement('div'); grid.className = 'agw-grid'; grid.setAttribute('role', 'group');
  wrap.appendChild(grid); host.appendChild(wrap);

  const mkItem = (it) => {
    const ich = document.createElement('div');
    const itState = (it.due !== null || it.done) ? agendaState(it) : 'none';
    ich.className = 'agw-item ' + itState;
    // a started range in this week shows its ▶ elapsed like the List's running chips
    const badge = it.started && it.runningDays != null ? (it.runningDays === 0 ? '▶ today ' : '▶ ' + it.runningDays + 'd ') : '';
    ich.textContent = urgencyMark(itState) + badge + it.title;
    wireAgNav(ich, it, agItemAria(it));
    return ich;
  };

  function paint() {
    const anchor = agendaWeek != null ? agendaWeek : dueDateToday();
    const { start, days, earlier } = agendaWeekCells(visible, anchor);
    const endEp = start + days.length - 1;   // #527: the week is days.length long (a fiction week isn't 7)
    // #527: the span title through the label cores ("Jul 5 – 11" | "Hammer 5 – 11"); the end month
    // elides when the week stays inside one month.
    const cs = calComponents(start), ce = calComponents(endEp);
    const span = calDayShort(start) + ' – '
      + (cs.month === ce.month && cs.year === ce.year ? String(ce.day) : calDayShort(endEp));
    title.textContent = span;
    grid.setAttribute('aria-label', 'Week of ' + span);
    grid.innerHTML = '';
    // Earlier column (only when there's something overdue/running before the week)
    if (earlier.length) {
      const col = document.createElement('div'); col.className = 'agw-col agw-earlier';
      const h = document.createElement('div'); h.className = 'agw-colhead'; h.textContent = 'Earlier'; h.setAttribute('aria-hidden','true'); col.appendChild(h);
      col.setAttribute('role','group'); col.setAttribute('aria-label', 'Earlier, ' + earlier.length + ' point' + (earlier.length!==1?'s':''));
      for (const it of earlier) col.appendChild(mkItem(it));
      grid.appendChild(col);
    }
    const heads = calWeekHeads();   // #527: fiction weekday names
    for (const cell of days) {
      const st = agendaDayStats(cell.items);
      const col = document.createElement('div'); col.className = 'agw-col' + (cell.isToday ? ' today' : '') + (cell.isPast ? ' past' : '');
      col.setAttribute('role','group');
      const summary = (st.todo ? st.todo + ' to do' : '') + (st.todo && st.done ? ', ' : '') + (st.done ? st.done + ' done' : '');
      const label = heads[cell.dow].full + ' ' + cell.dom + (cell.isToday ? ' (today)' : '') + (summary ? ', ' + summary : ', nothing');
      col.setAttribute('aria-label', label);
      const h = document.createElement('div'); h.className = 'agw-colhead'; h.setAttribute('aria-hidden','true');
      h.innerHTML = `<span class="agw-dow">${escHtml(heads[cell.dow].short)}</span> <span class="agw-dom">${escHtml(String(cell.dom))}</span>`;   // #1894: weekday names are document data
      col.appendChild(h);
      fillAgendaDay(col, cell.epochDay, cell.items, mkItem, { repaint: paint });
      grid.appendChild(col);
    }
  }
  const cur = () => agendaWeek != null ? agendaWeek : dueDateToday();
  const navWeek = (delta) => { _agExpandedDay = null; agendaWeek = addWeeks(cur(), delta); paint(); };
  const jumpMonth = (delta) => { _agExpandedDay = null; agendaWeek = addMonths(cur(), delta); paint(); };   // ‹‹/›› = one month on the Week view
  const goThisWeek = () => { _agExpandedDay = null; agendaWeek = dueDateToday(); paint(); };
  prev.addEventListener('mousedown', e => { e.preventDefault(); navWeek(-1); });
  next.addEventListener('mousedown', e => { e.preventDefault(); navWeek(1); });
  jumpPrev.addEventListener('mousedown', e => { e.preventDefault(); jumpMonth(-1); });
  jumpNext.addEventListener('mousedown', e => { e.preventDefault(); jumpMonth(1); });
  todayBtn.addEventListener('mousedown', e => { e.preventDefault(); goThisWeek(); });
  for (const [el, fn] of [[jumpPrev, () => jumpMonth(-1)], [prev, () => navWeek(-1)], [next, () => navWeek(1)], [jumpNext, () => jumpMonth(1)], [todayBtn, goThisWeek]]) {
    el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); } });
  }
  paint();
}

function renderAgendaCalendar(host, visible, totalDated) {
  const wrap = document.createElement('div'); wrap.className = 'ag-calendar';
  // #527: under a custom calendar the grid is week.length columns; the CSS var is set ONLY
  // when a calendar is active, so a Gregorian doc never leaves the stock 7-column path. Past
  // 8 columns the month scrolls horizontally (cal-wide) instead of shrinking below the fit floor.
  const agCols = calWeekLen();
  if (activeCalendar()) {
    wrap.style.setProperty('--cal-cols', String(agCols));
    wrap.classList.toggle('cal-wide', agCols > 8);
  }

  // month-nav header: ‹‹ ‹ Month YYYY › ›› [Today]   (‹‹/›› jump a whole year)
  const head = document.createElement('div'); head.className = 'agc-head';
  const jumpPrev = mkAgNavBtn('‹‹', 'Jump back one year');
  const prev = mkAgNavBtn('‹', 'Previous month');
  const title = document.createElement('div'); title.className = 'agc-title'; title.setAttribute('aria-live', 'polite');
  const next = mkAgNavBtn('›', 'Next month');
  const jumpNext = mkAgNavBtn('››', 'Jump forward one year');
  const todayBtn = document.createElement('span'); todayBtn.className = 'agc-today'; todayBtn.textContent = 'Today';
  todayBtn.setAttribute('role', 'button'); todayBtn.setAttribute('tabindex', '0');
  todayBtn.setAttribute('aria-label', 'Jump to current month');
  // centered month nav with Today anchored to the right
  const monthNav = document.createElement('div'); monthNav.className = 'agc-monthnav';
  monthNav.append(jumpPrev, prev, title, next, jumpNext);
  head.append(monthNav, todayBtn);
  wrap.appendChild(head);

  // No empty-state line here: unlike List/Timeline (which have nothing to render),
  // the calendar still draws a usable empty month grid, so a stray "No dated points"
  // line just adds dead space below the month nav. The /due hint lives in the List/
  // Timeline empty states, the / menu, and the ? panel.

  // Three side-by-side month blocks (prev · current · next). Each block is the SAME width
  // (a fixed flex-basis), so their cells match the centred month exactly. When the pane is
  // wide the sides peek in from the edges; when narrow they're clipped away by overflow, and
  // the centred month always fills the view (scrolled to centre after each paint). Clicking a
  // SIDE month switches to it. Only the CURRENT block is a keyboard grid.
  const months = document.createElement('div'); months.className = 'agc-months';
  wrap.appendChild(months);
  host.appendChild(wrap);

  const mkMonthBlock = (role) => {
    const block = document.createElement('div'); block.className = 'agc-month agc-month-' + role;
    const dow = document.createElement('div'); dow.className = 'agc-dow'; dow.setAttribute('aria-hidden', 'true');
    for (const hd of calWeekHeads()) { const s = document.createElement('span'); s.textContent = hd.short; dow.appendChild(s); }   // #527: fiction weekday eyebrows (Gregorian arm = CAL_DOW exactly)
    const grid = document.createElement('div'); grid.className = 'agc-grid';
    if (role === 'cur') grid.setAttribute('role', 'grid');
    block.append(dow, grid);
    months.appendChild(block);
    return { block, grid };
  };
  const prevBlk = mkMonthBlock('prev');
  const curBlk  = mkMonthBlock('cur');
  const nextBlk = mkMonthBlock('next');
  const grid = curBlk.grid;   // the keyboard/roving grid is the centred month

  // arrow-key roving-tabindex navigation within the grid (attached once, survives paint() redraws)
  grid.addEventListener('keydown', e => {
    // PageUp/PageDown page the month (parity with buildDatePicker), keeping focus
    // on the same 42-cell slot so the day-of-week/week position is stable.
    if (e.key === 'PageUp' || e.key === 'PageDown') {
      const cells = [...grid.querySelectorAll('.agc-cell')];
      const idx = cells.indexOf(document.activeElement);
      if (idx === -1) return;
      e.preventDefault();
      navMonth(e.key === 'PageUp' ? -1 : 1);            // repaints the grid in place
      const after = [...grid.querySelectorAll('.agc-cell')];
      const tgt = after[idx] || after.find(c => c.getAttribute('tabindex') === '0') || after[0];
      if (tgt) { after.forEach(c => c.setAttribute('tabindex', '-1')); tgt.setAttribute('tabindex', '0'); tgt.focus(); }
      return;
    }
    if (!['ArrowRight','ArrowLeft','ArrowDown','ArrowUp','Home','End'].includes(e.key)) return;
    const cells = [...grid.querySelectorAll('.agc-cell')];
    const idx = cells.indexOf(document.activeElement);
    if (idx === -1) return;
    e.preventDefault();
    let next = idx;   // #527: a row is one week of THIS calendar (agCols = 7 under Gregorian, unchanged)
    if (e.key === 'ArrowRight') next = idx + 1;
    if (e.key === 'ArrowLeft')  next = idx - 1;
    if (e.key === 'ArrowDown')  next = idx + agCols;
    if (e.key === 'ArrowUp')    next = idx - agCols;
    if (e.key === 'Home') next = Math.floor(idx / agCols) * agCols;
    if (e.key === 'End')  next = Math.floor(idx / agCols) * agCols + agCols - 1;
    if (next >= 0 && next < cells.length && next !== idx) {
      cells[idx].setAttribute('tabindex', '-1');
      cells[next].setAttribute('tabindex', '0');
      cells[next].focus();
    }
  });

  // one item chip. The centred month's chips zoom to their point on click (wireAgNav);
  // side-month chips are inert (nav: true) so a click bubbles up to the month-switch instead.
  const mkChip = (it, { nav }) => {
    const ich = document.createElement('div');
    const itState = (it.due !== null || it.done) ? agendaState(it) : 'none';
    ich.className = 'agc-item ' + itState;
    ich.textContent = urgencyMark(itState) + it.title;
    if (nav) wireAgNav(ich, it, agItemAria(it));
    else { ich.setAttribute('aria-hidden', 'true'); ich.style.pointerEvents = 'none'; }
    return ich;
  };
  // Fill ONE month grid from `anchor`. `side` (prev/next) months are display-only: their
  // cells aren't focusable and a whole-month click switches to that month.
  function paintMonth(gridEl, anchor, side) {
    const monthLabel = calMonthTitle(anchor);   // #527: "July 2026" | "Hammer 1005" (era-display year)
    gridEl.setAttribute('aria-label', (side ? side + ' month, ' : 'Calendar for ') + monthLabel);
    gridEl.innerHTML = '';
    let firstInMonth = null, week = null;
    const cells = agendaMonthCells(visible, anchor);
    // #527: fiction months vary in week count (uneven months + first-day offset), so the row
    // count is per-month, set on THIS grid. Gregorian never sets it (the CSS default 6 holds).
    if (activeCalendar()) gridEl.style.setProperty('--cal-rows', String(Math.ceil(cells.length / agCols)));
    cells.forEach((cell, ci) => {
      if (ci % agCols === 0) { week = document.createElement('div'); week.className = 'agc-week'; week.setAttribute('role', 'row'); gridEl.appendChild(week); }
      const st = agendaDayStats(cell.items);
      const c = document.createElement('div');
      c.className = 'agc-cell' + (cell.inMonth ? '' : ' oom') + (cell.isToday ? ' today' : '') + (cell.items.length ? ' has-items' : '');
      c.setAttribute('role', 'gridcell');
      if (!side) c.setAttribute('tabindex', cell.isToday ? '0' : '-1');
      const summary = (st.todo ? st.todo + ' to do' : '') + (st.todo && st.done ? ', ' : '') + (st.done ? st.done + ' done' : '');
      // #527: calDayLabel speaks the ACTIVE calendar ("Sul, Hammer 12, 1005"). Under Gregorian the
      // label also ends with the year (parity with the Schedule picker's cells), which the 3-month
      // spread genuinely needs at year boundaries.
      const cellLabel = calDayLabel(cell.epochDay)
        + (cell.isToday ? ' (today)' : '') + (summary ? ', ' + summary : '');
      c.setAttribute('aria-label', cellLabel);
      if (cell.inMonth && !firstInMonth) firstInMonth = c;

      const dom = document.createElement('span'); dom.className = 'agc-dom'; dom.textContent = String(cell.dom);
      dom.setAttribute('aria-hidden', 'true');
      c.appendChild(dom);

      // #463: an in-month cell carries a `+` to schedule a point for that day. It opens the
      // capture strip with the due date preloaded (routes through capture, not a direct create —
      // see createDatedPointOnInbox), a real button (not overloading the cell's expand/nav),
      // hover-revealed on desktop + always shown on touch (the .agc-add CSS), keyboard-reachable.
      // Side months are inert (they switch month on click), so no `+` there. mousedown+preventDefault
      // keeps the caret invariant.
      if (cell.inMonth && !side) {
        const add = document.createElement('button');
        add.type = 'button'; add.className = 'agc-add';
        add.textContent = '+';
        add.setAttribute('aria-label', 'Schedule a point for ' + cellLabel.split(',').slice(0, 2).join(','));
        add.title = 'Schedule a point for this day';
        const ep = cell.epochDay;
        add.addEventListener('mousedown', e => { e.preventDefault(); e.stopPropagation(); createDatedPointOnInbox(ep); });
        add.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); createDatedPointOnInbox(ep); } });
        c.appendChild(add);
        // #1508: and the CELL itself. It is a focusable role=gridcell inside a role=grid, the same
        // widget shape the Schedule dialog's day cells use -- and there Enter acts. Without this,
        // Enter here drops focus to <body> (the #1464 class).
        // It runs the action the cell's own visible `+` performs, so the mouse has it too (hover the
        // day, click `+`) and this is the keyboard's equivalent rather than a key-only power.
        // `e.target === c` only: a chip or the `+` inside the cell owns its own Enter, and this must
        // not fire a second time behind it.
        c.addEventListener('keydown', e => {
          if (e.target !== c || (e.key !== 'Enter' && e.key !== ' ')) return;
          e.preventDefault(); e.stopPropagation();
          createDatedPointOnInbox(ep);
        });
      }

      // Side months: items still render but are inert, so clicking anywhere on the month
      // (cell or chip) switches to that month rather than zooming an item or expanding a day.
      fillAgendaDay(c, cell.epochDay, cell.items, it => mkChip(it, { nav: !side }), { repaint: paint, expandable: !side });
      week.appendChild(c);
    });
    if (!side && !gridEl.querySelector('.agc-cell.today') && firstInMonth) firstInMonth.setAttribute('tabindex', '0');
    return monthLabel;
  }

  // Centre the current month within the scroller (so the side months peek symmetrically).
  function centreCurrent() {
    // Centre the current month within the scroller so the header's centred nav (which sits
    // on the pane centre) lines up with it. scrollLeft math accumulated a ~gap/2 offset;
    // measuring the two rects directly and correcting is exact.
    const c = curBlk.block;
    const mRect = months.getBoundingClientRect(), cRect = c.getBoundingClientRect();
    const delta = (cRect.left + cRect.right) / 2 - (mRect.left + mRect.right) / 2;
    months.scrollLeft += delta;
  }

  // paint() fills all three month blocks from agendaMonth. Month nav re-paints WITHOUT
  // rebuilding the strip so focus stays on the nav button (like buildDatePicker).
  function paint() {
    const anchor = agendaMonth != null ? agendaMonth : dueDateToday();
    title.textContent = paintMonth(grid, anchor, null);
    paintMonth(prevBlk.grid, addMonths(anchor, -1), 'previous');
    paintMonth(nextBlk.grid, addMonths(anchor, 1), 'next');
    requestAnimationFrame(centreCurrent);   // after layout, so offsets are real
  }

  const curM = () => agendaMonth != null ? agendaMonth : dueDateToday();
  // Switch guard: a side-month click (or nav) is ignored until the previous switch's cells
  // have settled (two frames: paint + fillAgendaDay's overflow-measure rAF), so rapid clicks
  // don't stack half-rendered repaints. `label` announces the arrival for AT.
  let _switching = false;
  function switchTo(nextAnchor) {
    if (_switching) return;
    _switching = true;
    _agExpandedDay = null;
    agendaMonth = nextAnchor;
    paint();
    // wait out the paint + the per-cell overflow-measure rAF before accepting the next switch
    requestAnimationFrame(() => requestAnimationFrame(() => { _switching = false; centreCurrent(); }));
  }
  const navMonth = (delta) => switchTo(addMonths(curM(), delta));
  const jumpYear = (delta) => switchTo(addMonths(curM(), delta * (activeCalendar()?.months.length ?? 12)));   // ‹‹/›› = one year OF THE ACTIVE CALENDAR (#527: 12 months is only a Gregorian year)
  const goToday  = () => switchTo(dueDateToday());
  // clicking a side month switches to it (guarded so it can't race a pending switch)
  prevBlk.block.addEventListener('mousedown', e => { e.preventDefault(); switchTo(addMonths(curM(), -1)); });
  nextBlk.block.addEventListener('mousedown', e => { e.preventDefault(); switchTo(addMonths(curM(), 1)); });
  prevBlk.block.setAttribute('role', 'button'); prevBlk.block.setAttribute('tabindex', '0'); prevBlk.block.setAttribute('aria-label', 'Go to the previous month');
  nextBlk.block.setAttribute('role', 'button'); nextBlk.block.setAttribute('tabindex', '0'); nextBlk.block.setAttribute('aria-label', 'Go to the next month');
  prevBlk.block.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); switchTo(addMonths(curM(), -1)); } });
  nextBlk.block.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); switchTo(addMonths(curM(), 1)); } });
  prev.addEventListener('mousedown', e => { e.preventDefault(); navMonth(-1); });
  next.addEventListener('mousedown', e => { e.preventDefault(); navMonth(1); });
  jumpPrev.addEventListener('mousedown', e => { e.preventDefault(); jumpYear(-1); });
  jumpNext.addEventListener('mousedown', e => { e.preventDefault(); jumpYear(1); });
  todayBtn.addEventListener('mousedown', e => { e.preventDefault(); goToday(); });
  for (const [el, fn] of [[jumpPrev, () => jumpYear(-1)], [prev, () => navMonth(-1)], [next, () => navMonth(1)], [jumpNext, () => jumpYear(1)], [todayBtn, goToday]]) {
    el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); } });
  }

  paint();
}

function openAgenda() {
  agendaOpen = true;
  agendaMonth = dueDateToday();   // Calendar view always opens on the current month
  const strip = document.getElementById('agenda-strip');
  const btn = document.getElementById('btn-agenda');
  strip.classList.add('on');
  btn.classList.add('active');
  btn.setAttribute('aria-pressed', 'true');
  renderAgenda();
  // #1464: move focus INTO the strip, the same rule openGraph already follows. The strip's own
  // keydown is what closes it on Escape, and that handler only ever fires when focus is inside --
  // so focus left on the toolbar button would make Escape do nothing here while it closes the
  // graph and the timeline on the first press (P1).
  requestAnimationFrame(() => {
    const first = strip.querySelector('.ag-toggle, [tabindex="0"]');
    if (first && strip.classList.contains('on')) first.focus();
  });
}

function closeAgenda() {
  agendaOpen = false;
  const strip = document.getElementById('agenda-strip');
  const btn = document.getElementById('btn-agenda');
  // #1464: if focus is still inside the strip we are about to hide, hand it back to the button that
  // opened it -- otherwise it lands on <body> and the next Tab restarts from the top of the page.
  if (strip.contains(document.activeElement)) toolbarDoor('btn-agenda').focus();
  strip.classList.remove('on');
  btn.classList.remove('active');
  btn.setAttribute('aria-pressed', 'false');
}

function toggleAgenda() { if (agendaOpen) closeAgenda(); else openAgenda(); }

document.getElementById('btn-agenda').addEventListener('click', toggleAgenda);
document.getElementById('agenda-strip').addEventListener('keydown', e => {
  if (e.key === 'Escape') { e.preventDefault(); closeAgenda(); toolbarDoor('btn-agenda').focus(); }
  // keep chip/toggle focus from leaking keys to global shortcuts (Tab still navigates)
  if (e.key !== 'Tab') e.stopPropagation();
});
