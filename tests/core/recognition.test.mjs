import { test } from 'node:test';
import assert from 'node:assert/strict';
import { graphModel } from '../../src/core/graph-model.mjs';
import { mergeUnlinkedEdges } from '../../src/core/graph-mentions.mjs';
import { timelineModel } from '../../src/core/timeline.mjs';
import {
  CAL_EPOCH_MAX, normalizeCalendar, calYearLength, epochToCal, calToEpoch,
  calEraYear, calYearFromEra, calWeekdayName, calMonthName,
} from '../../src/core/calendar-arithmetic.mjs';

test('repeated and reciprocal links count once; a missing target never requests a title', () => {
  const outgoing = {
    b: [{ target: 'a' }, { target: 'a' }, { target: 'b' }],
    a: [{ target: 'b' }, { target: 'gone' }],
    isolated: [],
  };
  const model = graphModel({ outgoing, broken: ['gone'] }, id => {
    assert.notEqual(id, 'gone');
    return id.toUpperCase();
  });
  assert.deepEqual(model.edges, [{ a: 'a', b: 'b' }, { a: 'a', b: 'gone' }]);
  assert.deepEqual(model.nodes, [
    { id: 'b', title: 'B', deg: 1, broken: false },
    { id: 'a', title: 'A', deg: 2, broken: false },
    { id: 'gone', title: '(untitled)', deg: 1, broken: true },
  ]);
});

test('mention edges add points without changing deliberate link counts or the reusable model', () => {
  const model = graphModel({ outgoing: { a: [{ target: 'b' }] } }, id => id);
  const before = structuredClone(model);
  const merged = mergeUnlinkedEdges(model, [{ a: 'b', b: 'c' }, { a: 'a', b: 'c' }], () => '');
  assert.deepEqual(merged.nodes.map(n => [n.id, n.deg, n.unlinkedDeg]), [
    ['a', 1, 1], ['b', 1, 1], ['c', 0, 2],
  ]);
  assert.equal(merged.nodes[2].title, '(untitled)');
  assert.deepEqual(merged.edges.map(e => e.kind), [undefined, 'unlinked', 'unlinked']);
  assert.deepEqual(model, before);
});

const calendar = normalizeCalendar({
  epochDay: 5, months: [{ name: 'Rain', days: 2 }, { name: 'Sun', days: 3 }],
  week: { length: 3, days: ['One'] }, eras: [{ name: 'East', yearZero: 90 }],
});

test('uneven calendar round-trips both sides of year zero and the supported epoch limits', () => {
  assert.equal(calYearLength(calendar), 5);
  assert.deepEqual(epochToCal(4, calendar), { year: 0, month: 2, day: 3, weekday: 2 });
  for (const ep of [-CAL_EPOCH_MAX, -11, 0, 4, 5, 6, 7, 10, CAL_EPOCH_MAX]) {
    const { year, month, day } = epochToCal(ep, calendar);
    assert.equal(calToEpoch(year, month, day, calendar), ep);
    assert.equal(calYearFromEra(calEraYear(year, calendar, 'East'), calendar, 'East'), year);
  }
  assert.equal(calToEpoch(1, 1, 3, calendar), null);
  assert.equal(calToEpoch(CAL_EPOCH_MAX, 1, 1, calendar), null);
  assert.equal(normalizeCalendar({ ...calendar, months: [...calendar.months, { name: 'Bad', days: 0 }] }), null);
  assert.equal(calWeekdayName(calendar, 2), 'Day 3');
  assert.equal(calMonthName(calendar, 2), 'Sun');
});

test('timeline groups by each item’s calendar and sorts active before done on the same day', () => {
  const items = [
    { id: 'done', epochDay: 7, done: true }, { id: 'other', epochDay: 7, other: true },
    { id: 'active', epochDay: 7 }, { id: 'earlier', epochDay: 6 }, { id: 'missing', epochDay: null },
  ];
  const groups = timelineModel(items, (day, item) => {
    if (item.other) return { key: 'other', label: 'Other', sort: 3 };
    const { month } = epochToCal(day, calendar);
    return { key: month, label: calMonthName(calendar, month), sort: month };
  });
  assert.deepEqual(groups.map(g => [g.label, g.items.map(it => it.id)]), [
    ['Rain', ['earlier']], ['Sun', ['active', 'done']], ['Other', ['other']],
  ]);
  assert.equal(items[0].id, 'done');
});
