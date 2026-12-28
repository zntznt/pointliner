
// Pure: given any epoch-day, return the 42 epoch-days (6 weeks × 7 columns) of
// that month's calendar grid, starting on the Sunday on/before the 1st. Used by
// the date-picker calendar; Node-testable without the DOM.
function calendarMonthGrid(epochDay, cal = activeCalendar()) {
  // totality (#527): a garbage anchor epoch nulls the decomposition, so fall through to
  // the Gregorian arm (same garbage-not-throw NaN grid the no-calendar twin produces).
  const c = cal && epochToCal(Math.round(epochDay || 0), cal);  // c.year is the INTRINSIC year
  if (c) {
    // A fictional month grid: `cols` = the calendar's week length, `rows` = enough weeks to hold
    // the month's days after the first-of-month's weekday offset. So a 10-day-week / 30-day-month
    // calendar yields a 10-col × N-row grid, not the Gregorian 7×6. Cells outside the month are
    // still real epoch-days (leading/trailing spill), matching the Gregorian behavior.
    const first = calToEpoch(c.year, c.month, 1, cal);      // first-of-this-month epoch
    const firstWd = epochToCal(first, cal).weekday;         // 0..week.length-1
    const cols = cal.week.length;
    const monthDays = cal.months[c.month - 1].days;
    const rows = Math.ceil((firstWd + monthDays) / cols);
    const start = first - firstWd;
    const grid = [];
    for (let i = 0; i < cols * rows; i++) grid.push(start + i);
    return grid;
  }
  const d = new Date((epochDay || 0) * 86400000);
  const first = Math.floor(utcMs(d.getUTCFullYear(), d.getUTCMonth(), 1) / 86400000);
  const firstDow = new Date(first * 86400000).getUTCDay(); // 0=Sun … 6=Sat
  const start = first - firstDow;
  const grid = [];
  for (let i = 0; i < 42; i++) grid.push(start + i);
  return grid;
}

// Pure: build the Gantt layout for the agenda Timeline view. Each dated item
// becomes a horizontal bar on a shared day axis:
//   • due + start → a range bar from start to due ('bar')
//   • due only    → a 1-day bar at the deadline ('bar')
//   • start only, already started (start ≤ today) → an open-ended bar start→today ('ongoing')
//   • start only, NOT yet started (start > today)  → a 1-day marker at its future start ('pending', #768)
// The axis range spans every bar plus today (so the "today" line is always in
// frame), padded one day each side. Offsets/spans are in DAYS (pixels are a
// render concern). Rows sort by start day. Returns
// { rangeStart, rangeEnd, rangeDays, rows:[{…item, kind, offsetDays, spanDays}], clamped, offWindow, trueDays }.
// Node-testable.
// #1198: the widest a day-per-column Gantt draws before it clamps (see the clamp inside). ~30 years —
// generous for any real plan, far short of the tab-freezing span two any-year dates can produce.
const GANTT_MAX_DAYS = 11000;
function agendaGantt(items, today = dueDateToday()) {
  const rows = [];
  let lo = Infinity, hi = -Infinity;
  for (const it of (items || [])) {
    let s, e, kind;
    if (it.due != null)        { s = it.start != null ? Math.min(it.start, it.due) : it.due; e = it.due; kind = 'bar'; }
    else if (it.start != null) {
      // #768: only a STARTED point (start ≤ today) is 'ongoing' (a dashed start→today bar). A
      // future-dated start with no deadline hasn't begun — render it as a 1-day 'pending' marker
      // at its start, not a neutral "in progress" bar that misreads as currently running.
      const started = it.start <= today;
      s = it.start; e = started ? today : it.start; kind = started ? 'ongoing' : 'pending';
    }
    else continue;
    rows.push({ ...it, kind, _s: s, _e: e });
    lo = Math.min(lo, s); hi = Math.max(hi, e);
  }
  if (!rows.length) return { rangeStart: today, rangeEnd: today, rangeDays: 1, rows: [], clamped: false, offWindow: 0, trueDays: 1 };
  lo = Math.min(lo, today); hi = Math.max(hi, today);
  // Dates are any year (a 1347 siege, a 3200 campaign event, #1198), so the span between two real
  // dates can be centuries — and a day-per-column Gantt over ~248k days would spawn thousands of ticks
  // and a multi-million-px axis, freezing the tab.
  // Clamp the DRAWN window to GANTT_MAX_DAYS around today; rows outside it are NOT dropped
  // (they stay in the List/Month views and are counted here so the render says so, P4). A window that
  // fits is untouched — this only trips on a genuinely millennium-spanning set.
  let rangeStart = lo - 1, rangeEnd = hi + 1;       // one day of padding each side
  let trueDays = rangeEnd - rangeStart + 1;
  let clamped = false, offWindow = 0;
  if (trueDays > GANTT_MAX_DAYS) {
    clamped = true;
    const half = Math.floor(GANTT_MAX_DAYS / 2);
    rangeStart = today - half; rangeEnd = today + half;
    offWindow = rows.filter(r => r._e < rangeStart || r._s > rangeEnd).length;
  }
  const rangeDays = rangeEnd - rangeStart + 1;
  // Coherent Gantt order: active bars first (done sinks to the bottom), then earliest bar
  // start (its left edge), then earliest end — so bars cascade top-to-bottom by where they
  // begin, with completed work grouped below.
  rows.sort((a, b) => (a.done ? 1 : 0) - (b.done ? 1 : 0) || a._s - b._s || a._e - b._e);
  for (const r of rows) { r.offsetDays = r._s - rangeStart; r.spanDays = r._e - r._s + 1; delete r._s; delete r._e; }
  return { rangeStart, rangeEnd, rangeDays, rows, clamped, offWindow, trueDays };
}

// Pure: shift an epoch-day by whole months, clamping the day to the target
// month's length (Jan 31 + 1 → Feb 28/29, not Mar 3). Used for calendar month nav.
function addMonths(epochDay, delta, cal = activeCalendar()) {
  const _cc = cal && epochToCal(Math.round(epochDay || 0), cal);
  if (_cc) {
    // Walk `delta` months through the calendar's own month list (wrapping the year), then clamp
    // the day to the target month's length — Harptos month N day 30 + 1 → next month day ≤30.
    // (Totality #527: a garbage epoch nulls the decomposition → fall through to the
    // Gregorian arm's garbage-not-throw NaN, matching the no-calendar twin.)
    const c = _cc;
    const nMonths = cal.months.length;
    let idx = (c.month - 1) + delta;                       // 0-based target month, may be out of range
    const yearShift = Math.floor(idx / nMonths);
    idx = ((idx % nMonths) + nMonths) % nMonths;           // wrap into 0..nMonths-1
    const targetMonth = idx + 1, targetYear = c.year + yearShift;
    const clampedDay = Math.min(c.day, cal.months[idx].days);
    return calToEpoch(targetYear, targetMonth, clampedDay, cal);
  }
  const d = new Date((epochDay || 0) * 86400000);
  const y = d.getUTCFullYear(), m = d.getUTCMonth(), day = d.getUTCDate();
  const lastOfTarget = new Date(utcMs(y, m + delta + 1, 0)).getUTCDate();
  return Math.floor(utcMs(y, m + delta, Math.min(day, lastOfTarget)) / 86400000);
}

// Pure: map dated items onto a month's 42-cell calendar grid for the agenda
// Calendar view. Items are placed by primary date (it.epochDay); a cell carries
// all items that fall on its day. Returns 42 cells (6 weeks × 7 cols, Sunday-
// aligned — see calendarMonthGrid): [{ epochDay, dom, inMonth, isToday, isPast,
// items:[…] }]. `monthEpoch` is any day in the month to show. Node-testable.
function agendaMonthCells(items, monthEpoch, today = null, cal = activeCalendar()) {
  if (today == null) today = dueDateToday(cal);   // resolved here so it reads the SAME calendar
  const byDay = new Map();
  for (const it of (items || [])) {
    if (it.epochDay == null) continue;
    if (!byDay.has(it.epochDay)) byDay.set(it.epochDay, []);
    byDay.get(it.epochDay).push(it);
  }
  // The grid's shape AND its dom/inMonth come from ONE calendar, or a fiction month
  // gets the wrong day numbers (#527).
  const anchor = cal && epochToCal(Math.round(monthEpoch || 0), cal);
  if (anchor) {
    return calendarMonthGrid(monthEpoch, cal).map(ep => {
      const cc = epochToCal(ep, cal);
      return {
        epochDay: ep,
        dom: cc.day,
        inMonth: cc.month === anchor.month && cc.year === anchor.year,
        isToday: ep === today,
        isPast: ep < today,
        items: byDay.get(ep) || [],
      };
    });
  }
  const vm = new Date((monthEpoch || 0) * 86400000).getUTCMonth();
  return calendarMonthGrid(monthEpoch, null).map(ep => {
    const d = new Date(ep * 86400000);
    return {
      epochDay: ep,
      dom: d.getUTCDate(),
      inMonth: d.getUTCMonth() === vm,
      isToday: ep === today,
      isPast: ep < today,
      items: byDay.get(ep) || [],
    };
  });
}

// Pure: build the Week view — 7 day cells (Sun→Sat) for the week containing weekEpoch,
// plus an `earlier` bucket for still-relevant items dated BEFORE this week (overdue
// deadlines and started-but-not-done ranges) so nothing hides off the left edge. Each
// item is placed by its primary date (it.epochDay). Node-testable.
function agendaWeekCells(items, weekEpoch, today = null, cal = activeCalendar()) {
  if (today == null) today = dueDateToday(cal);   // resolved here so it reads the SAME calendar
  const base = (weekEpoch == null ? today : weekEpoch);
  // The week is the ACTIVE calendar's week (#527): its own length, its
  // own weekday-0 anchor — not a hardcoded Gregorian Sunday-aligned 7. One calendar throughout.
  const bc = cal && epochToCal(base, cal);
  const len = bc ? cal.week.length : 7;
  const start = base - (bc ? bc.weekday : new Date(base * 86400000).getUTCDay());   // back up to weekday 0
  const byDay = new Map();
  const earlier = [];
  for (const it of (items || [])) {
    if (it.epochDay == null) continue;
    if (it.epochDay < start) { if (!it.done) earlier.push(it); continue; }   // spilled off the left
    if (it.epochDay >= start + len) continue;                                // next week or later
    if (!byDay.has(it.epochDay)) byDay.set(it.epochDay, []);
    byDay.get(it.epochDay).push(it);
  }
  earlier.sort((a, b) => a.epochDay - b.epochDay);   // most-overdue first
  const days = [];
  for (let i = 0; i < len; i++) {
    const ep = start + i;
    if (bc) {
      const cc = epochToCal(ep, cal);
      days.push({ epochDay: ep, dom: cc.day, dow: cc.weekday, isToday: ep === today, isPast: ep < today, items: byDay.get(ep) || [] });
    } else {
      const d = new Date(ep * 86400000);
      days.push({ epochDay: ep, dom: d.getUTCDate(), dow: d.getUTCDay(), isToday: ep === today, isPast: ep < today, items: byDay.get(ep) || [] });
    }
  }
  return { start, days, earlier };
}

// Pure: for a day's items, split into active-first order (done sinks) and a {todo, done}
// count. `todo` = items to do that day (not done); `done` = items marked complete. Used by
// the Week/Month cells to show a "x to do · y done" summary and to prioritise active items
// when a cell overflows. Node-testable.
function agendaDayStats(items) {
  const list = items || [];
  let done = 0;
  for (const it of list) if (it.done) done++;
  // active first, then done; both keep incoming (chronological) order via a stable sort
  const ordered = list.slice().sort((a, b) => (a.done ? 1 : 0) - (b.done ? 1 : 0));
  return { ordered, todo: list.length - done, done };
}
// Pure: shift a week by `delta` weeks — 7-day steps under Gregorian, week.length-day steps
// under the active calendar (#527: a 10-day fiction week must advance 10). Node-testable.
function addWeeks(epochDay, delta, cal = activeCalendar()) {
  return (epochDay == null ? dueDateToday(cal) : epochDay) + delta * (cal ? cal.week.length : 7);
}
