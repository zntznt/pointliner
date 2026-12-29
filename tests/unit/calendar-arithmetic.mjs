import assert from 'node:assert/strict';

export function registerCalendarArithmeticTests({ test, c, host, HARPTOS }) {
  test('normalizeCalendar — keeps a valid def, rejects a malformed one (null = Gregorian)', () => {
    assert.ok(c.normalizeCalendar(HARPTOS), 'a well-formed calendar survives');
    assert.equal(c.normalizeCalendar(null), null, 'null → Gregorian');
    assert.equal(c.normalizeCalendar({ months: [] }), null, 'a calendar needs at least one month');
    assert.equal(c.normalizeCalendar({ months: [{ name: 'x', days: 0 }] }), null, 'a month needs a positive length');
    // defaults: week length falls back to 7, epoch to 0
    const min = c.normalizeCalendar({ months: [{ name: 'Only', days: 10 }] });
    assert.equal(min.week.length, 7); assert.equal(min.epochDay, 0);
  });
  test('calYearLength — sums the month lengths', () => {
    assert.equal(c.calYearLength(c.normalizeCalendar(HARPTOS)), 360, '12 × 30');
  });
  test('epochToCal / calToEpoch — round-trip is identity across a wide range', () => {
    const cal = c.normalizeCalendar(HARPTOS);
    for (const ep of [0, 1, 29, 30, 359, 360, 361, 5000, -1, -360, -361, 12345]) {
      const d = c.epochToCal(ep, cal);
      assert.equal(c.calToEpoch(d.year, d.month, d.day, cal), ep, `round-trip at ${ep}`);
    }
    // spot-check the decomposition: day 0 = year 1, month 1, day 1, weekday 0
    assert.deepEqual(host(c.epochToCal(0, cal)), { year: 1, month: 1, day: 1, weekday: 0 });
    assert.deepEqual(host(c.epochToCal(30, cal)), { year: 1, month: 2, day: 1, weekday: 0 }, '10-day week: day 30 is weekday 0');
    assert.deepEqual(host(c.epochToCal(360, cal)), { year: 2, month: 1, day: 1, weekday: 0 }, 'day 360 rolls to year 2');
    assert.equal(c.epochToCal(35, cal).weekday, 5, 'weekday wraps at the custom week length (10)');
  });
  test('calToEpoch — rejects an out-of-range month/day (the bijection has no gaps to fake)', () => {
    const cal = c.normalizeCalendar(HARPTOS);
    assert.equal(c.calToEpoch(1, 13, 1, cal), null, 'month 13 does not exist in a 12-month calendar');
    assert.equal(c.calToEpoch(1, 1, 31, cal), null, 'day 31 does not exist in a 30-day month');
    assert.equal(c.calToEpoch(1, 1, 0, cal), null, 'day 0 is invalid');
  });
  test('calEraYear — an era offsets the display year; the epoch integer is unchanged', () => {
    const cal = c.normalizeCalendar(HARPTOS);
    assert.equal(c.calEraYear(5, cal, 'DR'), 1005, 'year 5 in DR (yearZero 1000) shows as 1005');
    assert.equal(c.calEraYear(5, cal, undefined), 1005, 'no era name → the first era');
  });
  test('cross-calendar identity: the same epoch-day sorts identically, labels differently', () => {
    // Two calendars over the SAME integer axis — sort is on the integer, so it is calendar-agnostic.
    const a = c.normalizeCalendar(HARPTOS);
    const b = c.normalizeCalendar({ id: 'b', epochDay: 0, months: [{ name: 'Long', days: 40 }, { name: 'Short', days: 20 }], week: { length: 5, days: [] } });
    const eps = [100, 5, 380, 42];
    const sortedByInt = [...eps].sort((x, y) => x - y);
    // the decomposition differs per calendar, but ordering by the raw integer is shared truth
    assert.notDeepEqual(host(c.epochToCal(42, a)), host(c.epochToCal(42, b)), 'same day, different (m,d) per calendar');
    assert.deepEqual(sortedByInt, [5, 42, 100, 380], 'ordering is on the integer, independent of calendar');
  });

  // review fixes (BUG-1/2/3): the cores must return null on invalid input, NEVER throw or emit
  // a fractional/NaN-laced result (the "null on invalid input" house rule the parse layer relies on).
  test('calendar cores are total: null on non-integer input, never throw (#527 review)', () => {
    const cal = c.normalizeCalendar(HARPTOS);
    // epochToCal
    assert.equal(c.epochToCal(1.5, cal), null, 'fractional epoch → null (was a fractional day/weekday)');
    assert.equal(c.epochToCal(NaN, cal), null, 'NaN epoch → null (was a malformed object)');
    assert.equal(c.epochToCal(Infinity, cal), null);
    // calToEpoch — a NaN month used to throw (indexing cal.months[NaN]); a float day used to return 0.5
    assert.equal(c.calToEpoch(1, NaN, 1, cal), null, 'NaN month → null (was a TypeError throw)');
    assert.equal(c.calToEpoch(1, 1, 1.5, cal), null, 'fractional day → null (was a fractional epoch-day)');
    assert.equal(c.calToEpoch(1.5, 1, 1, cal), null, 'fractional year → null');
    assert.doesNotThrow(() => c.calToEpoch(1, NaN, 1, cal), 'never throws on bad input');
  });
  test('normalizeCalendar REJECTS a present-but-garbage field whole — never filters/corrects (#527 hardening)', () => {
    // The review's key argument: silently dropping one malformed month entry CHANGES THE BIJECTION
    // (a 360-day year becomes 330 and every stored date shifts). A typo'd calendar must fall back
    // to Gregorian visibly, not corrupt quietly. So: absent fields default; garbage rejects.
    assert.equal(c.normalizeCalendar({ ...HARPTOS, months: [{ name: 'M1', days: 30 }, { name: 'M2', days: '30' }] }), null,
      'ONE string-days month rejects the whole calendar (was: silently dropped, shifting every date)');
    assert.equal(c.normalizeCalendar({ ...HARPTOS, eras: [{ name: 'DR', yearZero: '1000' }] }), null,
      'a garbage era rejects (was: dropped, silently changing the display-year offset)');
    assert.equal(c.normalizeCalendar({ ...HARPTOS, week: { length: '10', days: [] } }), null,
      'a present-but-garbage week.length rejects (was: silent fallback to 7)');
    assert.equal(c.normalizeCalendar({ ...HARPTOS, epochDay: 9e18 }), null, 'unsafe epochDay rejects');
    assert.equal(c.normalizeCalendar({ ...HARPTOS, current: 9e18 }), null, 'unsafe current rejects');
    assert.equal(c.normalizeCalendar({ ...HARPTOS, current: 2e7 }), null, 'current outside ±CAL_EPOCH_MAX rejects');
    // absent fields still default (a minimal calendar is fine)
    const min = c.normalizeCalendar({ months: [{ name: 'Only', days: 10 }] });
    assert.equal(min.week.length, 7); assert.equal(min.epochDay, 0); assert.equal(min.current, null);
    // hostile-size caps: a wedge-the-render months array rejects
    assert.equal(c.normalizeCalendar({ months: Array.from({ length: 1001 }, () => ({ name: 'm', days: 1 })) }), null);
  });
  test('calToEpoch bounds the epoch to ±CAL_EPOCH_MAX — a huge typed year is unparseable, not garbage (#527 CRIT-1)', () => {
    const cal = c.normalizeCalendar(HARPTOS);
    assert.equal(c.calToEpoch(1e15, 1, 1, cal), null, 'a non-safe-integer epoch → null (was 3.6e17 flowing into props)');
    assert.equal(c.calToEpoch(1e6, 1, 1, cal), null, 'past the window → null (a rangeDays this size freezes the Gantt)');
    assert.equal(c.parseDueDate('999999999999999-1-1', cal), null, 'the parse arm inherits the bound');
    assert.ok(c.calToEpoch(27000, 1, 1, cal) !== null, 'a deep-but-sane fiction year still parses');
  });
}
