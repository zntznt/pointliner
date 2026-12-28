
// ─── timeline (#516: recognition-by-time) ─────────────────────────────────────
// The graph's chronological twin: a full-viewport overlay listing every dated point
// down a spine, grouped by month under the ACTIVE calendar, so a campaign or notebook
// is browsable as history ("that was around when the war started") instead of only by
// an exact date search. Distinct from the agenda Gantt, which schedules the near term;
// this spans the whole archive. The grouping/order is the pure timelineModel core.
let timelineOpen = false, timelineReturnFocus = null;
function openTimeline() {
  const panel = document.getElementById('timeline-panel');
  timelineReturnFocus = document.activeElement; panelReturnCaret = caretOffsetIfEditing(activeContentId);
  timelineOpen = true;
  document.getElementById('timeline-back').classList.add('on');
  const btn = document.getElementById('btn-timeline');
  btn.classList.add('active'); btn.setAttribute('aria-pressed', 'true');
  renderTimeline(panel);
  requestAnimationFrame(() => panel.querySelector('.graph-close')?.focus());
}
function closeTimeline() {
  timelineOpen = false;
  document.getElementById('timeline-back').classList.remove('on');
  setTimeout(replayTip, 300);
  const btn = document.getElementById('btn-timeline');
  btn.classList.remove('active'); btn.setAttribute('aria-pressed', 'false');
  const rf = timelineReturnFocus; timelineReturnFocus = null;
  panelGiveFocusBack(rf, btn);
}
function toggleTimeline() { if (timelineOpen) closeTimeline(); else openTimeline(); }

// #647: which of the three date-sources the timeline shows (session-only, like agendaMonth). All on
// by default — the timeline chronicles everything dated; toggles carve out a personal or world review.
const timelineSources = { task: true, journal: true, lore: true, chronicle: true };
const TL_SRC_LABELS = { task: 'Tasks', journal: 'Journal', lore: 'Lore', chronicle: 'Chronicle' };
function renderTimeline(panel) {
  panel.innerHTML = '';
  const items = collectTimelineItems(root, timelineSources);
  // month grouping, #653 coexistence-aware: each row resolves under ITS OWN calendar (a game-log
  // point uses the in-world calendar, journal/lore/tasks the document default). calComponents gives
  // the (era-adjusted) year + month for a stable key, calMonthTitle the header. The group key is
  // PREFIXED with the calendar id so two calendars' months never merge onto one axis; the sort key
  // interleaves them by epoch-day of the month via a shared origin so a mixed timeline still reads
  // chronologically.
  const monthOf = (ep, it) => {
    const n = it && it.id && nodeById(it.id);
    const cal = n ? calendarForNode(n) : activeCalendar();
    const c = calComponents(ep, cal);
    const cid = cal ? (cal.id || 'custom') : 'greg';
    // sort by the month's FIRST epoch-day (calComponents → back to an epoch anchor) so cross-calendar
    // months interleave in real time order, not by each calendar's own year*100+month numbering.
    return { key: cid + '|' + c.year + ':' + c.month, label: calMonthTitle(ep, cal), sort: ep - (calComponents(ep, cal).day - 1) };
  };
  const groups = timelineModel(items, monthOf);
  const total = groups.reduce((n, g) => n + g.items.length, 0);

  const head = document.createElement('div'); head.className = 'graph-head';
  const ttl = document.createElement('div'); ttl.className = 'graph-title'; ttl.textContent = 'Timeline';
  const cnt = document.createElement('div'); cnt.className = 'graph-count';
  cnt.textContent = total ? `${total} dated point${total === 1 ? '' : 's'}` : '';
  const close = document.createElement('button'); close.type = 'button'; close.className = 'graph-close close-btn';
  close.setAttribute('aria-label', 'Close timeline'); setIcon(close, { fa: 'fa-solid fa-xmark', fb: '×' });
  close.addEventListener('click', closeTimeline);
  head.append(ttl, cnt, close);
  panel.appendChild(head);

  // #647/#652: source toggles — show/hide tasks, journal, lore, and (when an in-world log is bound)
  // the chronicle. A personal review is journal + tasks with lore off; a world review is lore +
  // chronicle with tasks off. Same view, different chips. The Chronicle chip only appears when a game
  // log is bound (no dead toggle otherwise).
  const bar = document.createElement('div'); bar.className = 'tl-toggles'; bar.setAttribute('role', 'group'); bar.setAttribute('aria-label', 'Timeline sources');
  const srcKeys = ['task', 'journal', 'lore'];
  if (root.gamelog?.targetId) srcKeys.push('chronicle');
  for (const key of srcKeys) {
    const chip = document.createElement('button'); chip.type = 'button';
    chip.className = 'tl-toggle tl-src-' + key + (timelineSources[key] ? ' on' : '');
    chip.textContent = TL_SRC_LABELS[key];
    chip.setAttribute('aria-pressed', String(timelineSources[key]));
    // UXP-239: renderTimeline opens with `panel.innerHTML = ''`, so the re-render DESTROYS the chip
    // that was just pressed and focus falls to <body> — which puts it outside #timeline-back, where
    // both the Tab trap and Escape are bound, so Escape silently stops working until the user
    // presses Tab. Refocus the equivalent chip, exactly as the graph's own two toggles do below.
    // The selector must be `.tl-toggle.tl-src-KEY`, not the bare `.tl-src-KEY`: rows reuse that
    // class ('tl-item tl-src-' + it.source), and the bare form only works today because the chip
    // bar is appended before the body.
    chip.addEventListener('click', () => {
      timelineSources[key] = !timelineSources[key];
      renderTimeline(panel);
      panel.querySelector('.tl-toggle.tl-src-' + key)?.focus();
      announceOverlayCount(panel);
    });
    bar.appendChild(chip);
  }
  panel.appendChild(bar);

  if (!total) {
    const empty = document.createElement('div'); empty.className = 'graph-empty';
    const et = document.createElement('div'); et.className = 'graph-empty-title'; et.textContent = 'No dated points here yet';
    const eh = document.createElement('div'); eh.className = 'graph-empty-hint';
    eh.textContent = 'Scheduled points (a start or due date), your daily journal, and lore events (a point with a when or date property) all line up here in time order. Type /due to schedule, write a journal entry, or add a when property, then reopen the timeline. Check the source toggles above are on.';
    empty.append(et, eh); panel.appendChild(empty);
    return;
  }

  const body = document.createElement('div'); body.className = 'tl-body';
  const go = (id) => { closeTimeline(); zoomInto(id); };
  // UXP-240: ROVING TABINDEX. Rows are real <button>s, so without this each one would be a tab stop.
  // Exactly one row is (`tabindex="-1"` keeps the rest programmatically focusable); the #timeline-back
  // keydown handler moves within the group. Same pattern as the search legend and the calendar grid.
  let rowIdx = 0;
  for (const g of groups) {
    const grp = document.createElement('div'); grp.className = 'tl-group';
    const mh = document.createElement('div'); mh.className = 'tl-month'; mh.textContent = g.label;
    grp.appendChild(mh);
    for (const it of g.items) {
      const row = document.createElement('button'); row.type = 'button';
      let cls = 'tl-item tl-src-' + it.source;
      if (it.source === 'task') {
        // a due-only urgency tint (start-only points read as neutral "▸ begins" markers)
        const urg = it.due != null ? (it.state === 'overdue' ? ' tl-overdue' : it.state === 'today' ? ' tl-today' : '') : ' tl-start';
        cls += (it.done ? ' tl-done' : '') + urg;
      }
      // journal + lore are neutral history rows: no urgency, no done state, just when it happened.
      row.className = cls;
      // #653: date label under the row's own calendar (in-world for a game-log point, default else).
      const rowNode = it.id && nodeById(it.id);
      const rowCal = rowNode ? calendarForNode(rowNode) : activeCalendar();
      const dt = document.createElement('span'); dt.className = 'tl-date'; dt.textContent = calDayShort(it.epochDay, rowCal);
      const ti = document.createElement('span'); ti.className = 'tl-title'; ti.textContent = it.title;
      row.append(dt, ti);
      if (it.source !== 'task') { const sr = document.createElement('span'); sr.className = 'tl-src-tag'; sr.textContent = it.source; row.appendChild(sr); }
      const srcNote = it.source === 'task' ? (it.done ? ', done' : '') : `, ${it.source}`;
      row.setAttribute('aria-label', `${calDayLabel(it.epochDay, rowCal)}: ${it.title}${srcNote}. Activate to open.`);
      row.setAttribute('tabindex', rowIdx === 0 ? '0' : '-1');   // UXP-240: one stop for the group
      rowIdx++;
      row.addEventListener('mousedown', ev => ev.preventDefault());   // caret invariant
      row.addEventListener('click', () => go(it.id));
      grp.appendChild(row);
    }
    body.appendChild(grp);
  }
  panel.appendChild(body);
  // land the scroll near TODAY so a long history opens at "now", not year one
  requestAnimationFrame(() => {
    const todayGroup = groups.findIndex(g => g.items.some(it => it.epochDay >= dueDateToday()));
    if (todayGroup > 0) body.querySelectorAll('.tl-month')[todayGroup]?.scrollIntoView({ block: 'start' });
  });
}

document.getElementById('btn-timeline').addEventListener('click', toggleTimeline);
document.getElementById('timeline-back').addEventListener('keydown', e => {
  if (e.key === 'Escape') { e.preventDefault(); closeTimeline(); return; }
  if (e.key !== 'Tab') return;
  const panel = document.getElementById('timeline-panel');
  // UXP-240: the `:not([tabindex="-1"])` clause is what keeps this trap correct once the rows rove.
  // Rows are real <button>s, so `button:not(:disabled)` would keep matching them at tabindex -1
  // while native Tab skips them — `last` would be unreachable, the wrap would never fire, and Tab
  // would walk straight out of the modal.
  const focusable = [...panel.querySelectorAll('[tabindex="0"],button:not(:disabled):not([tabindex="-1"])')];
  if (!focusable.length) return;
  const first = focusable[0], last = focusable[focusable.length - 1];
  if (e.shiftKey && (document.activeElement === first || document.activeElement === panel)) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
});
// UXP-240: arrow navigation WITHIN the row group. Up/Down walk rows because the timeline is a
// VERTICAL list — the search legend uses Left/Right for the same step because its chips run
// horizontally in ragged rows. The invariant across both is that the arrows follow the visual
// layout and the secondary key jumps a group, not that a given arrow always means one thing.
//
// PageUp/PageDown jump to the adjacent MONTH's first row. That is not a new binding: ux-discipline
// §3 already reserves PageUp/PageDown for month paging in the agenda calendar grid and the Schedule
// date picker, and the timeline is grouped by month. Left/Right stay unbound (no horizontal axis).
document.getElementById('timeline-back').addEventListener('keydown', e => {
  if (!['ArrowUp','ArrowDown','Home','End','PageUp','PageDown'].includes(e.key)) return;
  const panel = document.getElementById('timeline-panel');
  const rows = [...panel.querySelectorAll('.tl-item')];       // read live (a toggle re-renders them)
  const from = e.target.closest?.('.tl-item');
  const i = from ? rows.indexOf(from) : -1;
  if (i < 0) return;
  e.preventDefault();
  // group starts = the index of each month's first row, derived from the rendered DOM rather than
  // re-deriving the grouping, so the jump can never disagree with the headers on screen.
  const starts = [];
  let seen = 0;
  for (const grp of panel.querySelectorAll('.tl-group')) {
    starts.push(seen);
    seen += grp.querySelectorAll('.tl-item').length;
  }
  const to = roveIndex(e.key, i, rows.length, starts);
  if (to != null) roveTo(from, rows[to]);
});
document.getElementById('timeline-back').addEventListener('mousedown', e => {
  if (e.target.id === 'timeline-back') closeTimeline(); else keepPageKeys(e, document.getElementById('timeline-panel'));
});
