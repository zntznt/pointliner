
// ─── journal / daily-notes pure cores ────────────────────────────────────────
// todayISO() — pure, but depends on current time. Returns 'YYYY-MM-DD'.
//
// BOTH nulls are load-bearing and mean the same thing: the REAL day, in the REAL calendar.
// This is the day label for the two logs that record what you actually did — the journal (six
// call sites) and the roll log — and #653 already decided those are IRL: resolveCalendarId maps
// the journal subtree to CAL_GREGORIAN so every date INSIDE it reads real, the timeline's journal
// collector reads the rungs with `Date.UTC(...)  // Gregorian, regardless of any active fiction
// calendar`, logRoll stamps a wall-clock HH:MM under the day it files, and the Chronicle exists
// precisely to be the fiction-dated log ("the journal records the day you actually wrote an
// entry; a chronicle records the day you decide"). Defaulting either argument to activeCalendar()
// would name those real-world rungs in the fiction calendar while everything that reads them back
// assumes Gregorian.
function todayISO() { return formatEpochDays(dueDateToday(null), null); }

// journalFileName(iso) — pure, Node-testable. One file per day: iso + '.opml'.
function journalFileName(iso) { return iso + '.opml'; }

// Split a 'Y-M-D' label into its three rungs. A NEGATIVE display year is legal under a fiction
// era ("-1004-01-01", before the era's yearZero) and breaks a naive split('-') into a leading
// empty rung (#527), so anchor the match instead. Non-date input falls back to a
// plain split. Pure.
function isoParts(iso) {
  const m = String(iso).match(/^(-?\d+)-(\d+)-(\d+)$/);
  return m ? [m[1], m[2], m[3]] : String(iso).split('-');
}

// findOrCreateChild(parent, label, mk, fuzzy) — find-or-create one direct child.
// Matches a child whose first line is exactly `label` (or, when fuzzy, starts with
// `label `/`label:` so a day node may carry a title suffix). mk(text) builds the node.
function findOrCreateChild(parent, label, mk, fuzzy) {
  for (const ch of (parent.children || [])) {
    const line = (ch.text || '').split('\n', 1)[0].trim();
    if (line === label || (fuzzy && (line.startsWith(label + ' ') || line.startsWith(label + ':')))) {
      return { entry: ch, created: false };
    }
  }
  const entry = mk(label, parent);
  parent.children.push(entry);
  return { entry, created: true };
}

// findOrCreateDatedEntry(home, iso, mk) — pure tree operation, no DOM, Node-testable.
// Nests the date under `home` as year > month > day (e.g. '2026' > '06' > '16'),
// finding or creating each rung. The leaf day node matches fuzzily so a titled day
// ('16 Tuesday') is reused. `created` is true if any rung was newly made (so the
// caller knows to render). mk(text) is called for each created node.
function findOrCreateDatedEntry(home, iso, mk) {
  const [y, mo, d] = isoParts(iso);   // negative-year-safe (#527: a fiction era below yearZero)
  let parent = home, anyCreated = false, entry = home;
  const segs = [[y, false], [mo, false], [d, true]];
  for (const [label, fuzzy] of segs) {
    const r = findOrCreateChild(parent, label, mk, fuzzy);
    anyCreated = anyCreated || r.created;
    entry = r.entry;
    parent = r.entry;
  }
  return { entry, created: anyCreated };
}

// Parse a due-property value string → epoch-day number, or null on failure.
// The accepted date forms, in one place so every "invalid date" message stays
// in sync with what parseDueDate actually accepts (P1: one error, one wording).
// The one wording for "what date forms are accepted" (P1: one error, one wording) — and under a
// custom calendar the accepted form CHANGES (fiction Year-Month-Day, not Gregorian ISO), so the
// hint must follow the active calendar or it teaches a format parseDueDate would reject. (#527)
function dateFormsHint(cal = activeCalendar()) {
  if (cal) return `Use Year-Month-Day in ${cal.name} (like ${formatEpochDays(dueDateToday(cal), cal)}), today, tomorrow, or today+N.`;
  return 'Use YYYY-MM-DD, today, tomorrow or today+N.';
}

// Pure for absolute dates; depends on current time only for relative forms.
// Impossible calendar dates (2026-02-30, 2026-13-01, day 00) are rejected:
// Date.UTC silently overflow-normalizes (Feb 30 → Mar 2), so we round-trip the
// parsed epoch back to y/m/d and require an exact match.
function parseDueDate(val, cal = activeCalendar()) {
  if (val == null) return null;
  const s = String(val).trim().toLowerCase();
  // relative forms resolve against the SAME calendar this parse renders under (#527:
  // a bare dueDateToday() here reads the global, mixing calendars for any explicit-cal caller).
  if (s === 'today')    return dueDateToday(cal);
  if (s === 'tomorrow') return dueDateToday(cal) + 1;
  const rel = s.match(/^today([+-]\d+)$/);
  if (rel) {
    const e = dueDateToday(cal) + parseInt(rel[1], 10);
    // Bound the result — an unbounded today+1e11 makes a garbage epoch that renders NaN-NaN-NaN
    // in the chip/agenda. Gregorian keeps its 1900-2200 typo window; a fiction bounds to the
    // calendar epoch window instead (its `current` can legitimately sit far outside 1900-2200).
    if (cal) return (Number.isSafeInteger(e) && Math.abs(e) <= CAL_EPOCH_MAX) ? e : null;
    // ~ epoch-days for 1900-01-01 and 2200-12-31 (day 0 = 1970-01-01).
    return (e < -25600 || e > 84100) ? null : e;
  }
  if (cal) {
    // #527: a custom-calendar date "Y-M-D" where Y is the ERA-DISPLAY year (what formatEpochDays
    // emits). Convert the display year back to intrinsic (calYearFromEra), then calToEpoch validates
    // (m/d in range for THIS calendar) and returns the integer, or null. Digits are not month-padded
    // (a 13-month calendar can't assume 2-digit months), so match a loose Y-M-D and let calToEpoch judge.
    const cm = s.match(/^(-?\d+)-(\d+)-(\d+)$/);
    if (cm) {
      const intrinsicY = cal.eras.length ? calYearFromEra(+cm[1], cal) : +cm[1];
      return calToEpoch(intrinsicY, +cm[2], +cm[3], cal);   // null on out-of-range for the calendar
    }
    return null;    // in a fictional calendar, a Gregorian ISO date is not meaningful → not parsed
  }
  // Any year is a date (#1198): history (a parish record dated 1812) and a
  // worldbuilder's chronicle (a siege in 1347, a campaign event in 3200) need it.
  // A date means a date across every key and every view; the ONLY real limit is
  // the epoch-day bound the fiction arm already uses (±CAL_EPOCH_MAX — past it, integer math loses
  // precision and the Gantt axis can't be drawn), so a genuine typo shows as a visible far-year
  // chip, never silent corruption. Two JS footguns: a 4-digit-only regex
  // (would block years 1-999) and Date.UTC's silent remap of years 0-99 to 1900-1999 (setUTCFullYear does
  // not remap). The overflow round-trip below still rejects Feb-30 / month-13.
  const iso = s.match(/^(-?\d+)-(\d{1,2})-(\d{1,2})$/);
  if (iso) {
    const y = +iso[1], mo = +iso[2], d = +iso[3];
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    const dt = new Date(Date.UTC(2000, mo - 1, d));   // a safe year for the m/d validation…
    dt.setUTCFullYear(y);                             // …then set the real year (no 0-99 → 1900s remap, unlike Date.UTC)
    const ms = dt.getTime();
    if (isNaN(ms)) return null;
    // reject overflow-normalized impossibles (Feb 30, Apr 31, …)
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
    const ep = Math.floor(ms / 86400000);
    // The fiction arm's bound: outside ±CAL_EPOCH_MAX the epoch loses precision and a Gantt over the
    // range can't render. A year that far out is unparseable, visibly — never a garbage epoch.
    return (Number.isSafeInteger(ep) && Math.abs(ep) <= CAL_EPOCH_MAX) ? ep : null;
  }
  return null;
}

// Turn an epoch-day into { iso, label, state } for display.
// state: 'overdue' | 'today' | 'soon' (≤6 days) | 'future'
function formatDueDate(epochDay, cal = activeCalendar()) {
  const today = dueDateToday(cal);
  const diff = epochDay - today;
  const iso = formatEpochDays(epochDay, cal);
  let label, state;
  // The relative words (Today/Tomorrow/overdue) are pure diff arithmetic — calendar-neutral, since
  // epoch-days are the unit. Only the day-of-week and month-name lookups need the calendar; a custom
  // one supplies both via calWeekdayName/calMonthName (Gregorian is just the default calendar here).
  if (diff < -1)      { label = Math.abs(diff) + 'd overdue'; state = 'overdue'; }
  else if (diff === -1) { label = 'Yesterday';  state = 'overdue'; }
  else if (diff === 0)  { label = 'Today';      state = 'today';   }
  else if (diff === 1)  { label = 'Tomorrow';   state = 'soon';    }
  // the weekday-name window is ONE WEEK OUT in the active calendar's own week (#527): a fixed
  // <=6 would leave days 7..9 of a 10-day fiction week unnamed and make a 3-day week's
  // names ambiguous inside the window. Gregorian keeps its exact diff <= 6.
  else if (cal ? diff < cal.week.length : diff <= 6) {
    // totality (#527): epochToCal → null on a garbage epoch; fall back to the iso
    // label (same garbage-not-throw contract as the Gregorian arm's undefined-name behavior).
    const cc = cal && epochToCal(epochDay, cal);
    if (cc)      { label = calWeekdayName(cal, cc.weekday); }
    else if (cal) { label = iso; }
    else {
      const d = new Date(epochDay * 86400000);
      label = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][d.getUTCDay()];
    }
    state = 'soon';
  } else {
    const cc = cal && epochToCal(epochDay, cal);
    if (cc)      { label = calMonthName(cal, cc.month) + ' ' + cc.day; }
    else if (cal) { label = iso; }
    else {
      const d = new Date(epochDay * 86400000);
      const mo = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][d.getUTCMonth()];
      label = mo + ' ' + d.getUTCDate();
    }
    state = 'future';
  }
  return { iso, label, state };
}

// A concrete, unambiguous date label for a CONFIRMATION context (e.g. the capture strip's
// pending-due chip): unlike formatDueDate's urgency label ("Wed" — ambiguous when several
// Wednesdays are visible), this always carries the day number. "Today"/"Tomorrow" keep their
// friendly word but still show the date, so the user sees exactly which day they picked.
function formatDateConcrete(epochDay, cal = activeCalendar()) {
  // totality (#527): the cal arm guards the epochToCal null (garbage epoch) and falls
  // through to the Gregorian arm's garbage-not-throw output, matching the no-calendar twin.
  let date;
  const cc = cal && epochToCal(epochDay, cal);
  if (cc) {
    date = `${calWeekdayName(cal, cc.weekday)} ${calMonthName(cal, cc.month)} ${cc.day}`;
  } else {
    const d = new Date(epochDay * 86400000);
    const wd = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][d.getUTCDay()];
    const mo = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][d.getUTCMonth()];
    date = `${wd} ${mo} ${d.getUTCDate()}`;
  }
  const rel = formatDueDate(epochDay, cal).label;
  return (rel === 'Today' || rel === 'Tomorrow') ? `${rel} (${date})` : date;
}
