
// Gantt timeline: fixed names column on the left; scrollable chart on the right.
// Range bars span start→due, deadline-only points are 1-day bars, started-but-
// undeadlined points are open-ended ('ongoing', dashed) bars to today.
// Names and chart share the same row heights and scroll together vertically.
// Titles-column width bounds: readable floor, and a ceiling so the chart keeps room.
const GANTT_NAMES_MIN = 70, GANTT_NAMES_MAX = 360, GANTT_NAMES_STEP = 16;
function clampGanttNamesW(w) { return Math.max(GANTT_NAMES_MIN, Math.min(GANTT_NAMES_MAX, Math.round(w))); }

function renderAgendaGantt(host, visible, totalDated) {
  if (!totalDated) { host.appendChild(agMini('No dated points. Set dates via /due or the bullet menu.')); return; }
  const layout = agendaGantt(visible);
  if (!layout.rows.length) { host.appendChild(agMini('Nothing to show. Adjust the toggles.')); return; }
  const today = dueDateToday();
  // #1198: a set spanning many centuries can't be charted day-per-column without freezing, so the
  // window is clamped around today. Say so (P4, never a silent drop) — every event is still in the
  // List and Month views, and off-window bars show as an edge marker.
  if (layout.clamped) {
    const yrs = Math.round(layout.trueDays / 365);
    host.appendChild(agMini(`These dates span about ${yrs} years, too wide to chart day by day. Showing the years around today; the ${layout.offWindow} event${layout.offWindow === 1 ? '' : 's'} outside this window stay in the List and Month views.`));
  }

  // two-panel layout: fixed names column + scrollable chart
  const outer = document.createElement('div'); outer.className = 'agg-outer';

  // left: item names (no scrollbar, driven by JS scroll sync)
  const namesCol = document.createElement('div'); namesCol.className = 'agg-names-col';
  if (ganttNamesW != null) namesCol.style.width = ganttNamesW + 'px';
  const namesInner = document.createElement('div'); namesInner.className = 'agg-names-inner';
  const spacer = document.createElement('div'); spacer.className = 'agg-axis-spacer';
  namesInner.appendChild(spacer);
  namesCol.appendChild(namesInner);
  outer.appendChild(namesCol);

  // drag handle BETWEEN the columns (its own flex item, so the names column's
  // overflow:hidden can't clip it) — resizes the titles column, persisted
  const nresize = document.createElement('div'); nresize.className = 'agg-names-resize';
  nresize.title = 'Drag or use ← → to resize · double-click / Enter to reset';
  // P3: a focusable, keyboard-operable separator (aria-valuenow tracks the px width)
  nresize.setAttribute('role', 'separator');
  nresize.setAttribute('aria-orientation', 'vertical');
  nresize.setAttribute('aria-label', 'Resize titles column');
  nresize.setAttribute('tabindex', '0');
  nresize.setAttribute('aria-valuemin', String(GANTT_NAMES_MIN));
  nresize.setAttribute('aria-valuemax', String(GANTT_NAMES_MAX));
  outer.appendChild(nresize);

  // right: scrollable chart
  const chartCol = document.createElement('div'); chartCol.className = 'agg-chart-col';
  const scroll = document.createElement('div'); scroll.className = 'ag-gantt';
  scroll.setAttribute('role', 'group'); scroll.setAttribute('aria-label', 'Timeline of dated points');
  chartCol.appendChild(scroll);
  outer.appendChild(chartCol);

  // Append the shell BEFORE sizing so we can measure the chart column's real width
  // and spread the days to fill it — otherwise a short range leaves the right half
  // of the chart empty. px/day: fill the available width, but never below a readable
  // floor (7px) so a long range still compresses-then-scrolls, nor so wide that a
  // 1-day range becomes absurd (cap 56px).
  host.appendChild(outer);
  const avail = scroll.clientWidth || 600;                       // measured; 600 fallback if hidden
  const fillPx = Math.floor((avail - 1) / layout.rangeDays);     // -1 so the last tick's border isn't clipped
  const px = Math.max(7, Math.min(56, fillPx));
  const totalW = layout.rangeDays * px;

  const inner = document.createElement('div'); inner.className = 'agg-inner'; inner.style.width = totalW + 'px';

  // axis: a date tick every `step` days (daily when the range is short, else weekly/monthly)
  const step = layout.rangeDays <= 24 ? 1 : layout.rangeDays <= 84 ? 7 : 30;
  const axis = document.createElement('div'); axis.className = 'agg-axis'; axis.setAttribute('aria-hidden', 'true');
  for (let d = 0; d < layout.rangeDays; d += step) {
    const ep = layout.rangeStart + d;
    const tick = document.createElement('div'); tick.className = 'agg-tick'; tick.style.left = (d * px) + 'px';
    // #527: month starts + labels in the ACTIVE calendar (calDayShort = "Jul 1" | "Hammer 1").
    // The 1/7/30-day step buckets stay: tick SPACING is raw day counts, calendar-neutral.
    const dom = calComponents(ep).day;
    tick.textContent = (dom === 1 || d === 0) ? calDayShort(ep) : String(dom);
    axis.appendChild(tick);
  }
  inner.appendChild(axis);

  // today line — full-height accent stripe with a "Today" label at the top
  const todayOff = today - layout.rangeStart;
  if (todayOff >= 0 && todayOff < layout.rangeDays) {
    const tl = document.createElement('div'); tl.className = 'agg-today'; tl.style.left = (todayOff * px + px / 2) + 'px';
    tl.setAttribute('aria-hidden', 'true');
    const todayLbl = document.createElement('span'); todayLbl.className = 'agg-today-lbl'; todayLbl.textContent = 'Today';
    tl.appendChild(todayLbl);
    inner.appendChild(tl);
  }

  // hover slice — a muted vertical line that snaps to the day under the cursor,
  // the same geometry as the today line (day d centered at d*px + px/2). Wired to
  // the scroll container below so it tracks the mouse across the whole chart.
  const hover = document.createElement('div'); hover.className = 'agg-hover'; hover.setAttribute('aria-hidden', 'true');
  const hoverLbl = document.createElement('span'); hoverLbl.className = 'agg-hover-lbl';
  hover.appendChild(hoverLbl);
  inner.appendChild(hover);

  for (const r of layout.rows) {
    // name row (left panel) — click/Enter also zooms in like the bar
    const nameRow = document.createElement('div');
    nameRow.className = 'agg-name-row' + (r.done ? ' done' : '');
    const barState = r.kind === 'ongoing' ? 'none' : r.state;     // matches the bar's urgency class
    const nameSpan = document.createElement('span'); nameSpan.textContent = urgencyMark(barState) + r.title; nameSpan.title = r.title;
    nameRow.appendChild(nameSpan);
    wireAgNav(nameRow, r, agItemAria(r));
    namesInner.appendChild(nameRow);

    // bar row (chart panel) — no inline label; name is in the left column
    const row = document.createElement('div'); row.className = 'agg-row';
    const bar = document.createElement('div');
    // ongoing (no deadline) reads neutral; bars with a deadline carry its urgency tint.
    // agendaState collapses a done bar's urgency to 'done', so it's never overdue-red.
    bar.className = 'agg-bar ' + r.kind + ' ' + ((r.kind === 'ongoing' || r.kind === 'pending') && !r.done ? 'none' : agendaState(r)) + (r.done ? ' done' : '');
    // #1198: when the span was clamped, a bar can start before / end after the drawn window. Pin it to
    // the nearest edge as a thin marker (never a negative-offset or million-px-wide bar) so the row
    // still shows and navigates, without breaking the axis. In-window bars are unchanged.
    const barEndOff = r.offsetDays + r.spanDays - 1;
    if (barEndOff < 0) { bar.classList.add('agg-off-before'); bar.style.left = '0px'; bar.style.width = '6px'; }
    else if (r.offsetDays > layout.rangeDays - 1) { bar.classList.add('agg-off-after'); bar.style.left = ((layout.rangeDays - 1) * px) + 'px'; bar.style.width = '6px'; }
    else {
      const clampedLeft = Math.max(0, r.offsetDays);
      const clampedRight = Math.min(layout.rangeDays - 1, barEndOff);
      bar.style.left = (clampedLeft * px) + 'px';
      bar.style.width = Math.max(6, (clampedRight - clampedLeft + 1) * px) + 'px';
    }
    wireAgNav(bar, r, agItemAria(r));
    row.appendChild(bar);
    inner.appendChild(row);
  }

  scroll.appendChild(inner);

  // vertical scroll sync: names column tracks the chart's scrollTop
  // right-fade shadow: visible when there is more content to the right
  const updateFade = () => {
    const canScrollRight = scroll.scrollWidth > scroll.clientWidth + 2 && scroll.scrollLeft < scroll.scrollWidth - scroll.clientWidth - 2;
    chartCol.classList.toggle('can-scroll', canScrollRight);
  };
  scroll.addEventListener('scroll', () => { namesInner.scrollTop = scroll.scrollTop; updateFade(); });
  requestAnimationFrame(updateFade);

  // hover slice: snap to the day under the cursor and label it (the axis's date format).
  scroll.addEventListener('mousemove', e => {
    const x = e.clientX - inner.getBoundingClientRect().left;     // inner-local X (scroll already folded in)
    const day = Math.max(0, Math.min(layout.rangeDays - 1, Math.floor(x / px)));
    hover.style.left = (day * px + px / 2) + 'px';
    hoverLbl.textContent = calDayShort(layout.rangeStart + day);   // #527: the active calendar's date, same format as the axis ticks
    hover.style.display = 'block';
  });
  scroll.addEventListener('mouseleave', () => { hover.style.display = 'none'; });

  // names-column resize: drag the border handle (live), commit + re-render on release
  // so the chart's width-aware px recomputes against the new available space.
  // Double-click resets to the CSS clamp default.
  nresize.addEventListener('mousedown', e => {
    e.preventDefault(); e.stopPropagation();
    ganttResize = { startX: e.clientX, startW: namesCol.getBoundingClientRect().width, col: namesCol, moved: false };
    document.body.classList.add('agg-resizing');
  });
  nresize.addEventListener('dblclick', e => {
    e.preventDefault(); e.stopPropagation();
    ganttNamesW = null; renderAgenda(); scheduleAutosave();
  });
  // P3-1: announce the current width to AT (the measured px, after layout)
  nresize.setAttribute('aria-valuenow', String(Math.round(namesCol.getBoundingClientRect().width)));
  // P3-2: keyboard operability beside the mouse path — ←/→ step, Home/End min/max,
  // Enter/Backspace reset to the CSS default. Re-renders so the chart refills.
  nresize.addEventListener('keydown', e => {
    const cur = Math.round(namesCol.getBoundingClientRect().width);
    let w = null;
    if (e.key === 'ArrowLeft')  w = cur - GANTT_NAMES_STEP;
    else if (e.key === 'ArrowRight') w = cur + GANTT_NAMES_STEP;
    else if (e.key === 'Home')  w = GANTT_NAMES_MIN;
    else if (e.key === 'End')   w = GANTT_NAMES_MAX;
    else if (e.key === 'Enter' || e.key === 'Backspace') { e.preventDefault(); ganttNamesW = null; _refocusGanttResize = true; renderAgenda(); scheduleAutosave(); return; }
    else return;
    e.preventDefault();
    ganttNamesW = clampGanttNamesW(w); _refocusGanttResize = true; renderAgenda(); scheduleAutosave();
  });
  ganttInitGlobal();
}

// One-time document-level move/up for the Timeline names-column resize (mirrors
// mtInitGlobal). Live-resizes via the in-flight gesture; commits ganttNamesW and
// re-renders the agenda on release so the chart refills the freed/taken width.
let ganttGlobalInit = false;
function ganttInitGlobal() {
  if (ganttGlobalInit) return; ganttGlobalInit = true;
  document.addEventListener('mousemove', e => {
    if (!ganttResize) return;
    if (Math.abs(e.clientX - ganttResize.startX) > 1) ganttResize.moved = true;
    const w = clampGanttNamesW(ganttResize.startW + (e.clientX - ganttResize.startX));
    ganttResize.col.style.width = w + 'px';                 // live; chart px refits on commit
    e.preventDefault();
  });
  document.addEventListener('mouseup', e => {
    if (!ganttResize) return;
    const { startX, startW, moved } = ganttResize;
    ganttResize = null;
    document.body.classList.remove('agg-resizing');
    if (moved) { ganttNamesW = clampGanttNamesW(startW + (e.clientX - startX)); renderAgenda(); scheduleAutosave(); }
  });
}
