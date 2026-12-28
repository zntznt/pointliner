
// ─── math expressions ────────────────────────────────────────────────────────
// A node carries a `math` array of {key, expr, result}; the text holds
// [[math:KEY]] tokens. Click on the pill opens an edit dialog with a live
// preview — the expression is evaluated in place, no randomness involved.
// Supports: +−×/^%, unary −, parentheses, named constants (pi/π, e, tau),
// the most common functions (sqrt, abs, sin, cos, tan, log, ln, …),
// comparison operators (>, >=, <, <=, ==, !=) returning 0/1, logical
// and(…)/or(…)/not(x) over those 0/1 values (variadic like min/max), and
// conditionals: ternary  a > b ? x : y  or function form  if(cond, then, else).
// Uses a recursive-descent parser — no eval(), safe to run on user input.

// evalMath's lookup tables are hoisted to module scope so they're allocated once
// rather than rebuilt on every call (math pill render, {= …} expansion, subtree
// aggregation, #+TBLFM: cell). They are fully static — `today` is the one dynamic
// "constant" and stays per-call inside evalMath (a module-level value would freeze
// at page load and go stale across midnight).
const DAY_MS = 86400000;
// All lookup tables are null-proto: ident() probes them with `in`, and on a plain
// object `'constructor' in MATH_CONSTS` is true via Object.prototype — `constructor*2`
// would resolve to the Object function (NaN downstream) and `constructor(5)` would
// dispatch it as a unary FN1, instead of both failing cleanly to null.
const MATH_CONSTS = Object.assign(Object.create(null), { pi: Math.PI, e: Math.E, tau: 2 * Math.PI, inf: Infinity, infinity: Infinity });
// #544 date helpers: INTRINSIC (arithmetic-safe) y/m/d ↔ epoch and days-in-month, for the active
// fiction calendar or Gregorian. Intrinsic year (epochToCal's, relative to the calendar's year 1)
// is used for year math because the ERA-display year can jump at era boundaries. Custom months have
// fixed lengths (no leap branching); Gregorian goes through UTC Date (leap-aware). Pure.
function ymdIntrinsic(ep, cal) {
  ep = Math.round(ep);
  if (cal) { const c = epochToCal(ep, cal); return c ? { year: c.year, month: c.month, day: c.day } : null; }
  const d = new Date(ep * DAY_MS);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}
// #1867: Date.UTC with the year read as written. Date.UTC maps years 0-99 to 1900-1999 (eom of
// 0050-03-15 printed 1950-03-31); setUTCFullYear does not, and normalizes month/day overflow the
// same way (day 0 = last of the previous month). Every y/m/d -> UTC ms in the date code goes here.
function utcMs(y, m0, d) { const dt = new Date(0); dt.setUTCFullYear(y, m0, d); return dt.getTime(); }
function ymdToEpoch(y, m, d, cal) {   // inverse of ymdIntrinsic (intrinsic year in, epoch out; null if out of range)
  if (cal) return calToEpoch(y, m, d, cal);
  return Math.floor(utcMs(y, m - 1, d) / DAY_MS);
}
function daysInMonthOf(y, m, cal) {   // days in month m of intrinsic year y
  if (cal) return (m >= 1 && m <= cal.months.length) ? cal.months[m - 1].days : NaN;
  return new Date(utcMs(y, m, 0)).getUTCDate();   // day 0 of month m+1 = last day of m (leap-aware)
}
// #1741: a spreadsheet's ROUND (half away from zero), not Math.round's half toward +Infinity.
// round(-2.5) is -3 and round(-0.5) is -1; `+ 0` turns a negative zero into 0.
function roundHalfAway(x) { return (x < 0 ? -Math.round(-x) : Math.round(x)) + 0; }
// #1868: x snapped to 15 s.f. before a half-way test. 0.15 / 0.1 is 1.4999999999999998 and 2.675 * 100
// is 267.49999999999997, so a bare round lands a decimal half on the wrong side (roundto(0.15, 0.1) was
// 0.1, Excel's MROUND 0.2). 15 s.f. is every digit a double holds reliably, the cut formatCellValue uses.
function snap15(x) { return parseFloat(x.toPrecision(15)); }
const FN1 = Object.assign(Object.create(null), {
  sqrt: Math.sqrt, abs: Math.abs, floor: Math.floor, ceil: Math.ceil,
  round: roundHalfAway, sin: x => noiseSnap(Math.sin(x), x), cos: x => noiseSnap(Math.cos(x), x), tan: x => noiseSnap(Math.tan(x), x),   // #1694: sin(pi) is 0
  asin: Math.asin, acos: Math.acos, atan: Math.atan,
  ln: Math.log, log: Math.log10, log2: Math.log2, log10: Math.log10,
  exp: Math.exp, sign: Math.sign, trunc: Math.trunc, cbrt: Math.cbrt,
  deg: x => x * (180 / Math.PI), rad: x => x * (Math.PI / 180),
  // unit conversions — each a pure unary fn named from2to (factors are exact)
  c2f: x => x * 9 / 5 + 32,            f2c: x => (x - 32) * 5 / 9,           // temperature
  km2mi: x => x / 1.609344,            mi2km: x => x * 1.609344,             // distance (long)
  m2ft: x => x / 0.3048,               ft2m: x => x * 0.3048,
  cm2in: x => x / 2.54,                in2cm: x => x * 2.54,                 // distance (short)
  kg2lb: x => x / 0.45359237,          lb2kg: x => x * 0.45359237,           // mass
  kmh2mph: x => x / 1.609344,          mph2kmh: x => x * 1.609344,           // speed
  l2gal: x => x / 3.785411784,         gal2l: x => x * 3.785411784,          // volume (US gal)
  // date math — dates are integer epoch-days (date(y,m,d)/today); these pull COMPONENTS,
  // so they are COMPUTE, not display: under a fictional calendar they must read the fiction's
  // own year/month/day/weekday (via epochToCal), not the Gregorian wall-calendar. `year` reports
  // the ERA-display year (matching the label layer) when the calendar defines eras. `weekday` is
  // the index into THIS calendar's week (0=the weekday epochDay fell on) — a different origin from
  // Gregorian's 0=Sunday, because a fictional week has no "Sunday"; the contract is "index into
  // this calendar's week". Gregorian stays byte-identical when no calendar is active.
  year:    x => calComponents(x, activeCalendar()).year,
  month:   x => calComponents(x, activeCalendar()).month,     // 1–12
  day:     x => calComponents(x, activeCalendar()).day,
  weekday: x => calComponents(x, activeCalendar()).weekday,   // Gregorian: 0=Sun … 6=Sat; custom: index into its week
  quarter: x => calComponents(x, activeCalendar()).quarter,   // 1–4
  daysuntil: d => Math.round(d) - dueDateToday(),                     // days from today to date d (negative if past)
  // #544 date additions (B5 lane). eom/age are calendar-aware (fiction month lengths / intrinsic
  // years); weeknum is ISO 8601 and workdaysbetween is Mon-Fri, both Gregorian-only concepts (a
  // fictional week has no ISO week or Monday), so they read the epoch as a Gregorian UTC date.
  eom: d => { const cal = activeCalendar(); const c = ymdIntrinsic(d, cal); if (!c) return NaN;
              const ep = ymdToEpoch(c.year, c.month, daysInMonthOf(c.year, c.month, cal), cal); return ep == null ? NaN : ep; },  // last day of d's month
  age: d => { const cal = activeCalendar(); const dc = ymdIntrinsic(d, cal), tc = ymdIntrinsic(dueDateToday(), cal);
              if (!dc || !tc) return NaN; let a = tc.year - dc.year;
              if (tc.month < dc.month || (tc.month === dc.month && tc.day < dc.day)) a--; return a; },          // whole years from d to today
  weeknum: d => {                                                     // ISO 8601 week number (Gregorian)
    const dt = new Date(Math.round(d) * DAY_MS);
    const day = (dt.getUTCDay() + 6) % 7;                             // Mon=0 … Sun=6
    const thu = new Date(dt.getTime()); thu.setUTCDate(dt.getUTCDate() - day + 3);   // the Thursday of this week
    const jan4 = new Date(utcMs(thu.getUTCFullYear(), 0, 4));
    const w1 = new Date(jan4.getTime()); w1.setUTCDate(jan4.getUTCDate() - ((jan4.getUTCDay() + 6) % 7) + 3);  // week 1's Thursday
    return 1 + Math.round((thu - w1) / (7 * DAY_MS));
  },
  asdate:  x => x,
  // logic — not() flips a truth value (nonzero → 0, zero → 1). The NaN guard keeps a
  // failed sub-expression from reading as a verdict; and()/or() are the variadic arm
  // beside min/max inside evalMath.
  not: x => (isNaN(x) ? NaN : (x ? 0 : 1)),
});
// #544: integer GCD (Euclid), inputs rounded + made positive. gcd(n,0)=|n|, gcd(0,0)=0. Shared by
// the gcd/lcm evalMath functions below.
function intGcd(a, b) {
  a = Math.abs(Math.round(a)); b = Math.abs(Math.round(b));
  while (b) { const t = a % b; a = b; b = t; }
  return a;
}
const FN2 = Object.assign(Object.create(null), {
  atan2: Math.atan2, pow: Math.pow, hypot: Math.hypot,
  log: (x, b) => Math.log(x) / Math.log(b),                        // #827: 2-arg log(x, base) — log(1024, 2) = 10 (1-arg log stays base-10 in FN1)
  daysbetween: (a, b) => Math.abs(Math.round(b) - Math.round(a)),  // whole days between two dates
  pctof: (part, whole) => part / whole * 100,                      // part as a percentage of whole (÷0 → ∞)
  pctchange: (from, to) => (to - from) / from * 100,               // percent change from→to (÷0 → ∞)
  wilsonlow:  (wins, games) => wilsonBound(wins, games, false),    // #1311: Wilson 95% CI low bound of wins/games, as a %
  wilsonhigh: (wins, games) => wilsonBound(wins, games, true),     // #1311: ...and the high bound, so 12/20 reads 60% (39-78%)
  // #544 numeric additions (units-adjacent, B4 lane): all pure, calendar-independent.
  gcd: (a, b) => intGcd(a, b),                                     // greatest common divisor (integers)
  lcm: (a, b) => { const g = intGcd(a, b); return g === 0 ? 0 : Math.abs(Math.round(a) * Math.round(b)) / g; }, // least common multiple
  roundto: (x, step) => step === 0 ? x : roundHalfAway(snap15(x / step)) * step + 0,  // round x to the nearest multiple of step
  // #544 date additions (B5 lane). addmonths is calendar-aware (fiction month count + lengths, day
  // clamped like spreadsheet EDATE); workdaysbetween is Mon-Fri, a Gregorian-only concept.
  addmonths: (d, n) => {                                           // shift d by n calendar months, day-clamped
    const cal = activeCalendar(); const c = ymdIntrinsic(d, cal); if (!c) return NaN;
    const mpy = cal ? cal.months.length : 12;
    const total = c.year * mpy + (c.month - 1) + Math.round(n);
    const ny = Math.floor(total / mpy), nm = ((total % mpy) + mpy) % mpy + 1;
    const nd = Math.min(c.day, daysInMonthOf(ny, nm, cal));        // Jan 31 + 1 month = Feb 28/29
    const ep = ymdToEpoch(ny, nm, nd, cal); return ep == null ? NaN : ep;
  },
  workdaysbetween: (a, b) => {                                     // Mon-Fri days in [a, b) (Gregorian, exclusive end)
    const lo = Math.round(Math.min(a, b)), hi = Math.round(Math.max(a, b)), days = hi - lo;
    if (days <= 0) return 0;
    const fw = Math.floor(days / 7); let count = fw * 5;
    const startDow = new Date(lo * DAY_MS).getUTCDay();            // 0=Sun … 6=Sat
    for (let i = fw * 7; i < days; i++) { const dow = (startDow + i) % 7; if (dow !== 0 && dow !== 6) count++; }
    return count;
  },
});
const FN3 = Object.assign(Object.create(null), {
  // Inverse of the component fns: build an epoch from y/m/d. Under a fictional calendar the y the
  // user types is the era-DISPLAY year (matching year() above), so convert to intrinsic then
  // calToEpoch; null (out-of-range for that calendar) → NaN so evalMath fails visibly, not silently.
  date: (y, m, d) => { const cal = activeCalendar(); if (cal) { const ep = calToEpoch(cal.eras.length ? calYearFromEra(y, cal) : y, m, d, cal); return ep == null ? NaN : ep; }
    // Round-trip-validate like parseDueDate: Date.UTC silently overflow-normalizes an impossible
    // date (date(2026,2,30) → Mar 2, date(2025,13,40) → next year), so a bad date would read as a
    // valid one. Reject it (→ NaN → #ERR) instead. (#760)
    const yi = Math.trunc(y), mi = Math.trunc(m), di = Math.trunc(d);
    const ms = utcMs(yi, mi - 1, di), dt = new Date(ms);
    if (dt.getUTCFullYear() !== yi || dt.getUTCMonth() !== mi - 1 || dt.getUTCDate() !== di) return NaN;
    return Math.floor(ms / DAY_MS); },
  clamp: (x, lo, hi) => Math.min(Math.max(x, lo), hi),            // bound x to [lo, hi]
  // #649 moon phase: the fraction 0..1 through a lunar cycle. period = the cycle length in days
  // (29.53 for Earth's moon, or any fantasy value), offset = the epoch-day of a known new moon.
  // 0 = new, 0.5 = full. A bare moonphase(…) pill renders as a moon glyph (see isMoonExpr); wrap
  // it in more math (× 8, floor…) to get the raw number. Multiple moons = multiple calls.
  moonphase: (date, period, offset) => {
    // A zero/NaN period has no cycle to be a fraction of. This returns NaN, but note where that
    // surfaces: the arity dispatch means moonphase(d, 0, 0) still parses, so NaN reaches evalMath's
    // final isNaN gate and the whole expression yields null - the pill does not promote and the
    // brace-attempt cue explains it. It is NOT an #ERR pill (#1169).
    if (!period) return NaN;                                       // period 0/NaN → visible error
    const frac = ((Math.round(date) - Math.round(offset)) / period) % 1;
    return (frac + 1) % 1;                                         // normalize negatives to [0, 1)
  },
});
