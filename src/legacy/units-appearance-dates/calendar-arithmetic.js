import { CAL_EPOCH_MAX, normalizeCalendar, calYearLength, epochToCal, calToEpoch, calEraYear, calYearFromEra, calWeekdayName, calMonthName } from '../../core/calendar-arithmetic.mjs';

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
