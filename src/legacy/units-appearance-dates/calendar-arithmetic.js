// Every valid fiction epoch lives inside this window (±~27k years of epoch-days). Outside it,
// integer math loses precision (breaking the bijection) and a Gantt axis over the range freezes
// the tab, the fiction twin of the Gregorian arm's 1900–2200 typo window (#527).
const CAL_EPOCH_MAX = 1e7;
// Validate + normalize a calendar def; returns null (= Gregorian) if unusable. Pure.
// REJECT-WHOLE, never filter (#527): silently dropping one malformed month/era entry
// CHANGES THE BIJECTION (a shorter year shifts every stored date by thousands of days) — a
// typo'd calendar must fall back to Gregorian visibly, not corrupt quietly. Absent fields
// default; a PRESENT-but-garbage field rejects. The size caps keep a hostile <_calendar>
// from wedging the per-render epochToCal month walk.
function normalizeCalendar(c) {
  if (!c || typeof c !== 'object') return null;
  const validMonth = m => m && typeof m.name === 'string' && Number.isInteger(m.days) && m.days > 0 && m.days <= 1e6;
  const validEra   = e => e && typeof e.name === 'string' && Number.isInteger(e.yearZero);
  if (!Array.isArray(c.months) || !c.months.length || c.months.length > 1000 || !c.months.every(validMonth)) return null;
  if (c.eras != null && (!Array.isArray(c.eras) || c.eras.length > 100 || !c.eras.every(validEra))) return null;
  if (c.week != null && !(Number.isInteger(c.week.length) && c.week.length > 0 && c.week.length <= 1000)) return null;
  if (c.epochDay != null && !(Number.isSafeInteger(c.epochDay) && Math.abs(c.epochDay) <= CAL_EPOCH_MAX)) return null;
  if (c.current  != null && !(Number.isSafeInteger(c.current)  && Math.abs(c.current)  <= CAL_EPOCH_MAX)) return null;
  const wl = c.week ? c.week.length : 7;
  return {
    id: String(c.id || 'custom'), name: String(c.name || 'Calendar'),
    epochDay: c.epochDay ?? 0,
    months: c.months.map(m => ({ name: m.name, days: m.days })),
    week: { length: wl, days: Array.isArray(c.week?.days) ? c.week.days.slice(0, wl).map(String) : [] },
    eras: (c.eras || []).map(e => ({ name: e.name, yearZero: e.yearZero })),
    current: c.current ?? null,
  };
}
// Days in one full year of a fixed-table calendar. Pure.
function calYearLength(cal) { return cal.months.reduce((n, m) => n + m.days, 0); }
// epoch-day integer → { year, month (1-based), day (1-based), weekday (0-based) } for a
// fixed-table calendar. year is relative to the calendar's own year 1 (era offsets are a
// display concern). Uses div/mod over a cumulative month table — no leap branching. Pure.
// NOTE (contract for the format layer, RISK-1): `weekday` is in [0, week.length),
// which may EXCEED week.days.length (the two are validated independently). A weekday-NAME lookup
// MUST fall back to String(weekday) when week.days[weekday] is absent — never assume a name exists.
// NOTE (deliberate, #527): there IS a year 0 (the day before year 1 day 1 is year 0), and
// years go negative below the epoch. This is internally consistent and round-trips; a "1 BR / 1 AR"
// (no-year-zero) era convention, if ever wanted, is the era-display layer's job, not the bijection's.
function epochToCal(ep, cal) {
  if (!Number.isInteger(ep)) return null;                // null on invalid input (house rule): never emit a NaN/fractional label
  const yearLen = calYearLength(cal);
  let rel = ep - cal.epochDay;                           // days since year 1, day 1 (day 0 = that day)
  const weekday = ((rel % cal.week.length) + cal.week.length) % cal.week.length;
  let year = Math.floor(rel / yearLen) + 1;              // year 1 is the epoch year
  let doy = rel - (year - 1) * yearLen;                  // 0-based day of year
  let month = 1;
  for (const m of cal.months) { if (doy < m.days) break; doy -= m.days; month++; }
  return { year, month, day: doy + 1, weekday };
}
// { year, month, day } → epoch-day integer for a fixed-table calendar, or null if the
// (month, day) is out of range for this calendar. Inverse of epochToCal. Pure.
function calToEpoch(year, month, day, cal) {
  // guard EVERY arg with Number.isInteger first — a NaN month slips past `< 1 || > length`
  // (NaN compares false both ways) and would index cal.months[NaN] → throw; a float day would
  // return a fractional epoch that poisons sort/timeline. Null on any non-integer (house rule).
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (month < 1 || month > cal.months.length) return null;
  const md = cal.months[month - 1].days;
  if (day < 1 || day > md) return null;
  let days = (year - 1) * calYearLength(cal);
  for (let i = 0; i < month - 1; i++) days += cal.months[i].days;
  days += day - 1;
  const ep = cal.epochDay + days;
  // overflow window (#527): a huge typed year makes a non-safe-integer epoch,
  // precision-lossy (breaks the bijection round-trip) and, once in a prop, a rangeDays that
  // freezes the Gantt axis loop. Outside ±CAL_EPOCH_MAX → null (unparseable, visibly).
  return (Number.isSafeInteger(ep) && Math.abs(ep) <= CAL_EPOCH_MAX) ? ep : null;
}
// The display year for a given era (default = the calendar's intrinsic year). Pure.
function calEraYear(year, cal, eraName) {
  const era = cal.eras.find(e => e.name === eraName) || cal.eras[0];
  return era ? year + era.yearZero : year;
}
// Inverse of calEraYear — a user TYPES a display year ("1005 DR"); the parse layer MUST convert
// it back to the calendar-intrinsic year (subtract yearZero) before calling calToEpoch, or the
// bijection is off by the era offset. This is that contract, as a core so the parse layer can't
// get it wrong. Pure.
function calYearFromEra(displayYear, cal, eraName) {
  const era = cal.eras.find(e => e.name === eraName) || cal.eras[0];
  return era ? displayYear - era.yearZero : displayYear;
}

// Name resolvers for the LABEL layer (RISK-1). A custom calendar may name none, some, or all of
// its weekdays/months — week.days can be shorter than week.length, and months always have names but
// a bad index must not throw. Both fall back to a bare ordinal string ("Day 3", "Month 5") so a
// half-configured calendar still prints something legible instead of "undefined". Pure.
function calWeekdayName(cal, wd) {
  const nm = cal.week.days[wd];
  return (typeof nm === 'string' && nm) ? nm : 'Day ' + (wd + 1);
}
function calMonthName(cal, monthIdx) { // monthIdx is 1-based, matching epochToCal's .month
  const m = cal.months[monthIdx - 1];
  return (m && m.name) ? m.name : 'Month ' + monthIdx;
}

// The COMPUTE seam for evalMath's date component fns (year/month/day/weekday/quarter). Pulling a
// component is COMPUTE, not display: under a fictional calendar it must read the fiction's own
// values. This is the whole branch as a pure fn of (epoch, cal) so it's Node-testable — the FN1
// lambdas are then one-line field picks that read the global calendar. `year` is the ERA-display
// year (matching the label layer); `weekday` is the index into THIS calendar's week (0 = the day
// epochDay fell on), a different origin from Gregorian's 0=Sunday because a fictional week has no
// Sunday. cal=null → the Gregorian values. Pure.
function calComponents(epoch, cal = activeCalendar()) {   // #527 PR-A: defaults like every other seam core — a one-arg call site must never silently fall to Gregorian under an active fiction
  const ep = Math.round(epoch);
  if (cal) {
    const c = epochToCal(ep, cal);
    // totality (#527): a NaN/Infinity epoch → null here; fall through to the Gregorian
    // arm, which yields the no-calendar twin's NaN-field garbage; the
    // contract is "garbage in, garbage out, NEVER throw" (these run naked at chip-render sites).
    if (c) return {
      year: cal.eras.length ? calEraYear(c.year, cal) : c.year,
      month: c.month, day: c.day, weekday: c.weekday,
      // quarter is bounded 1..4 for any month count; for a tiny calendar (< 4 months) the
      // quarters are sparse/jumpy (a 2-month year yields Q1/Q3) — documented, not clamped.
      quarter: Math.floor((c.month - 1) / (cal.months.length / 4)) + 1,
    };
  }
  const d = new Date(ep * 86400000);
  return {
    year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(),
    weekday: d.getUTCDay(), quarter: Math.floor(d.getUTCMonth() / 3) + 1,
  };
}
