
// ─── recurring tasks (#462) ───────────────────────────────────────────────────
// A reserved `repeat` property (same model as due/start/check) holds a tiny recurrence
// phrase. parseRepeat is the pure, null-on-miss core (mirrors parseDueDate): it returns a
// small descriptor, never applies it. The closed grammar (P5 sign-off, ux-discipline.md §2):
//   INTERVAL:  every [N] day|week|month|year   (+ daily/weekly/monthly/yearly = every 1 …)
//   WEEKDAY:   every <weekday>[,<weekday>…]     (e.g. "every Monday", "every Tue,Fri")
//   MONTHDAY:  every month on the <Nth> | monthly on the <Nth>   (1..31, clamped per month)
// Descriptors: {kind:'interval', unit:'day'|'week'|'month'|'year', n}
//              {kind:'weekday', days:[0..6…]}          (0=Sun … 6=Sat, sorted, deduped)
//              {kind:'monthday', day:1..31}
const _WD = { sunday:0, sun:0, monday:1, mon:1, tuesday:2, tue:2, tues:2, wednesday:3, wed:3,
  thursday:4, thu:4, thur:4, thurs:4, friday:5, fri:5, saturday:6, sat:6 };
const _UNIT_ALIAS = { daily:'day', weekly:'week', monthly:'month', yearly:'year' };
function parseRepeat(val) {
  if (val == null) return null;
  let s = String(val).trim().toLowerCase().replace(/\s+/g, ' ');
  if (!s) return null;
  // bare aliases: daily / weekly / monthly / yearly → every-1-unit
  if (_UNIT_ALIAS[s]) return { kind: 'interval', unit: _UNIT_ALIAS[s], n: 1 };
  // "monthly on the 15th" / "every month on the 1st"
  let m = s.match(/^(?:monthly|every month) on the (\d{1,2})(?:st|nd|rd|th)?$/);
  if (m) { const d = +m[1]; return (d >= 1 && d <= 31) ? { kind: 'monthday', day: d } : null; }
  // everything else starts with "every"
  m = s.match(/^every (.+)$/);
  if (!m) return null;
  const rest = m[1];
  // interval: "[N] day|week|month|year" (plural tolerated)
  const iv = rest.match(/^(?:(\d{1,3}) )?(day|week|month|year)s?$/);
  if (iv) { const n = iv[1] ? +iv[1] : 1; return (n >= 1 && n <= 366) ? { kind: 'interval', unit: iv[2], n } : null; }
  // weekday list: "monday" / "tue,fri" / "mon, wed, fri"
  const parts = rest.split(',').map(p => p.trim()).filter(Boolean);
  if (parts.length && parts.every(p => p in _WD)) {
    const days = [...new Set(parts.map(p => _WD[p]))].sort((a, b) => a - b);
    return { kind: 'weekday', days };
  }
  return null;
}

// Given a repeat descriptor and the occurrence's OWN date (the old due, fixed-cadence base),
// return the NEXT occurrence's epoch-day. Anchored off `fromEpochDay` (not "today"), so a late
// completion doesn't drift the schedule; but if that next date is still ≤ today (task was very
// overdue), snap forward until it lands strictly after today so it never reschedules to the past.
// Pure + Node-testable. `today` is injectable for tests.
function nextOccurrence(desc, fromEpochDay, today = null, cal = activeCalendar()) {
  if (!desc || fromEpochDay == null) return null;
  if (today == null) today = dueDateToday(cal);   // resolved here so it reads the SAME calendar
  const step = (from) => {
    if (desc.kind === 'interval') {
      if (desc.unit === 'day')   return from + desc.n;
      if (desc.unit === 'week')  return addWeeks(from, desc.n, cal);
      if (desc.unit === 'month') return addMonths(from, desc.n, cal);
      // a fiction year is its OWN length (#527: addMonths(n*12) would walk 12 fiction
      // months, 1.2 years on a 10-month calendar). All fiction years are equal (no leap in
      // Tier 1), so a whole-year step preserves the month/day exactly.
      if (desc.unit === 'year')  return cal ? from + desc.n * calYearLength(cal) : addMonths(from, desc.n * 12, null);
    }
    if (desc.kind === 'weekday') {
      if (cal) {
        // fiction weekdays: desc.days are indices into THIS calendar's week (a fiction has no
        // "Monday"). An index past week.length can never occur — skipped; none valid → null
        // (the caller reads null as "no next occurrence"), never a garbage +8.
        const cc = epochToCal(from, cal);
        if (!cc) return null;
        const len = cal.week.length;
        let best = Infinity;
        for (const d of desc.days) {
          if (!Number.isInteger(d) || d < 0 || d >= len) continue;
          const off = ((d - cc.weekday) % len + len) % len || len;
          if (off < best) best = off;
        }
        return Number.isFinite(best) ? from + best : null;
      }
      const wd = new Date(from * 86400000).getUTCDay();
      // smallest positive offset to one of the target weekdays
      let best = 8;
      for (const d of desc.days) { const off = ((d - wd) % 7 + 7) % 7 || 7; if (off < best) best = off; }
      return from + best;
    }
    if (desc.kind === 'monthday') {
      if (cal) {
        // next fiction month's clamped Nth (wrapping the year), same shape as the Gregorian arm
        const cc = epochToCal(from, cal);
        if (!cc) return null;
        const n = cal.months.length;
        const mIdx = cc.month % n;                                   // 0-based index of the NEXT month
        const yr = cc.year + (cc.month === n ? 1 : 0);
        return calToEpoch(yr, mIdx + 1, Math.min(desc.day, cal.months[mIdx].days), cal);
      }
      // next month's clamped Nth (from the 1st of the month AFTER `from`, then set the day)
      const d = new Date(from * 86400000);
      const y = d.getUTCFullYear(), mo = d.getUTCMonth();
      const lastOfNext = new Date(utcMs(y, mo + 2, 0)).getUTCDate();
      return Math.floor(utcMs(y, mo + 1, Math.min(desc.day, lastOfNext)) / 86400000);
    }
    return null;
  };
  let next = step(fromEpochDay);
  if (next == null) return null;
  // guard against a stale base leaving `next` in the past: advance until strictly future.
  let guard = 0;
  while (next != null && next <= today && guard++ < 500) next = step(next);
  return next;
}

// Human-readable phrase for a repeat descriptor (dialog preview + toast). Pure.
const _WD_NAME = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
function describeRepeat(desc, cal = activeCalendar()) {
  if (!desc) return '';
  if (desc.kind === 'interval') {
    const u = desc.unit;
    return desc.n === 1 ? `every ${u}` : `every ${desc.n} ${u}s`;
  }
  // weekday NAMES come from the active calendar (#527): a fiction has no "Monday"; unnamed
  // fiction weekdays fall back to calWeekdayName's ordinal ("Day 3"), never undefined.
  if (desc.kind === 'weekday') return 'every ' + desc.days.map(d => cal ? calWeekdayName(cal, d) : _WD_NAME[d]).join(', ');
  if (desc.kind === 'monthday') {
    const ord = ordinalSuffix(desc.day);
    return `monthly on the ${desc.day}${ord}`;
  }
  return '';
}
// 1→st 2→nd 3→rd 4→th … 11-13→th. Pure.
function ordinalSuffix(n) {
  const t = n % 100;
  if (t >= 11 && t <= 13) return 'th';
  return ['th','st','nd','rd'][n % 10] || 'th';
}

// Pure: a non-colour urgency cue prefixed onto agenda labels (the visual twin of
// the aria-label, which already states urgency). Only the critical 'overdue'
// state earns a marker; the rest return '' so the cue stays meaningful (P3-4).
// Node-testable.
function urgencyMark(state) {
  return state === 'overdue' ? '! ' : '';
}

// Pure: the urgency state the AGENDA should render for an item, given done-ness.
// A done item (checked `- [x]` or a DONE/sequence-done keyword) is no longer urgent:
// a past deadline that's already met is NOT overdue, so collapse 'overdue' (and any
// other live-urgency state) to 'done'. The `.done` class still dims/strikes it; this
// just stops the red. A non-done item keeps its date-derived state. Node-testable.
function agendaState(it) {
  return it && it.done ? 'done' : (it ? it.state : 'none');
}

// Pure: the agenda badge label for an item. A done item's "Nd overdue" is wrong (the
// deadline was met), so a done + overdue item reads "done" instead; otherwise the
// date-derived label (e.g. "3d overdue", "Tomorrow") stands. Node-testable.
function agendaLabel(it) {
  if (it && it.done && it.state === 'overdue') return 'done';
  return it ? it.label : '';
}
